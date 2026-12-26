import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

test('Freiwillige Margenziele pro Garage in Basispunkten',async t=>{
  const migrations=new URL('../supabase/migrations/',import.meta.url);
  const files=(await readdir(migrations)).filter(f=>/^\d{14}_margin_targets\.sql$/.test(f));
  assert.equal(files.length,1);
  const {db,rpc,authenticated,close}=await workshopDatabase({stopBefore:files[0]});
  t.after(close);
  const actor=users.admin, garage=garages.own, name='ah_margin_targets';
  for(const id of [actor,users.other])await rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()},id);
  const before=await rpc('ah_workshop_snapshot');
  await db.exec(await readFile(new URL(files[0],migrations),'utf8'));
  const call=(args={},user=actor)=>rpc(name,{p_garage:garage,p_actor:user||actor,...args},user);
  const save=(p_revision,p_targets,user)=>call({p_revision,p_targets},user);
  const blank={garage,revision:0,targets:{}};
  const targets={parts:2500,tyres:0,oil:9999,external:1,total:1805};
  await t.test('Leerer Start und strikte Validierung',async()=>{
    assert.deepEqual(await call(),blank);
    assert.deepEqual(await call({p_revision:null,p_targets:null}),blank);
    assert.deepEqual((await rpc('ah_garage_archive')).marginTargets,blank);
    for(const bad of [null,[],1,true,'abc',{extra:1},{parts:10,price:1},
      ...[-1,10000,1.1,null,'42',false,{},[]].map(oil=>({oil}))]){
      await assert.rejects(save(0,bad),/AH_MARGIN_INVALID/);
    }
    await assert.rejects(call({p_revision:0}),/AH_MARGIN_INVALID/);
    await assert.rejects(call({p_targets:targets}),/AH_MARGIN_INVALID/);
    await assert.rejects(save(-1,{}),/AH_MARGIN_INVALID/);
    await assert.rejects(save(1,targets),/AH_MARGIN_CONFLICT/);
    assert.deepEqual(await call(),blank);
  });
  await t.test('Nur aktive Admins, keine Tabellenrechte',async()=>{
    const result=await db.query("select relrowsecurity from pg_class where oid='ah_core.margin_targets'::regclass");
    assert.equal(result.rows[0].relrowsecurity,true);
    for(const q of ['select * from ah_core.margin_targets','delete from ah_core.margin_targets',
      "select ah_core.margin_state('x')",'select ah_billing.archive_before_margin_targets()'])
      await assert.rejects(authenticated(actor,tx=>tx.query(q)),/permission denied/);
    await assert.rejects(db.transaction(async tx=>{
      await tx.exec('set local role anon');
      return tx.query('select public.ah_margin_targets($1,$2)',[garage,actor]);
    }),/permission denied/);
    await assert.rejects(call({},''),/AH_LOGIN_REQUIRED/);
    for(const args of [{},{p_revision:0,p_targets:targets}]){
      for(const user of [users.pascal,users.other])await assert.rejects(call(args,user),/AH_ADMIN_REQUIRED/);
      await assert.rejects(call({...args,p_actor:users.other}),/AH_ADMIN_REQUIRED/);
      await assert.rejects(call({...args,p_garage:garages.other}),/AH_ADMIN_REQUIRED/);
    }
    for(const active of [false,null]){
      await db.query('update public.profile set aktiv=$1 where id=$2',[active,actor]);
      await assert.rejects(call(),/AH_(PROFILE_REQUIRED|ADMIN_REQUIRED)/);
      await assert.rejects(save(0,targets),/AH_(PROFILE_REQUIRED|ADMIN_REQUIRED)/);
    }
    await db.query('update public.profile set aktiv=true where id=$1',[actor]);
  });
  await t.test('Vollersatz, Wiederholung, Konflikt und getrenntes Archiv',async()=>{
    const first={garage,revision:1,targets};
    assert.deepEqual(await save(0,targets),first);
    assert.deepEqual(await save(0,targets),first);
    assert.deepEqual(await save(1,targets),first);
    await assert.rejects(save(0,{parts:40}),/AH_MARGIN_CONFLICT/);
    const second=randomUUID();
    await db.query("insert into public.profile(id,garage_id,rolle,vorname,nachname,aktiv) values($1,$2,'admin','Weitere','Leitung',true)",[second,garage]);
    assert.deepEqual(await call({},second),first);
    await assert.rejects(save(0,targets,second),/AH_MARGIN_CONFLICT/);
    assert.deepEqual(await save(1,{}),{garage,revision:2,targets:{}});
    assert.deepEqual(await save(2,{parts:45}),{garage,revision:3,targets:{parts:45}});
    await assert.rejects(save(0,targets),/AH_MARGIN_CONFLICT/);
    const archive=await rpc('ah_garage_archive');
    assert.deepEqual(archive.marginTargets,await call());
    assert.deepEqual(archive.supplierReturns,[]);
    assert.deepEqual(archive.workshop.data,before.data);
    assert.equal(archive.workshop.revision,before.revision);
    assert.deepEqual((await rpc('ah_garage_archive',{},users.other)).marginTargets,{...blank,garage:garages.other});
    await assert.rejects(rpc('ah_garage_archive',{},users.pascal),/AH_ADMIN_REQUIRED/);
  });
  await t.test('Echtbetrieb nur über Dispatcher, eigener Stand und eigenes Archiv',async()=>{
    const live=(await db.query('select ah_core.operation_provision($1,$2) as g',[garage,actor])).rows[0].g;
    const run=(p_args,user=actor,p_rpc=name)=>rpc('ah_operation_rpc',{p_garage:live,p_actor:user,p_rpc,p_args},user);
    const read={p_garage:live,p_actor:actor};
    await assert.rejects(run(read),/AH_OPERATION_SCOPE/);
    await rpc('ah_operation_start',{p_actor:actor,p_base:garage,p_live:live,p_settings:{}});
    await assert.rejects(run(read,users.other),/AH_OPERATION_SCOPE/);
    await assert.rejects(call(read),/AH_ADMIN_REQUIRED/);
    await assert.rejects(run({...read,p_garage:garage}),/AH_ADMIN_REQUIRED/);
    for(const args of [{wrong:true},{p_revision:'0'},{p_revision:1.2},{p_revision:2147483648}])
      await assert.rejects(run({...read,...args}),/AH_OPERATION_ARGUMENTS/);
    assert.deepEqual(await run({...read,p_revision:null,p_targets:null}),{...blank,garage:live});
    const updated=await run({...read,p_revision:0,p_targets:targets});
    assert.deepEqual(updated,{garage:live,revision:1,targets});
    assert.deepEqual(await run(read),updated);
    assert.deepEqual((await run({},actor,'ah_garage_archive')).marginTargets,updated);
    assert.deepEqual(await call(),{garage,revision:3,targets:{parts:45}});
  });
});
