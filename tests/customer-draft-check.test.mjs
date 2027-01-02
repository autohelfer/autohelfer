import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

const migration='20270102071938_customer_draft_check.sql';
const dest='fibu@example.test';
const draft={customer:'1',channel:'mail',invoice:'12',dest};
const read=(w,data={},user=users.admin)=>w.rpc('ah_contact_manage',{p_action:'read',p_data:data},user);
const check=(w,change={},user)=>read(w,{draftCheck:{...draft,...change}},user);
async function setup(w,user=users.admin){
  const seed=seedWorkshop();
  seed.kunden[0].emailRechnung=dest;
  seed.kunden.push({...seed.kunden[0],id:2,email:dest});
  seed._c.k=2;
  await w.rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()},user);
}
test('Aktualisierung erhält Sperren und bindet beide Quellen an den aktuellen Rechnungsstand',async t=>{
  const w=await workshopDatabase({stopBefore:migration});t.after(()=>w.close());
  await setup(w);
  await assert.rejects(check(w),/AH_CONTACT_ARGUMENTS/);
  await w.rpc('ah_sales_save',{p_key:'a:1',p_rev:0,p_data:{mail:{state:'stop',dest:'alt@example.test'}}});
  await w.rpc('ah_contact_manage',{p_action:'consent',p_rev:0,p_request:randomUUID(),
    p_data:{customer:2,purpose:'marketing',channel:'mail',state:'stop',dest,source:'Synthetischer Test',attested:true}});
  await w.db.query('insert into ah_billing.books(garage) values ($1) on conflict do nothing',[garages.own]);
  await w.db.query('insert into ah_billing.bills(garage,id,rev,body) values ($1,12,4,$2)',
    [garages.own,JSON.stringify({kundeId:1,status:'offen'})]);
  const before=await read(w),snap=await w.rpc('ah_workshop_snapshot');
  await w.db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
  const r=await check(w);
  assert.equal(r.revision,snap.revision);
  assert.equal(r.profileRev,1);assert.equal(r.invoiceRev,4);
  assert.equal(r.actor,users.admin);assert.equal(r.garage,garages.own);
  assert.equal(r.blocked,true);assert.deepEqual(r.stops,[]);
  assert.equal((await check(w,{dest:'neu@example.test'})).blocked,true);
  assert.equal((await check(w,{channel:'wa',dest:'41790000000'})).blocked,false);
  assert.equal((await check(w,{customer:'2'})).invoiceRev,null);
  assert.equal((await check(w,{invoice:null})).invoiceRev,null);
  await w.db.query('update ah_billing.bills set rev=5 where garage=$1',[garages.own]);
  assert.equal((await check(w)).invoiceRev,5);
  await w.db.query("update ah_billing.bills set body=body||'{\"status\":\"storniert\"}'::jsonb where garage=$1",[garages.own]);
  assert.equal((await check(w)).invoiceRev,null);
  assert.deepEqual(await read(w),before);
});
test('Nur aktiver Admin in eigener Garage, keine fremden Daten oder offenen Hilfsfunktionen',async t=>{
  const w=await workshopDatabase();t.after(()=>w.close());
  await setup(w);await setup(w,users.other);
  await w.rpc('ah_sales_save',{p_key:'a:2',p_rev:0,p_data:{mail:{state:'stop',dest}}});
  assert.equal((await check(w)).blocked,true);
  assert.equal((await check(w,{dest:'neu@example.test'})).blocked,false);
  const other=await check(w,{},users.other);
  assert.equal(other.garage,garages.other);assert.deepEqual(other.stops,[]);assert.equal(other.blocked,false);
  await w.rpc('ah_sales_save',{p_key:'a:2',p_rev:1,p_data:{wa:{state:'stop',dest:'+41 (0)79 000 00 00'}}});
  const phone=await check(w,{channel:'wa',dest:'41790000000'});
  assert.equal(phone.blocked,true);assert.equal(phone.stops[0].dest,'+41 (0)79 000 00 00');
  await assert.rejects(check(w,{},users.pascal),/AH_ADMIN_REQUIRED/);
  await assert.rejects(w.authenticated(users.admin,tx=>tx.query(
    "select ah_contacts.draft_check($1,$2::jsonb)",[garages.own,JSON.stringify(draft)])),/permission denied/);
  for(const change of [{channel:'sms'},{customer:'0'},{dest:''},{invoice:'abc'},{garage:garages.other}]){
    await assert.rejects(check(w,change),/AH_CONTACT_ARGUMENTS/);
  }
  await assert.rejects(read(w,{draftCheck:draft,extra:true}),/AH_CONTACT_ARGUMENTS/);
  // Auch der Dispatcher muss genau den Bestand der gewählten Betriebsart prüfen.
  const mode=(await w.db.query('select ah_core.operation_provision($1::text,$2::uuid) as id',[garages.own,users.admin])).rows[0].id;
  await w.rpc('ah_operation_start',{p_actor:users.admin,p_base:garages.own,p_live:mode,p_settings:{theme:'light',owner:users.admin}});
  const call=(p_rpc,p_args)=>w.rpc('ah_operation_rpc',{p_garage:mode,p_actor:users.admin,p_rpc,p_args});
  const args={p_action:'read',p_data:{draftCheck:{...draft,channel:'wa',dest:'41790000000'}}};
  await assert.rejects(call('ah_contact_manage',args));
  // Der Erststart hat bereits einen leeren Bestand. Ein Import überschreibt diesen nie.
  await call('ah_workshop_reserve_ids',{p_request_id:randomUUID(),p_size:16});
  const after={...seedWorkshop().kunden[0],mobile:'079 000 00 00'};
  await call('ah_workshop_patch',{p_operations:[{kind:'kunden',id:after.id,before:null,after}],p_request_id:randomUUID()});
  const isolated=await call('ah_contact_manage',args);
  assert.equal(isolated.garage,mode);assert.equal(isolated.actor,users.admin);assert.equal(isolated.blocked,false);
  await w.db.query('update public.profile set aktiv=false where id=$1',[users.admin]);
  await assert.rejects(check(w));
  await assert.rejects(call('ah_contact_manage',args));
});
