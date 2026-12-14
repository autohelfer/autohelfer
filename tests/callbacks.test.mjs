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
