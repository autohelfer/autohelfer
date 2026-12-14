import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users} from './support/workshop-db.mjs';
test('Einmaliger Import · leere Garage, mehrere Autos, Nummernblöcke, Doppelversuch, Rückweisung',async t=>{
  const {rpc,close}=await workshopDatabase();t.after(close);
  const seed=seedWorkshop();
  await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()},users.other);
  await rpc('ah_workshop_import',{p_data:{...seed,kunden:[],fahrzeuge:[],auftraege:[]},p_request_id:randomUUID()});
  const block=await rpc('ah_workshop_reserve_ids',{p_request_id:randomUUID()});
  const base={kid:'001',id:'09',vorname:'Anja',nachname:'Test',marke:'Ford',vin:'AAA00000000001234'};
  const car={...base,id:'10',vin:'AAA00000000002345',km:201};
  const send=(p_rows,user,p_request=randomUUID())=>rpc('ah_fleet_import',{p_request,p_rows},user);
  await assert.rejects(send([base],users.pascal),/AH_ADMIN_REQUIRED/);
  await assert.rejects(send([base],users.other),/AH_FLEET_NOT_EMPTY/);
  for(const fields of [{marke:''},{id:''},{kid:'?'},{email:{x:1}},{vin:'ABC'},{km:-2},{role:'test'}])
    await assert.rejects(send([base,{...car,...fields}]),/AH_FLEET_INVALID/);
  for(const fields of [{id:'09'},{vin:base.vin},{nachname:'Anders'}])
    await assert.rejects(send([base,{...car,...fields}]),/AH_FLEET_CONFLICT/);
  assert.deepEqual((await rpc('ah_workshop_snapshot')).data.kunden,[]);
  const uuid=randomUUID(),rows=[base,car,{kid:'005',id:'11',firma:'Muster AG',marke:'VW'}];
  const {data}=await send(rows,users.admin,uuid);
  assert.equal(data.kunden.length,2);
  assert.equal(data.fahrzeuge.length,3);
  assert.equal(data.kunden[0].id,block.k.end+1);
  assert.equal(data.fahrzeuge[1].kundeId,data.kunden[0].id);
  assert.equal(data.fahrzeuge[2].kundeId,data.kunden[1].id);
  assert.equal(data.fahrzeuge[0].importNr,'09');
  assert.equal(data.fahrzeuge[0].nachname,undefined);
  assert.equal(data.kunden[0].vin,undefined);
  assert.deepEqual((await send(rows,users.admin,uuid)).data,data);
  await assert.rejects(send(rows),/AH_FLEET_NOT_EMPTY/);
  assert.equal((await rpc('ah_workshop_reserve_ids',{p_request_id:randomUUID()})).f.next,block.f.end+4);
  assert.equal((await rpc('ah_workshop_snapshot',{},users.other)).data.kunden.length,1);
});

test('Grenzfall · 10’000 Fahrzeuge, keine Teilübernahme bei Überschreitung',async t=>{
  const {rpc,close}=await workshopDatabase();t.after(close);
  await rpc('ah_workshop_import',{p_data:{...seedWorkshop(),kunden:[],fahrzeuge:[],auftraege:[]},p_request_id:randomUUID()});
  const rows=Array.from({length:10000},(_,i)=>({kid:'K'+(i>>1),id:'F'+i,nachname:'Müller '+(i>>1),
    strasse:'Musterstrasse 1',plz:'4132',ort:'Testort',marke:'Škoda',modell:'Fabia',km:i,kennzeichen:'BL '+(20000+i)}));
  const send=p_rows=>rpc('ah_fleet_import',{p_rows,p_request:randomUUID()});
  await assert.rejects(send([...rows,{...rows[0],id:'F10000'}]),/AH_FLEET_INVALID/);
  assert.equal((await rpc('ah_workshop_snapshot')).data.fahrzeuge.length,0);
  const {data}=await send(rows);
  assert.equal(data.kunden.length,5000);
  assert.equal(data.fahrzeuge.length,10000);
  assert.equal(data.fahrzeuge[9999].kundeId,data.kunden[4999].id);
  assert.equal(data.fahrzeuge[9999].km,9999);
});
