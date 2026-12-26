import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

const migrations=new URL('../supabase/migrations/',import.meta.url);
const versions=(await readdir(migrations)).filter(file=>/^\d{14}_supplier_returns\.sql$/.test(file));
assert.equal(versions.length,1);
const [migration]=versions;
const name='ah_supplier_returns', actor=users.admin, garage=garages.own;
const args=(p_action='list',p_data={},p_request_id=randomUUID())=>
  ({p_garage:garage,p_actor:actor,p_action,p_data,p_request_id});
const sample=()=>({
  id:randomUUID(),revision:0,supplier:'Testlieferant',article:'Sensor',part_no:'S-001',
  returned_on:'2025-01-04',amount_cents:12105,reference:'Auftrag 22',note:'Rücksendung',source_key:'22:material:1'
});
const part={number:'G-1',credited_on:'2025-01-08',amount_cents:7255};

test('Retourenregister nach der Aktualisierung einer bestehenden Garage',async t=>{
  const {db,rpc,authenticated,close}=await workshopDatabase({stopBefore:migration});
  t.after(close);
  for(const user of [actor,users.other]){
    await rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()},user);
  }
  const snapshot=await rpc('ah_workshop_snapshot');
  const before=await rpc('ah_garage_archive');
  await db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
  const call=(...params)=>rpc(name,args(...params));
  const item=sample(),id=item.id;

  await t.test('Leerer Start ohne Veränderung von Bestand und bestehenden Archivfeldern',async()=>{
    assert.deepEqual(await call(),{garage,items:[]});
    const after=await rpc('ah_garage_archive');
    assert.deepEqual(after.supplierReturns,[]);
    assert.deepEqual(after.workshop.data,before.workshop.data);
    assert.equal(after.workshop.revision,before.workshop.revision);
    assert.deepEqual(after.billing,before.billing);
    // Jeder Abruf liefert einen frischen Serverzeitpunkt. Alle übrigen Felder müssen identisch bleiben.
    const history=archive=>archive.vehicleHistory.map(({serverNow,...fields})=>{
      assert.ok(Number.isFinite(Date.parse(serverNow)));
      return fields;
    });
    assert.deepEqual(history(after),history(before));
  });

  await t.test('Keine Tabellenrechte, keine fremden Daten und keine Bearbeitung als Mechaniker',async()=>{
    for(const table of ['supplier_returns','supplier_return_events']){
      await assert.rejects(authenticated(actor,tx=>tx.query('select * from ah_core.'+table)),/permission denied/);
      const result=await db.query("select relrowsecurity from pg_class where oid=$1::regclass",['ah_core.'+table]);
      assert.equal(result.rows[0].relrowsecurity,true);
    }
    await assert.rejects(authenticated(actor,tx=>tx.query('select ah_core.supplier_return_items($1)',[garage])),/permission denied/);
    await assert.rejects(rpc(name,args(),users.other),/AH_ADMIN_REQUIRED/);
    await assert.rejects(rpc(name,{...args(),p_garage:garages.other}),/AH_ADMIN_REQUIRED/);
    await assert.rejects(rpc(name,{...args(),p_actor:users.other}),/AH_ADMIN_REQUIRED/);
    for(const attempt of [args(),args('save',item)]){
      await assert.rejects(rpc(name,{...attempt,p_actor:users.pascal},users.pascal),/AH_ADMIN_REQUIRED/);
    }
    await assert.rejects(rpc(name,args(),''),/AH_LOGIN_REQUIRED/);
    assert.deepEqual((await call()).items,[]);
  });

  await t.test('Nur gültige Beträge, Zürcher Tagesgrenze und erlaubte Felder',async()=>{
    for(const amount_cents of [0,-35,1.2,'10',1_000_000_000,null]){
      await assert.rejects(call('save',{...item,amount_cents}),/AH_RETURN_AMOUNT/);
    }
    const {today,tomorrow}=(await db.query("select d::text as today,(d+1)::text as tomorrow from (select (clock_timestamp() at time zone 'Europe/Zurich')::date as d) t")).rows[0];
    for(const returned_on of ['2025-02-29','01/02/2025',tomorrow]){
      await assert.rejects(call('save',{...item,returned_on}),/AH_RETURN_DATE/);
    }
    for(const change of [{id:'x'},{article:' '},{supplier:{name:'Test'}},{part_no:'1'.repeat(161)},{credits:[]},{revision:null}]){
      await assert.rejects(call('save',{...item,returned_on:today,...change}),/AH_RETURN_INVALID/);
    }
    await assert.rejects(call('save',item,null),/AH_RETURN_INVALID/);
    assert.deepEqual((await call()).items,[]);
  });

  await t.test('Wiederholung bleibt einmalig, Quelle und Revision sind geschützt',async()=>{
    const rid=randomUUID();
    const first=await call('save',item,rid);
    assert.deepEqual(first.items,[{...item,revision:1,credits:[]}]);
    assert.deepEqual(await call('save',item,rid),{...first,replayed:true});
    await assert.rejects(call('save',{...item,article:'Anders'},rid),/AH_RETURN_CONFLICT/);
    await assert.rejects(call('save',item),/AH_RETURN_CONFLICT/);
    await assert.rejects(call('save',{...item,id:randomUUID()}),/AH_RETURN_SOURCE/);
    await assert.rejects(call('save',{...item,revision:1,source_key:''}),/AH_RETURN_SOURCE/);
    const corrected=await call('save',{...item,revision:1,reference:'Auftrag 23'});
    assert.equal(corrected.items[0].revision,2);
    assert.equal(corrected.items[0].reference,'Auftrag 23');
    assert.equal((await call('save',item,rid)).items[0].revision,2);
    assert.deepEqual((await rpc('ah_garage_archive',{},users.other)).supplierReturns,[]);
    assert.deepEqual((await rpc(name,{...args(),p_actor:users.other,p_garage:garages.other},users.other)).items,[]);
  });

  await t.test('Teil- und Vollgutschrift, Korrektur, veraltete zweite Sitzung und Audit',async()=>{
    const credit={id,revision:2,...part}, rid=randomUUID();
    await assert.rejects(call('undo',{id,revision:2}),/AH_RETURN_CONFLICT/);
    await assert.rejects(call('credit',{...credit,credited_on:'2025-01-01'}),/AH_RETURN_DATE/);
    const first=await call('credit',credit,rid);
    assert.deepEqual(first.items[0].credits,[part]);
    assert.deepEqual((await call('credit',credit,rid)).items,first.items);
    await assert.rejects(call('credit',credit),/AH_RETURN_CONFLICT/);
    await assert.rejects(call('save',{...item,revision:3}),/AH_RETURN_CONFLICT/);
    const rest={id,revision:3,credited_on:'2025-01-10',amount_cents:4850};
    await assert.rejects(call('credit',{...rest,number:' g-1 '}),/AH_RETURN_DUPLICATE/);
    await assert.rejects(call('credit',{...rest,amount_cents:4851}),/AH_RETURN_AMOUNT/);
    const full=await call('credit',rest);
    assert.equal(full.items[0].credits.reduce((sum,c)=>sum+c.amount_cents,0),12105);
    await assert.rejects(call('credit',{...rest,revision:4,amount_cents:1}),/AH_RETURN_AMOUNT/);
    const undo=await call('undo',{id,revision:4});
    assert.equal(undo.items[0].revision,5);
    assert.deepEqual(undo.items[0].credits,[part]);
    assert.deepEqual((await rpc('ah_garage_archive')).supplierReturns,undo.items);
    const unchanged=await rpc('ah_workshop_snapshot');
    assert.deepEqual(unchanged.data,snapshot.data);
    assert.equal(unchanged.revision,snapshot.revision);
    const events=await db.query('select action from ah_core.supplier_return_events where garage=$1 and return_id=$2 order by revision',[garage,id]);
    assert.deepEqual(events.rows.map(x=>x.action),['save','save','credit','credit','undo']);
  });

  await t.test('Getrennte Register für Test- und Echtbetrieb, aktive Inhaberschaft erforderlich',async()=>{
    const live=(await db.query('select ah_core.operation_provision($1,$2) as g',[garage,actor])).rows[0].g;
    const run=(p_args,user=actor)=>rpc('ah_operation_rpc',{p_garage:live,p_actor:user,p_rpc:name,p_args},user);
    const read={...args(),p_garage:live};
    await assert.rejects(run(read),/AH_OPERATION_SCOPE/);
    await rpc('ah_operation_start',{p_actor:actor,p_base:garage,p_live:live,p_settings:{}});
    await assert.rejects(run(read,users.other),/AH_OPERATION_SCOPE/);
    await assert.rejects(run(args()),/AH_ADMIN_REQUIRED/);
    await assert.rejects(rpc(name,read),/AH_ADMIN_REQUIRED/);
    await assert.rejects(run({...read,wrong:true}),/AH_OPERATION_ARGUMENTS/);
    assert.deepEqual(await run(read),{garage:live,items:[]});
    const result=await run({...args('save',{...item,article:'Nur Echtbetrieb'}),p_garage:live});
    assert.equal(result.items[0].article,'Nur Echtbetrieb');
    assert.equal((await call()).items[0].article,'Sensor');
    assert.equal((await call()).items[0].credits.length,1);
    const archive=await rpc('ah_operation_rpc',{p_garage:live,p_actor:actor,p_rpc:'ah_garage_archive',p_args:{}});
    assert.deepEqual(archive.supplierReturns,result.items);
  });
});
