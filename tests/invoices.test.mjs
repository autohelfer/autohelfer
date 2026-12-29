import { test } from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import { workshopDatabase,seedWorkshop,users,garages } from './support/workshop-db.mjs';

function dummy(id=1, order=id) {
  const s = '26'+String(id).padStart(4,'0');
  let carry=0;
  for(const n of s)carry=[0,9,4,6,8,2,7,1,3,5][(carry+Number(n))%10];
  return {id,auftragId:order,kundeId:1,datum:'2026-12-14',status:'ausstehend',subtotal:157.5,total:170.25,mwst:8.1,mwstBetrag:12.75,
    qrr:s.padStart(26,'0')+((10-carry)%10),snapshot:{firma:{name:'Test',qr_iban:'CH4431999123000889012',strasse:'Weg',plz:'4000',ort:'Basel'}},
    positionen:[{typ:'arbeit',beschreibung:'Diagnose',preis:175,menge:1,rabatt:10,zwischensumme:157.5}]};
}
test('Abrechnung mit zwei Garagen und konkurrierenden Geräten',async t=>{
  const {db,rpc,close,authenticated} = await workshopDatabase();
  t.after(close);
  const seed=seedWorkshop();
  seed.auftraege.forEach(a=>a.status='freigegeben');
  for(const id of [users.admin,users.other])await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()},id);
  const get=(user=users.admin,rev=-1)=>rpc('ah_invoice_state',{p_revision:rev},user);
  const send=(action,rows,user=users.admin,uuid=randomUUID())=>rpc('ah_invoice_commit',{p_request_id:uuid,p_payload:{action,rows}},user);
  const first=dummy();
  first.positionen[0].einheit='h';
  await t.test('QR, Beträge, Auftrag und Berechtigung werden vor der Nummer geprüft',async()=>{
    await assert.rejects(send('issue',[{...first,snapshot:{firma:{name:'Test'}}}]),/AH_BILL_QR/);
    await assert.rejects(send('issue',[{...first,total:10}]),/AH_BAD_BILL/);
    await assert.rejects(send('issue',[{...first,auftragId:9}]),/AH_BILL_ORDER/);
    await assert.rejects(get(users.pascal),/AH_ADMIN_REQUIRED/);
    await assert.rejects(send('issue',[first],users.pascal),/AH_ADMIN_REQUIRED/);
    await assert.rejects(authenticated(users.admin,tx=>tx.query('select * from ah_billing.bills')),/permission denied/);
    assert.equal((await get()).last,0);
  });
  let row;
  await t.test('Wiederholung, Nummernkollision und doppelter Auftrag',async()=>{
    const key=randomUUID();
    const result=await send('issue',[first],users.admin,key);
    row=result.rows[0];
    assert.equal(row._rev,1);
    assert.equal(row.positionen[0].einheit,'h','Die geprüfte Zeiteinheit bleibt im serverseitigen Beleg erhalten');
    assert.equal((await get()).rows[0].positionen[0].einheit,'h');
    assert.equal((await send('issue',[first],users.admin,key)).rows.length,1);
    await assert.rejects(send('issue',[dummy(1,2)]),/AH_BILL_CONFLICT/);
    await assert.rejects(send('issue',[dummy(2,1)]),/AH_BILL_DUPLICATE/);
    const shared=await rpc('ah_workshop_snapshot',{},users.pascal);
    assert.equal(shared.data.auftraege[0].status,'fakturiert');
    assert.equal(shared.data.rechnungen,undefined);
    assert.equal((await get(users.other)).rows.length,0);
    assert.equal((await send('issue',[first],users.other)).last,1);
  });
  await t.test('Zahlung abgleichen, veraltete Änderung und Manipulation abweisen, Storno archivieren',async()=>{
    await assert.rejects(send('change',[{...row,total:1}]),/AH_BILL_CONFLICT/);
    await send('change',[{...row,bezahlt:40,bezahltAm:row.datum,zahlungsart:'Twint'}]);
    await assert.rejects(send('change',[{...row,bezahlt:30}]),/AH_BILL_CONFLICT/);
    assert.equal((await get(users.other)).rows[0].bezahlt,undefined);
    const current=(await get(users.admin,1)).rows[0];
    assert.equal(current.bezahlt,40);
    await assert.rejects(send('change',[{...current,status:'storniert'}]),/AH_FIN_CANCEL/);
    assert.equal((await rpc('ah_workshop_snapshot')).data.auftraege[0].status,'fakturiert');
    const lead=randomUUID(),id=randomUUID();
    await db.query("insert into public.profile(id,garage_id,rolle,aktiv) values ($1,$2,'admin',true)",[lead,garages.own]);
    await db.query('insert into ah_billing.finance_access(garage,actor,may_approve) values($1,$2,true)',[garages.own,lead]);
    await rpc('ah_finance_review',{p_actor:users.admin,p_garage:garages.own,p_action:'submit',p_input:{id,entry:{
      id:1,rev:current._rev,kind:'refund',cents:4000,day:row.datum,proof:'Beleg R1',reason:'Auftrag zurückgenommen'}}});
    assert.equal((await get()).rows[0].bezahlt,40);
    await rpc('ah_finance_review',{p_actor:lead,p_garage:garages.own,p_action:'approve',p_input:{id}},lead);
    const restored=await get();
    await send('change',[{...restored.rows[0],status:'storniert'}]);
    assert.equal((await get()).last,1);
    assert.equal((await rpc('ah_workshop_snapshot')).data.auftraege[0].status,'erledigt');
    assert.equal((await get(users.admin,4)).rows,null);
  });
  await t.test('Altrechnung behält Nummer, Konflikte überschreiben keine Daten',async()=>{
    const old={...dummy(36,3),snapshot:undefined};
    await send('import',[old]);
    assert.equal((await get()).last,36);
    await assert.rejects(send('import',[{...old,total:300}]),/AH_BILL_CONFLICT/);
    assert.equal((await get()).rows[1].total,170.25);
  });
});
test('Unbekannte Rechnungsnummern anderer Geräte werden nicht erneut vergeben',async t=>{
  const {rpc,close}=await workshopDatabase();t.after(close);
  const seed=seedWorkshop();
  seed.auftraege[0].status='fakturiert';seed.auftraege[1].status='erledigt';
  await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()});
  const save=(action,r)=>rpc('ah_invoice_commit',{p_request_id:randomUUID(),p_payload:{action,rows:[r]}});
  assert.equal((await rpc('ah_invoice_state')).last,9999);
  await assert.rejects(save('issue',dummy(1,2)),/AH_BILL_CONFLICT/);
  await assert.rejects(save('issue',{...dummy(10000,2),qrr:'0'.repeat(27)}),/AH_BILL_QR/);
  const result=await save('issue',dummy(10000,2));
  assert.equal(result.last,10000);
  const imported=await save('import',dummy(1,1));
  assert.equal(imported.rows.length,2);
  assert.equal(imported.last,10000);
});

test('Bankabgleich prüft ganze Auswahl, Versionen, Status und Buchungskennung pro Garage',async t=>{
  const {rpc,close,authenticated}=await workshopDatabase();
  t.after(close);
  const seed=seedWorkshop();
  seed.auftraege.forEach(a=>a.status='freigegeben');
  const date='2025-01-02';
  for(const user of [users.admin,users.other]){
    await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()},user);
    for(const id of [1,2,3]){
      const r={...dummy(id),datum:date,bezahlt:id===3?25:0};
      await rpc('ah_invoice_commit',{p_payload:{action:'import',rows:[r]},p_request_id:randomUUID()},user);
    }
  }
  const entry=id=>({date,id,rev:id,qrr:dummy(id).qrr,key:String(id).repeat(64),amount:170.25,currency:'CHF'});
  const call=(p_entries,user)=>rpc('ah_camt_reconcile',{p_entries},user);
  await assert.rejects(authenticated(users.admin,tx=>tx.query('select * from ah_billing.bank_matches')),/permission denied/);
  await assert.rejects(call([entry(1)],users.pascal),/AH_ADMIN_REQUIRED/);
  await assert.rejects(call([entry(3)]),/AH_BANK_CONFLICT/);
  await assert.rejects(call([]),/AH_BANK_INVALID/);
  for(const wrong of [{amount:50},{amount:170.249},{rev:1},{date:'2024-12-31'},{date:'2999-01-01'},{currency:'EUR'},{qrr:entry(1).qrr},{qrr:null}]){
    await assert.rejects(call([entry(1),{...entry(2),...wrong}]),/AH_BANK_CONFLICT/);
  }
  assert.equal((await rpc('ah_garage_archive')).bankMatches.length,0);
  assert.equal((await call([entry(1)])).rows[0].status,'bezahlt');
  await assert.rejects(call([entry(1)]),/AH_BANK_CONFLICT/);
  await assert.rejects(call([{...entry(2),key:entry(1).key}]),/AH_BANK_DUPLICATE/);
  assert.equal((await rpc('ah_garage_archive',{},users.other)).bankMatches.length,0);
  assert.equal((await call([entry(1)],users.other)).rows[0].bezahltAm,date);
  const result=await call([entry(2)]);
  assert.deepEqual(result.rows.map(r=>r.bezahlt),[170.25,170.25,25]);
  assert.equal((await rpc('ah_garage_archive')).bankMatches.length,2);
});
