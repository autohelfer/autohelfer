import {test} from 'node:test';
import callbackTime from '../lib/callback-time.js';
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

const {encode,decode,valid}=callbackTime;
const phone='+41790000001';
const winter='2027-02-01T10:00',summer='2027-06-01T14:30';
const firstLine='Rückruf am 01.02.2027 um 10:00 Uhr (Schweiz)';

test('Nur eindeutige Schweizer Ortszeiten lassen sich als Rückruf speichern',()=>{
  for(const due of [winter,summer,'2028-02-29T00:00','2027-03-28T01:59','2027-03-28T03:00','2027-10-31T01:59','2027-10-31T03:00']){
    assert.equal(valid(due),true,due);
    const data={phone,note:'Zeit bestätigen',due};
    assert.deepEqual(decode(encode(data)),data);
  }
  for(const due of ['2027-03-28T02:30','2027-10-31T02:30','2027-02-29T10:00','2027-10-10T24:00','2027-10-10T10:00Z',false,{}]){
    assert.equal(valid(due),false,String(due));
    assert.throws(()=>encode({phone,note:'Zeit bestätigen',due}),{code:'AH_CALL_DUE'});
  }
  assert.equal(valid(null),false);
});

test('Freie Notizen bleiben lesbar und erhalten keine versehentliche Fälligkeit',()=>{
  for(const note of ['Morgen um 10 Uhr Meier zurückrufen.','Rückruf am 01.02.2027 um 10:00 Uhr','Vorschlag:\n'+firstLine+'\nZeit bestätigen']){
    const row={phone,note,urgent:true};
    assert.deepEqual(encode({...row,due:null}),row);
    assert.deepEqual(decode(row),{...row,due:null});
  }
  for(const note of [firstLine,'Rückruf am 28.03.2027 um 02:30 Uhr (Schweiz)\nZeit bestätigen']){
    assert.deepEqual(decode({phone,note}),{phone,note,due:null});
  }
  for(const note of [firstLine,firstLine+'\nDoppelte Terminzeile']){
    assert.throws(()=>encode({phone,note,due:null}),{code:'AH_CALL_RESERVED'});
    assert.throws(()=>encode({phone,note,due:summer}),{code:'AH_CALL_RESERVED'});
  }
});

test('Kein geplanter Rückruf ohne gültige Rufnummer',()=>{
  for(const value of [undefined,'','079 000 00 01','+4100']){
    const row={phone:value,note:firstLine+'\nFrei erfasste Notiz'};
    assert.deepEqual(decode(row),{...row,due:null});
    assert.throws(()=>encode({phone:value,note:'Zeit bestätigen',due:winter}),{code:'AH_CALL_PHONE'});
  }
});

test('Die 700 Zeichen umfassen die Terminzeile und zählen Unicode-Zeichen wie PostgreSQL',()=>{
  for(const due of [null,winter]){
    const maxLength=700-(due?firstLine.length+1:0);
    const data={phone,note:'ü'.repeat(maxLength-1)+'🚗',due};
    const encoded=encode(data);
    assert.equal([...encoded.note].length,700);
    assert.deepEqual(decode(encoded),data);
    assert.throws(()=>encode({...data,note:data.note+'x'}),{code:'AH_CALL_LENGTH',maxLength});
  }
});

test('Rückrufzeit mit bestehendem Schreibweg, älteren Geräten und erneutem Versuch',async t=>{
  const {rpc,close}=await workshopDatabase();
  t.after(close);
  for(const user of [users.admin,users.other]){
    await rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()},user);
  }
  const call=(args={},user)=>rpc('ah_callbacks_v2',args,user);
  const old=randomUUID(),id=randomUUID();
  const data={phone:'+41790000001',topic:'Rückruf',note:'Zeit bestätigen',paper:'blue',urgent:false};
  const create={p_id:id,p_action:'create',p_data:encode({...data,due:winter})};
  const [before]=await call({p_id:old,p_action:'create',p_data:data});
  assert.deepEqual(decode(before),{...before,due:null});
  assert.deepEqual(create.p_data,{...data,note:firstLine+'\n'+data.note});
  await assert.rejects(call(create,users.ruben),/AH_ADMIN_REQUIRED/);
  const record=rows=>rows.find(r=>r.id===id);
  const created=await call(create);
  assert.equal(decode(record(created)).due,winter);
  assert.deepEqual(await call(create),created);
  assert.equal(record(await rpc('ah_callbacks')).note,create.p_data.note);
  const archiveNote=async()=>record((await rpc('ah_garage_archive')).callbacks).note;
  assert.equal(await archiveNote(),create.p_data.note);
  const retry={p_id:id,p_action:'update',p_rev:1,p_data:encode({...data,due:summer})};
  await assert.rejects(call({...create,p_data:retry.p_data}),/AH_CALL_CONFLICT/);
  await assert.rejects(call(retry,users.pascal),/AH_ADMIN_REQUIRED/);
  await assert.rejects(call(retry,users.other),/AH_CALL_CONFLICT/);
  assert.deepEqual(await call({},users.other),[]);
  const updated=await call(retry);
  assert.equal(updated.length,2);
  assert.deepEqual(decode(record(updated)),{...decode(record(created)),due:summer,revision:2});
  assert.equal(await archiveNote(),'Rückruf am 01.06.2027 um 14:30 Uhr (Schweiz)\n'+data.note);
  await assert.rejects(call(retry),/AH_CALL_CONFLICT/);
  // Ein älteres Gerät bearbeitet den sichtbaren Text ohne eigene Datumsfelder.
  const legacy=await call({...retry,p_rev:2,p_data:{...retry.p_data,note:record(updated).note+'!',urgent:true}});
  assert.equal(decode(record(legacy)).due,summer);
  assert.equal(decode(record(legacy)).note,data.note+'!');
  const finish=record(await call({...retry,p_rev:3,p_action:'update_done',p_data:create.p_data}));
  assert.ok(finish.completed);
  assert.equal(decode(finish).due,winter);
  await assert.rejects(call({...retry,p_rev:finish.revision}),/AH_CALL_CONFLICT/);
  const reopened=record(await call({p_action:'reopen',p_id:id,p_rev:finish.revision}));
  assert.equal(reopened.completed,null);
  assert.equal(decode(reopened).due,winter);
  const cleared=record(await call({...retry,p_rev:reopened.revision,p_data:encode({...data,due:null})}));
  assert.equal(decode(cleared).due,null);
  assert.equal(cleared.note,data.note);
  assert.equal(await archiveNote(),data.note);
});
