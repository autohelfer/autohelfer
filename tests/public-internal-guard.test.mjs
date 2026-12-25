import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';
const migration='20261225221832_crm_public_internal_guard.sql';
async function setup(options={}){
 const w=await workshopDatabase(options),seed=seedWorkshop();seed.kunden.push({...seed.kunden[0],id:2,vorname:'Neue',nachname:'Halterin'});seed._c.k=2;
 for(const a of seed.auftraege)a.status='storniert';Object.assign(seed.auftraege[0],{status:'geplant',beschreibung:'Synthetischer Service',positionen:[{beschreibung:'Service',preis:100,menge:1,rabatt:0}]});
 await w.rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()});
 let day=(await w.db.query("select ((clock_timestamp() at time zone 'Europe/Zurich')::date+3)::text as d")).rows[0].d;
 while([0,6].includes(new Date(day+'T12:00Z').getUTCDay()))day=new Date(Date.parse(day+'T12:00Z')+86400000).toISOString().slice(0,10);
 const snap=()=>w.rpc('ah_workshop_snapshot');
 const patch=async(kind,id,fields)=>{const before=(await snap()).data[kind].find(x=>x.id===id);return w.rpc('ah_workshop_patch',{p_request_id:randomUUID(),p_operations:[{kind,id,before,after:{...before,...fields}}]});};
 const customer=(fn,key,choice=null)=>w.db.transaction(async tx=>{await tx.exec('set local role anon');return (await tx.query(`select public.${fn}($1,$2) as value`,[key,choice])).rows[0].value;});
 async function approval(){const a=(await snap()).data.auftraege[0],key=randomBytes(32).toString('hex');await w.rpc('ah_approval_manage',{p_action:'create',p_job:1,p_data:{token:key,company:'Testgarage',vat:8.1,basis:Object.fromEntries(['kundeId','fahrzeugId','beschreibung','positionen','material','diverses'].map(k=>[k,a[k]])),preview:{company:'Testgarage',lines:[{label:'Service',qty:1,price:100,discount:0,amount:100}],net:100,vat:8.1,tax:8.1,total:108.1}}});return key;}
 async function booking(){const s=await snap(),key=randomBytes(32).toString('hex');await w.rpc('ah_book_manage',{p_action:'create',p_job:1,p_data:{token:key,company:'Testgarage',revision:s.revision,mechanic:'Pascal Runser',hours:1,slots:[{at:day+' 08:00',capacity:8.5}]}});return key;}
 return {...w,snap,patch,customer,approval,booking,slot:day+' 08:00'};
}
async function blocked(w,approval,booking){
 for(const choice of ['read','approved','declined'])assert.equal(await w.customer('ah_approval_customer',approval,choice),null);
 assert.equal(await w.customer('ah_book_customer',booking),null);assert.equal(await w.customer('ah_book_customer',booking,w.slot),null);
 assert.equal((await w.rpc('ah_book_manage',{p_action:'read',p_job:1})).valid,false);
 assert.equal((await w.snap()).data.auftraege[0].kundenBuchungAm,undefined);
 assert.equal((await w.db.query('select decision from ah_approvals.requests where garage=$1',[garages.own])).rows[0].decision,null);
}
for(const flag of ['typ','auftragstyp']){
 test(`Interner Auftrag über ${flag}: weder Reparaturfreigabe noch Terminlink erstellen`,async t=>{
  const w=await setup();t.after(w.close);await w.patch('auftraege',1,{[flag]:'intern'});
  await assert.rejects(w.approval(),/AH_APPROVAL_CHANGED/);await assert.rejects(w.booking(),/AH_BOOK_JOB|AH_TIRE_PLAN_INVALID/);
 });
 test(`Vorhandene Links nach ${flag}-Änderung intern: öffentlich weder lesen noch entscheiden oder buchen`,async t=>{
  const w=await setup();t.after(w.close);const approval=await w.approval(),booking=await w.booking();await w.patch('auftraege',1,{[flag]:'intern'});await blocked(w,approval,booking);
  await w.patch('auftraege',1,{[flag]:'kunde'});await blocked(w,approval,booking);
 });
}
test('Halterwechsel und A→B→A sperren ausstehende Links dauerhaft, private Vorgänge bleiben erhalten',async t=>{
 const w=await setup();t.after(w.close);const approval=await w.approval(),booking=await w.booking();
 await w.patch('fahrzeuge',1,{kundeId:2});await blocked(w,approval,booking);await w.patch('fahrzeuge',1,{kundeId:1});await blocked(w,approval,booking);
 assert.equal((await w.rpc('ah_approval_manage',{p_action:'read',p_job:1})).length,1);assert.equal((await w.rpc('ah_garage_archive')).bookings.length,1);
 const fresh=await w.booking();assert.ok((await w.customer('ah_book_customer',fresh)).slots.includes(w.slot));
});
for(const changes of [{schnellinfo:'Ungeklärter Gast'},{kundeId:2}]){
 test(`Unklare Auftragszuordnung ${Object.keys(changes)[0]} hält neue Links zurück`,async t=>{
  const w=await setup();t.after(w.close);await w.patch('auftraege',1,changes);await assert.rejects(w.approval(),/AH_APPROVAL_CHANGED/);await assert.rejects(w.booking(),/AH_BOOK_JOB|AH_TIRE_PLAN_INVALID/);
 });
}
test('Doppelte Fahrzeug-ID, VIN und ungeklärter Halterverlauf sperren die öffentliche Verwendung',async t=>{
 for(const kind of ['id','vin','history'])await t.test(kind,async t=>{
  const w=await setup();t.after(w.close);const approval=await w.approval(),booking=await w.booking();
  if(kind==='history')await w.patch('fahrzeuge',1,{besitzHistory:[{kundeId:2,von:'2026-01-01',bis:null}]});
  else if(kind==='vin'){await w.patch('fahrzeuge',1,{vin:'SYNTHETICVIN000001'});await w.patch('fahrzeuge',2,{vin:'SYNTHETICVIN000001'});}
  else {const doc=(await w.db.query('select document from public.ah_workshops where garage_id=$1',[garages.own])).rows[0].document;doc.fahrzeuge.push({...doc.fahrzeuge[0]});await w.db.query('update public.ah_workshops set document=$1::jsonb where garage_id=$2',[JSON.stringify(doc),garages.own]);}
  await blocked(w,approval,booking);
 });
});
test('Upgrade erhält normale 14er-Links und private Historie; neue Helfer bleiben gesperrt',async t=>{
 const w=await setup({stopBefore:migration});t.after(w.close);const approval=await w.approval(),booking=await w.booking();
 const before=(await w.db.query('select basis from ah_approvals.bookings where garage=$1',[garages.own])).rows[0].basis;assert.equal(before.length,14);
 const document=(await w.snap()).data;await w.db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
 assert.deepEqual((await w.snap()).data,document);assert.deepEqual((await w.db.query('select basis from ah_approvals.bookings where garage=$1',[garages.own])).rows[0].basis,before);
 assert.equal((await w.customer('ah_approval_customer',approval,'read')).offer.total,108.1);assert.ok((await w.customer('ah_book_customer',booking)).slots.includes(w.slot));
 assert.equal((await w.customer('ah_book_customer',booking,w.slot)).chosen,w.slot);
 for(const query of ["select ah_approvals.allowed('{}')","select ah_approvals.current_owner('garage','{}')","select ah_approvals.invalidate_public_links('garage')"])
  await assert.rejects(w.authenticated(users.admin,tx=>tx.query(query)),/permission denied/);
 const archive=await w.rpc('ah_garage_archive');assert.equal(archive.approvals.length,1);assert.equal(archive.bookings.length,1);
});
test('Upgrade hält bereits inkonsistente Altlinks zurück, ohne deren Dokumente zu überschreiben',async t=>{
 const w=await setup({stopBefore:migration});t.after(w.close);const approval=await w.approval(),booking=await w.booking();await w.patch('auftraege',1,{typ:'intern'});
 const document=(await w.snap()).data;await w.db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));assert.deepEqual((await w.snap()).data,document);await blocked(w,approval,booking);
});
