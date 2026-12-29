import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

const migration='20261229001620_invoice_settlements.sql';
const day='2025-12-31',account='CH4431999123000889012';
function bill(id){
  const base=('25'+String(id).padStart(4,'0')).padStart(26,'0');
  let c=0;
  for(const digit of base)c=[0,9,4,6,8,2,7,1,3,5][(c+Number(digit))%10];
  return {id,datum:'2025-12-30',auftragId:id,kundeId:1,status:'ausstehend',total:108.1,
    subtotal:100,mwstBetrag:8.1,mwst:8.1,qrr:base+((10-c)%10),
    positionen:[{beschreibung:'Test',typ:'arbeit',menge:1,preis:100,zwischensumme:100}],
    snapshot:{firma:{name:'Test',qr_iban:'CH4431999123000889012',strasse:'Weg',plz:'4000',ort:'Basel',
      mahnung1_gebuehr:0,mahnung2_gebuehr:20,mahnung3_gebuehr:40}}};
}
async function setup(t,upgrade=false,secondCustomer=false){
  const {db,rpc,close,authenticated}=await workshopDatabase(upgrade?{stopBefore:migration}:{});
  t.after(close);
  const seed=seedWorkshop();
  if(secondCustomer){
    seed.kunden.push({...seed.kunden[0],id:2,nachname:'Beispiel'});
    seed._c.k=2;seed.auftraege[3].kundeId=2;seed.fahrzeuge[3].kundeId=2;
  }
  seed.auftraege.forEach(a=>a.status='freigegeben');
  await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()});
  const send=(action,rows,args={},id=randomUUID(),user=users.admin)=>rpc('ah_invoice_commit',{
    p_request_id:id,p_payload:{action,rows,...args}},user);
  const get=async id=>(await rpc('ah_invoice_state',{p_revision:-1})).rows.find(b=>b.id===id);
  const change=async(r,patch)=>{
    await send('change',[{...r,...patch}]);
    return get(r.id);
  };
  const pay=(r,bezahlt,full=false)=>change(r,{bezahlt,bezahltAm:day,zahlungsart:'Twint',status:full?'bezahlt':r.status});
  const settle=async(r,kind,cents,fields={},key=randomUUID(),scope={})=>{
    await send('settle',[{id:r.id,rev:r._rev,kind,cents,proof:'Beleg '+key,day,reason:'Geprüfter Test',...fields}],
      {actor:users.admin,garage:garages.own,...scope},key);
    return get(r.id);
  };
  return {db,rpc,get,send,change,pay,settle,authenticated};
}

test('FIN-01 · Upgrade, Stufen, Gebühren und Gegenbuchungen',async t=>{
  const {db,get,send,pay,settle,change,authenticated}=await setup(t,true);
  await send('issue',[bill(1)]);
  const original=await get(1);
  await db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
  assert.deepEqual(await get(1),original);
  await assert.rejects(authenticated(users.admin,tx=>tx.query(
    'select ah_billing.write_book_before_settlements(null,null)')),/permission denied/);
  await assert.rejects(change(original,{status:'bezahlt'}),/AH_FIN_STATE/);
  await assert.rejects(change(original,{bezahlt:40,bezahltAm:day}),/AH_FIN_INPUT/);
  await assert.rejects(change(original,{bezahlt:40,bezahltAm:'2025-12-29',zahlungsart:'Bar'}),/AH_FIN_DATE/);
  await assert.rejects(pay(original,0.01),/AH_FIN_AMOUNT/);
  await assert.rejects(pay(original,120,true),/AH_FIN_AMOUNT/);
  await assert.rejects(pay(original,108.1),/AH_FIN_AMOUNT/);
  let b=await pay(original,40);
  assert.equal(b.zahlungen[0].datum,day);
  assert.ok(Date.parse(b.zahlungen[0].erfasstAm));
  assert.equal(b.zahlungen[0].actor,users.admin);
  await assert.rejects(change(b,{status:'storniert',bezahlt:0}),/AH_FIN_CANCEL/);
  for(const mahnstufe of [1,2,3,2]){
    b=await change(b,{mahnstufe,status:'mahnung'});
    assert.equal(b.zahlungen.length,1);
    assert.equal(b.qrr,original.qrr);
    assert.deepEqual(b.snapshot,original.snapshot);
  }
  b=await pay(b,108.1);
  await assert.rejects(change(b,{mahnstufe:1,status:'bezahlt'}),/AH_FIN_WAIVE/);
  await assert.rejects(settle(b,'waive',2000,{reason:''}),/AH_FIN_INPUT/);
  await assert.rejects(settle(b,'loss',2000),/AH_FIN_AMOUNT/);
  b=await settle(b,'waive',2000);
  assert.equal(b.status,'bezahlt');
  assert.equal(b.waived,20);
  assert.deepEqual(b.zahlungen.map(z=>z.betrag),[40,68.1]);
  assert.equal(b.finEvents.at(-1).kind,'waive');
  await assert.rejects(change(b,{finEvents:[]}),/AH_BILL_CONFLICT/);
  await assert.rejects(change(b,{status:'storniert'}),/AH_FIN_CANCEL/);
});

test('FIN-01 · Zwei Belege, Verknüpfung, Nachweis, Gutschrift und Ausfall',async t=>{
  const {send,pay,get,settle,change}=await setup(t);
  for(const id of [1,2,3,4])await send('issue',[bill(id)]);
  const a=await pay(await get(1),60),b=await get(2);
  const target={target:2,targetRev:b._rev};
  await assert.rejects(settle(a,'transfer',6000,{...target,targetRev:77}),/AH_BILL_CONFLICT/);
  await assert.rejects(settle(a,'transfer',6500,target),/AH_FIN_AMOUNT/);
  await assert.rejects(settle(a,'refund',6000,{proof:' '}),/AH_FIN_INPUT/);
  await assert.rejects(settle(a,'reverse',6000,{},randomUUID(),{garage:garages.other}),/AH_FIN_ROLE/);
  await assert.rejects(settle(a,'reverse',6000,{},randomUUID(),{actor:users.pascal}),/AH_FIN_ROLE/);
  assert.deepEqual(await get(2),b);
  assert.deepEqual(await get(1),a);
  const key=randomUUID();
  const src=await settle(a,'transfer',6000,target,key);
  assert.deepEqual(await settle(a,'transfer',6000,target,key),src);
  await assert.rejects(settle(a,'reverse',6000,{},key),/AH_REQUEST_REUSED/);
  const dst=await get(2);
  assert.equal(src.bezahlt,0);assert.equal(src.status,'ausstehend');
  assert.equal(src._rev,dst._rev);
  assert.equal(src.finEvents[0].id,dst.finEvents[0].id);
  assert.equal(dst.finEvents[0].other,src.id);
  assert.equal(dst.finEvents[0].actor,users.admin);
  assert.equal(dst.finEvents[0].reason,'Geprüfter Test');
  assert.equal([...src.zahlungen,...dst.zahlungen].reduce((n,z)=>n+z.betrag,0),60);
  const credit=await settle(dst,'credit',1000,{proof:'GS-100'});
  assert.equal(credit.total,108.1);assert.equal(credit.minderung,10);
  assert.deepEqual(credit.zahlungen,dst.zahlungen);
  assert.equal((await pay(credit,98.1,true)).status,'bezahlt');
  const short=await pay(await get(3),98.1);
  const loss=await settle(short,'loss',1000);
  assert.equal(loss.finEvents.at(-1).kind,'loss');assert.equal(loss.status,'bezahlt');
  assert.deepEqual(loss.zahlungen,short.zahlungen);
  const over=await settle(await get(4),'extra',12000,{method:'Überweisung',account,proof:'Bank-001'});
  assert.equal(over.bezahlt,120);assert.equal(over.total,108.1);
  await assert.rejects(settle(over,'extra',12000,{method:'Überweisung',account,proof:'BANK-001'}),/AH_FIN_DUPLICATE/);
  const refunded=await settle(over,'refund',1190);
  assert.equal(refunded.bezahlt,108.1);
  await assert.rejects(change(refunded,{status:'storniert'}),/AH_FIN_CANCEL/);
  const more=await settle(refunded,'extra',10810,{method:'Überweisung',account,proof:'Bank-002'});
  assert.equal(more.bezahlt,216.2);assert.equal(more.total,108.1);
  const reversed=await settle(more,'reverse',10810);
  assert.equal(reversed.bezahlt,108.1);
  const clear=await settle(reversed,'refund',10810);
  assert.equal(clear.status,'ausstehend');
  const cancelled=await change(clear,{status:'storniert'});
  assert.deepEqual(cancelled.finEvents,clear.finEvents);
  assert.equal(cancelled.zahlungen.at(-1).betrag,-108.1);
});

test('FIN-01 · Bankrest nur einzeln, alte Revision, letzte fünf Rappen, Zahlung bei Ausstellung',async t=>{
  const {get,send,pay,rpc,settle}=await setup(t);
  for(const id of [1,2,3])await send('issue',[bill(id)]);
  const b=await pay(await get(1),40);
  const key=proof=>createHash('sha256').update(account+'|'+proof).digest('hex');
  const entry={id:b.id,date:day,amount:68.1,rev:b._rev,qrr:b.qrr,key:key('Bank-001'),currency:'CHF'};
  const bank=e=>rpc('ah_camt_reconcile',{p_entries:[e]});
  await assert.rejects(bank(entry),/AH_BANK_CONFLICT/);
  await bank({...entry,reviewed:true});
  assert.deepEqual((await get(1)).zahlungen.map(p=>p.betrag),[40,68.1]);
  await assert.rejects(bank({...entry,reviewed:true}),/AH_BANK_CONFLICT/);
  await assert.rejects(settle(await get(1),'extra',10810,{method:'Überweisung',account,proof:'Bank-001'}),/AH_FIN_DUPLICATE/);
  const over=await settle(await get(1),'extra',10810,{method:'Überweisung',account,proof:'Bank-002'});
  assert.equal(over.bezahlt,216.2);
  const b2=await pay(await get(2),40);
  await assert.rejects(bank({...entry,id:2,qrr:b2.qrr,rev:b2._rev,reviewed:true,key:key('Bank-002')}),/AH_BANK_DUPLICATE/);
  await assert.rejects(bank({...entry,id:2,qrr:b2.qrr,rev:b2._rev,reviewed:true}),/AH_BANK_DUPLICATE/);
  const b3=await pay(b2,60);
  await assert.rejects(pay(b2,108.1,true),/AH_BILL_CONFLICT/);
  assert.equal(Math.round((b3.total-b3.bezahlt)*100),4810);
  const last=await pay(await pay(await pay(await get(3),40),108.05),108.1,true);
  assert.deepEqual(last.zahlungen.map(z=>z.betrag),[40,68.05,0.05]);
  const issue=art=>send('issue',[{...bill(4),bezahlt:108.1,bezahltAm:day,status:'bezahlt',zahlungsart:art,
    zahlungen:[{betrag:108.1,datum:day,art}]}]);
  await assert.rejects(issue('Bei Ausstellung bezahlt'),/AH_FIN_INPUT/);
  await issue('Karte');
  const payment=(await get(4)).zahlungen[0];
  assert.equal(payment.art,'Karte');
  assert.equal(payment.actor,users.admin);
  assert.ok(Date.parse(payment.erfasstAm));
});

test('FIN-01 · Betriebsart, Leitung und Rollen bleiben getrennt',async t=>{
  const {db,rpc,send,get,settle}=await setup(t);
  await send('issue',[bill(1)]);
  const source=await get(1);
  const live=(await db.query('select ah_core.operation_provision($1,$2) as g',[garages.own,users.admin])).rows[0].g;
  await rpc('ah_operation_start',{p_actor:users.admin,p_base:garages.own,p_live:live,p_settings:{}});
  const run=(p_rpc,p_args)=>rpc('ah_operation_rpc',{p_garage:live,p_actor:users.admin,p_rpc,p_args});
  const otherAdmin=randomUUID();
  await db.query("insert into public.profile(id,garage_id,rolle,aktiv) values ($1,$2,'admin',true)",[otherAdmin,garages.own]);
  const rows=[{id:1,rev:source._rev,kind:'credit',proof:'GS-002',reason:'Preisabzug',cents:1000,day}];
  await assert.rejects(send('settle',rows,{actor:otherAdmin,garage:garages.own},randomUUID(),otherAdmin),/AH_FIN_ROLE/);
  await assert.rejects(send('settle',rows,{actor:users.pascal,garage:garages.own},randomUUID(),users.pascal),/AH_ADMIN_REQUIRED/);
  await assert.rejects(run('ah_invoice_commit',{p_request_id:randomUUID(),p_payload:{
    action:'settle',rows,actor:users.admin,garage:garages.own}}),/AH_FIN_ROLE/);
  assert.deepEqual(await get(1),source);
  const applied=await settle(source,'credit',1000);
  assert.equal(applied.finEvents[0].actor,users.admin);
  assert.equal(applied.finEvents[0].name,'Test Leitung');
  assert.equal((await run('ah_invoice_state',{p_revision:-1})).last,0);
});

test('FIN-01 · Nettopreis, MWST und Rundung gelten auf dem unveränderten Beleg',async t=>{
  const {send,get}=await setup(t);
  for(const [id,preis,rabatt,subtotal,mwstBetrag,total] of [
    [1,175,10,157.5,12.75,170.25],[2,25,0,25,2.05,27.05],[3,99.99,0,99.99,8.1,108.1]
  ]){
    const row={...bill(id),subtotal,mwstBetrag,total,positionen:[{...bill(id).positionen[0],preis,rabatt,zwischensumme:subtotal}]};
    await assert.rejects(send('issue',[{...row,total:total+0.05}]),/AH_BAD_BILL/);
    await send('issue',[row]);
    const result=await get(id);
    assert.equal(result.total,total);
    assert.equal(result.mwstBetrag,mwstBetrag);
    assert.equal(result.subtotal,subtotal);
    assert.equal(result.qrr,row.qrr);
  }
});

test('FIN-01 · Zahlung vom 31. Dezember am 2. Januar in Zürich erfasst',async()=>{
  const {runInNewContext}=await import('node:vm');
  const output={},fields={'fin-movements':output,'fin-day':{open:true},'fin-date':{value:day}};
  const body=await readFile(new URL('../lib/finanzen.js',import.meta.url),'utf8');
  const r={...bill(1),_rev:3,zahlungen:[{datum:day,betrag:40,art:'Twint',erfasstAm:'2026-01-01T23:30:00Z'}]};
  const app={db:{rechnungen:[r]},el:id=>fields[id],ahBills:{pending:()=>false},
    chf:n=>n.toFixed(2),esc:String,formatDateDE:String,rechnungNr:()=> 'R-250001'};
  runInNewContext(body,app);
  app.ahFin.daily();
  assert.match(output.innerHTML.replace(/\s+/g,' '),/2025-12-30 · Zahlungstag 2025-12-31 · erfasst 0?2\.0?1\.2026,? 0?0:30/);
  assert.match(output.innerHTML,/Netto erfasst CHF 40\.00/);
  assert.match(output.innerHTML,/Twint CHF 40\.00/);
  assert.equal(output.innerHTML.match(/<li>/g).length,1);
  fields['fin-date'].value='2026-01-02';
  app.ahFin.daily();
  assert.match(output.innerHTML,/Netto erfasst CHF 0\.00/);
  assert.doesNotMatch(output.innerHTML,/Twint/);
});

test('FIN-01 · Storno mit Kundenguthaben hält Geld und Auftrag getrennt',async t=>{
  const {get,rpc,send,pay,settle}=await setup(t,false,true);
  for(const id of [1,2,3])await send('issue',[bill(id)]);
  await send('issue',[{...bill(4),kundeId:2}]);
  const stranger=await get(4);
  const a=await pay(await get(1),40),b=await get(2);
  await assert.rejects(settle(a,'hold',2000),/AH_FIN_STATE/);
  const key=randomUUID();
  const held=await settle(a,'hold',4000,{},key);
  assert.deepEqual(await settle(a,'hold',4000,{},key),held);
  assert.equal(held.status,'storniert');
  assert.equal(held.held,true);
  assert.equal(held.bezahlt,40);
  assert.deepEqual(held.zahlungen,a.zahlungen);
  assert.equal((await rpc('ah_workshop_snapshot')).data.auftraege[0].status,'erledigt');
  await assert.rejects(settle(held,'reverse',4000),/AH_FIN_STATE/);
  await assert.rejects(settle(held,'extra',5000,{method:'Karte'}),/AH_FIN_STATE/);
  await assert.rejects(settle(held,'transfer',3000,{target:4,targetRev:stranger._rev}),/AH_FIN_CUSTOMER/);
  assert.deepEqual(await get(4),stranger);
  const rest=await settle(held,'transfer',3000,{target:2,targetRev:b._rev});
  assert.equal(rest.bezahlt,10);
  assert.equal(rest.status,'storniert');
  assert.equal((await get(2)).bezahlt,30);
  const paidOut=await settle(rest,'refund',1000);
  assert.equal(paidOut.bezahlt,0);
  assert.equal(paidOut.status,'storniert');
  await assert.rejects(settle(paidOut,'refund',1000),/AH_FIN_AMOUNT/);
  const full=await settle(await pay(await get(3),108.1,true),'hold',10810);
  assert.equal(full.bezahlt,108.1);
  assert.equal(full.status,'storniert');
  assert.equal(full.zahlungen.length,1);
});

test('FIN-01 · Nach belegter Rückzahlung zählt nur ein neuer Bankeingang auf der offenen Revision',async t=>{
  const {db,get,send,rpc,settle}=await setup(t,true);
  await send('issue',[bill(1)]);
  const entry=(r,key,reviewed=false)=>({id:r.id,rev:r._rev,date:day,amount:108.10,qrr:r.qrr,key:key.repeat(64),currency:'CHF',reviewed});
  const bank=(...p_entries)=>rpc('ah_camt_reconcile',{p_entries});
  await bank(entry(await get(1),'a'));
  const before=await get(1);
  const first=(await rpc('ah_garage_archive')).bankMatches[0];
  await db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
  assert.deepEqual(await get(1),before);
  const b=await settle(before,'refund',10810);
  assert.equal(b.status,'ausstehend');
  await assert.rejects(bank(entry(b,'a',true)),/AH_BANK_DUPLICATE/);
  await assert.rejects(bank(entry(b,'b')),/AH_BANK_CONFLICT/);
  await assert.rejects(bank(entry(b,'b',true),entry(b,'c',true)),/AH_BANK_DUPLICATE/);
  assert.deepEqual(await get(1),b);
  await bank(entry(b,'b',true));
  const after=await get(1);
  assert.deepEqual(after.zahlungen.map(p=>p.betrag),[108.1,-108.1,108.1]);
  assert.equal(after.status,'bezahlt');
  const matches=(await rpc('ah_garage_archive')).bankMatches;
  assert.equal(matches.length,2);
  assert.deepEqual(matches.find(m=>m.fingerprint===first.fingerprint),{...first,bill_revision:null});
  assert.equal(matches.find(m=>m.fingerprint==='b'.repeat(64)).bill_revision,b._rev);
  await assert.rejects(bank(entry(b,'c',true)),/AH_BANK_CONFLICT/);
});
