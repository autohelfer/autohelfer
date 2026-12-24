import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users} from './support/workshop-db.mjs';

test('Rückrufe nur in der eigenen Garage, idempotente Anlage und Status mit Versionsprüfung',async t=>{
  const {rpc,authenticated,close}=await workshopDatabase();
  t.after(close);
  for(const id of [users.admin,users.other])await rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()},id);
  const call=(args={},user)=>rpc('ah_callbacks',args,user);
  const id=randomUUID(),data={phone:'+41790000001',caller:'Test',topic:'Termin',note:'Räder wechseln'};
  const create={p_action:'create',p_id:id,p_data:data};
  const done={p_action:'done',p_id:id,p_rev:1};
  await assert.rejects(call({},users.pascal),/AH_ADMIN_REQUIRED/);
  await assert.rejects(call(create,users.ruben),/AH_ADMIN_REQUIRED/);
  await assert.rejects(authenticated(users.admin,tx=>tx.query('select * from ah_billing.callbacks')),/permission denied/);
  for(const values of [{phone:'+4100'},{topic:'X'},{note:' '},{note:'a'.repeat(701)}]){
    await assert.rejects(call({...create,p_data:{...data,...values}}),/check constraint/);
  }
  assert.deepEqual(await call(),[]);
  assert.equal((await call(create))[0].revision,1);
  assert.equal((await call(create)).length,1);
  await assert.rejects(call({...create,p_data:{...data,note:'anderer Anruf'}}),/AH_CALL_CONFLICT/);
  assert.deepEqual(await call({},users.other),[]);
  await assert.rejects(call(done,users.other),/AH_CALL_CONFLICT/);
  assert.equal((await call(done))[0].revision,2);
  await assert.rejects(call(done),/AH_CALL_CONFLICT/);
  assert.equal((await call({p_action:'reopen',p_id:id,p_rev:2}))[0].completed,null);
  assert.equal((await rpc('ah_garage_archive')).callbacks[0].note,data.note);
  assert.equal((await rpc('ah_garage_archive',{},users.other)).callbacks.length,0);
});

test('Telefonnotizen behalten Farbe und Priorität bei gleichzeitiger Nutzung beider Versionen',async t=>{
  const {db,rpc,close}=await workshopDatabase();
  t.after(close);
  for(const user of [users.admin,users.other]){
    await rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()},user);
  }
  const call=(args={},user)=>rpc('ah_callbacks_v2',args,user);
  const [old,id]=[randomUUID(),randomUUID()].sort();
  const data={phone:'+41790000001',caller:'Test',topic:'Rückruf',note:'Offerte prüfen'};
  await rpc('ah_callbacks',{p_action:'create',p_id:old,p_data:data});
  const [existing]=await call();
  assert.equal(existing.paper,'yellow');
  assert.equal(existing.urgent,false);
  assert.equal(existing.revision,1);
  const create={p_action:'create',p_id:id,p_data:{...data,paper:'blue',urgent:true}};
  await assert.rejects(db.transaction(async tx=>{
    await tx.exec('set local role anon');
    return tx.query('select public.ah_callbacks_v2()');
  }),/permission denied/);
  await assert.rejects(call({},users.pascal),/AH_ADMIN_REQUIRED/);
  await assert.rejects(call(create,users.ruben),/AH_ADMIN_REQUIRED/);
  const open=await call(create);
  assert.deepEqual(open.map(r=>r.id),[id,old]);
  assert.equal(open[0].paper,'blue');
  assert.equal(open[0].urgent,true);
  for(const key of ['actor','garage','handled_by'])assert.ok(!(key in open[0]));
  assert.deepEqual(await call(create),open);
  await assert.rejects(call({...create,p_data:{...create.p_data,urgent:false}}),/AH_CALL_CONFLICT/);
  const edit={p_action:'update',p_id:id,p_rev:1,p_data:{...data,note:'Geändert',paper:'mint',urgent:false}};
  for(const change of [{paper:'red'},{paper:null},{urgent:'false'},{urgent:1},{note:'   '}]){
    await assert.rejects(call({...edit,p_data:{...edit.p_data,...change}}),/AH_CALL_INVALID/);
  }
  assert.deepEqual(await call({},users.other),[]);
  await assert.rejects(call(edit,users.other),/AH_CALL_CONFLICT/);
  await assert.rejects(call(edit,users.pascal),/AH_ADMIN_REQUIRED/);
  assert.deepEqual(await call(),open);
  const updated=await call(edit);
  assert.deepEqual(updated.map(r=>r.id),[old,id]);
  assert.deepEqual(updated[1],{...open[0],...edit.p_data,revision:2});
  await assert.rejects(call(edit),/AH_CALL_CONFLICT/);
  await assert.rejects(rpc('ah_callbacks',{p_action:'done',p_id:id,p_rev:1}),/AH_CALL_CONFLICT/);
  await rpc('ah_callbacks',{p_action:'done',p_id:id,p_rev:2});
  await assert.rejects(call({...edit,p_rev:3}),/AH_CALL_CONFLICT/);
  const reopened=await call({p_action:'reopen',p_id:id,p_rev:3});
  assert.deepEqual(reopened[1],{...updated[1],revision:4});
  await call({...edit,p_rev:4,p_data:{...edit.p_data,paper:'pink',urgent:true}});
  const done=await call({p_action:'done',p_id:id,p_rev:5});
  assert.ok(done[1].completed);
  assert.equal(done[1].revision,6);
  const archived=(await rpc('ah_garage_archive')).callbacks.find(row=>row.id===id);
  assert.equal(archived.paper,'pink');
  assert.equal(archived.urgent,true);
  assert.equal(archived.note,'Geändert');

  // 39 · Ein einziger Aufruf speichert die Ergänzung und schliesst das To-do ab.
  const finish={p_id:old,p_rev:1,p_action:'update_done',p_data:{...data,note:'Antwort erhalten',paper:'mint',urgent:true}};
  await assert.rejects(call({...finish,p_rev:2}),/AH_CALL_CONFLICT/);
  await assert.rejects(call({...finish,p_data:{...finish.p_data,note:''}}),/AH_CALL_INVALID/);
  await assert.rejects(call(finish,users.pascal),/AH_ADMIN_REQUIRED/);
  assert.deepEqual(await call(),done);
  const finished=(await call(finish)).find(row=>row.id===old);
  assert.equal(finished.note,'Antwort erhalten');
  assert.ok(finished.completed);
  assert.equal(finished.paper,'mint');
  assert.equal(finished.urgent,true);
  await assert.rejects(call(finish),/AH_CALL_CONFLICT/);
  const restored=(await call({p_action:'reopen',p_id:old,p_rev:finished.revision})).find(row=>row.id===old);
  assert.equal(restored.note,'Antwort erhalten');
  assert.equal(restored.completed,null);
});
