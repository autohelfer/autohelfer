import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';
test('Kundenradar uses existing shared profile CAS and central contact authorization',async()=>{
 const w=await workshopDatabase();
 try{
  const seed=seedWorkshop();seed.kunden[0].email='mara@example.test';for(const a of seed.auftraege)a.status='storniert';
  await w.rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()});
  const second='55555555-5555-4555-8555-555555555555';
  await w.db.query("insert into public.profile(id,garage_id,rolle,vorname,nachname) values($1,$2,'admin','Zweite','Leitung')",[second,garages.own]);
  const record={customerRadar:{version:1,status:'later',baseline:'2026-01-01',at:'2026-12-01',until:'2026-12-31',actor:users.admin,fid:1}};
  const data={...record,model:'Unverändert'};
  const saved=await w.rpc('ah_sales_save',{p_key:'a:1',p_rev:0,p_data:data});
  assert.equal(saved.rev,1);
  const fresh=await w.rpc('ah_sales_read',{},second);assert.deepEqual(fresh['a:1'].data,data);
  await assert.rejects(w.rpc('ah_sales_save',{p_key:'a:1',p_rev:0,p_data:{}},second),/AH_SALES_CONFLICT/);
  await assert.rejects(w.rpc('ah_sales_save',{p_key:'a:1',p_rev:1,p_data:{}},users.pascal),/AH_ADMIN_REQUIRED/);
  const other=await w.rpc('ah_sales_read',{},users.other);assert.equal(other['a:1'],undefined);
  const call=(p_action,p_data={},opts={})=>w.rpc('ah_contact_manage',{p_action,p_data,p_request:randomUUID(),...opts});
  const input={purpose:'marketing',customer:1,vehicle:1,topic:'customer_radar',channel:'mail',text:'Persönlicher Testentwurf.',subject:'Gruss',language:'de'};
  const denied=await call('draft',input,{p_rev:0});assert.equal(denied.proposal.status,'review');
  await call('consent',{customer:1,purpose:'marketing',channel:'mail',dest:'mara@example.test',state:'ok',source:'Testfreigabe',attested:true},{p_rev:0});
  const draft=(await call('draft',input,{p_id:denied.proposal.id,p_rev:denied.proposal.rev})).proposal;
  assert.equal(draft.status,'draft');
  const approved=(await call('approve',{reviewed:true},{p_id:draft.id,p_rev:draft.rev})).proposal;
  const ticket=await call('claim',{}, {p_id:approved.id,p_rev:approved.rev});
  assert.ok(ticket.handoff);assert.equal(ticket.proposal.confirmedAt,null);
  const confirmed=await call('confirm',{sent:true,claim:ticket.proposal.claim},{p_id:ticket.proposal.id,p_rev:ticket.proposal.rev});
  assert.ok(confirmed.proposal.confirmedAt);
  const after=await w.rpc('ah_sales_read',{},second);assert.deepEqual(after['a:1'].data.customerRadar,record.customerRadar);
 }finally{await w.db.close();}
});
