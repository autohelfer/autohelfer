import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users} from './support/workshop-db.mjs';

test('Reifenkontrolle am Fahrzeug – Auftrag, Messwerte und Mandant',async t=>{
  const {rpc,close}=await workshopDatabase();t.after(close);
  const seed=seedWorkshop();
  seed.auftraege[0].kmEingang='87500';
  await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()},users.admin);
  const stock=async()=>(await rpc('ah_shared',{},users.admin)).areas.tires;
  const put=async rows=>rpc('ah_shared',{p_area:'tires',p_rev:(await stock())?.rev||0,p_value:{rows,next:2001,max:70}},users.admin);
  const wheel={id:1,kundeId:1,fahrzeugId:1,einlagerungsNr:'0014',status:'ausgegeben',amFahrzeug:true,
    saison:'winter',hersteller:'Continental',breite:'225',quer:'45',rad:'R18',umfang:'komplett',bemerkung:'Privat'};
  const stored={...wheel,id:2,status:'eingelagert',amFahrzeug:false,einlagerungsNr:'1015',regal:'A-01'};
  const view=(u=users.pascal)=>rpc('ah_workshop_tire_change',{p_order_id:1,p_data:{action:'inspect_view'}},u);
  await put([stored,wheel]);
  await assert.rejects(view(),/AH_OWN_ORDER_REQUIRED/);
  await rpc('ah_workshop_time',{p_action:'start',p_order_id:1,p_request_id:randomUUID()},users.pascal);
  await assert.rejects(view(users.ruben),/AH_OWN_ORDER_REQUIRED/);
  await assert.rejects(view(users.other),/AH_/);
  await put([stored]);
  assert.equal((await view()).createWheel,true);
  for(const rows of [[{...wheel,kundeId:2}],[wheel,{...wheel,id:3,einlagerungsNr:'1100'}]]){
    await put(rows);await assert.rejects(view(),/AH_TIRE_REVIEW/);
  }
  await put([stored,wheel]);
  let v=await view();
  assert.equal(v.wheel.einlagerungsNr,'0014');assert.equal(v.km,'87500');
  assert.ok(!JSON.stringify(v).includes('Privat'));
  const save=(extra={},id=randomUUID())=>rpc('ah_workshop_tire_change',{p_order_id:1,p_request_id:id,p_data:{
    action:'inspect_save',revision:v.revision,stockRev:v.stockRev,setId:1,grade:'recommend',axle:'rear',
    profiles:['5','5','3','3.5'],km:'87500',...extra}},users.pascal);
  await put([stored,wheel]);await assert.rejects(save(),/AH_CONFLICT/);v=await view();
  for(const bad of [{setId:2},{km:''},{grade:'other'},{profiles:[1,2,3]},{profiles:[1,2,3,21]},{grade:'ok',profiles:[2,4,4,4]}])
    await assert.rejects(save(bad),/AH_/);
  const key=randomUUID(),result=await save({},key);
  assert.deepEqual((await save({},key)).revision,result.revision);
  const job=result.data.auftraege[0],check=job.reifenKontrolle;
  assert.equal(job.status,'in_arbeit');assert.equal(check.km,87500);assert.equal(check.occasion,'Service');
  assert.equal(check.mechanic,'Pascal Runser');assert.equal(check.note,'Ersatz hinten empfohlen');
  const after=(await stock()).value;
  assert.deepEqual(after.rows[0],stored);assert.equal(after.rows[1].ptHR,'3.5');
  assert.deepEqual(after.rows[1].montagePruefung,check);assert.equal(after.next,2001);
  v=await view();await save({grade:'replace'});assert.equal((await stock()).value.rows[1].zustand,'nok');
  v=await view();await save({grade:'ok'});assert.equal((await stock()).value.rows[1].handlungsbedarf,'');
});

test('Erster Besuch ohne Reifenlager – genau ein montierter Satz',async t=>{
  const {rpc,close}=await workshopDatabase();t.after(close);
  await rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()},users.admin);
  const stock=async()=>(await rpc('ah_shared',{},users.admin)).areas.tires;
  await rpc('ah_workshop_time',{p_action:'start',p_order_id:1,p_request_id:randomUUID()},users.pascal);
  const view=()=>rpc('ah_workshop_tire_change',{p_order_id:1,p_data:{action:'inspect_view'}},users.pascal);
  const v=await view();
  assert.equal(v.createWheel,true);assert.equal(await stock(),undefined);
  const newWheel={season:'winter',front:{brand:'Goodyear',size:'225/75 R16C'}};
  const save=(extra={},id=randomUUID())=>rpc('ah_workshop_tire_change',{p_order_id:1,p_request_id:id,p_data:{
    action:'inspect_save',revision:v.revision,stockRev:v.stockRev,setId:null,grade:'ok',axle:'all',
    profiles:['6','6','5.5','5.5'],km:'67500',newWheel,...extra}},users.pascal);
  for(const bad of [{newWheel:null},{newWheel:{...newWheel,season:'?'}},{newWheel:{...newWheel,front:{brand:'X',size:'abc'}}},
    {newWheel:{...newWheel,rear:{brand:'',size:'215/55 R16'}}},{setId:2},{profiles:['1']}])await assert.rejects(save(bad),/AH_/);
  assert.equal(await stock(),undefined);
  const key=randomUUID();
  const [first,retry]=await Promise.all([save({},key),save({},key)]);
  assert.equal(first.revision,retry.revision);
  await assert.rejects(save(),/AH_CONFLICT/);
  const s=(await stock()).value;
  assert.equal(s.rows.length,1);assert.equal(s.next,1002);
  const r=s.rows[0];assert.equal(r.einlagerungsNr,'1001');assert.equal(r.amFahrzeug,true);assert.equal(r.regal,'');
  assert.equal(r.status,'ausgegeben');assert.equal(r.radH,'R16C');assert.equal(r.herstellerH,'Goodyear');
  assert.equal(first.data.auftraege[0].reifenKontrolle.setId,r.id);
  assert.equal((await view()).wheel.einlagerungsNr,'1001');
});
