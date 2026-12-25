import {test,before,beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';
let w,today;
const second='55555555-5555-4555-8555-555555555555';
const day=n=>new Date(Date.parse(today+'T12:00Z')+n*86400000).toISOString().slice(0,10);
const read=(vehicle=1,user=users.admin)=>w.rpc('ah_vehicle_history',{p_action:'read',p_vehicle:vehicle},user);
async function call(action,data={},extra={},user=users.admin){
  return w.rpc('ah_vehicle_history',{p_action:action,p_vehicle:1,p_rev:(await read()).rev,p_request:randomUUID(),p_data:data,...extra},user);
}
async function patch(kind,id,fields){
  const before=(await w.rpc('ah_workshop_snapshot')).data[kind].find(x=>x.id===id);
  return w.rpc('ah_workshop_patch',{p_operations:[{kind,id,before,after:{...before,...fields}}],p_request_id:randomUUID()});
}
const warranty={type:'quality1',from:null,until:null,reference:'Q-TEST',note:'PRIVATE-GARANTIE'};
const acquire=()=>call('acquire',{date:day(-20),purchaseCHF:12345.67,reviewed:true});
async function sold(){const a=await acquire();return call('sell',{date:day(-10),buyer:1,saleCHF:16000,warranty,reviewed:true},{p_id:a.period});}
const promiseData=(extra={})=>({buyer:1,period:null,kind:'service',text:'PRIVATE-UMFANG: Ein Service gemäss geprüfter Zusage',publicText:'Ein Gratisservice offen',qty:1,validFrom:null,validUntil:day(300),released:true,reviewed:true,...extra});
const promise=extra=>call('promise',promiseData(extra));
async function redeem(p,extra={}){const a=(await w.rpc('ah_workshop_snapshot')).data.auftraege[0];return call('redeem',{job:1,qty:1,jobVersion:a.updatedAt??null,reviewed:true,scopeConfirmed:true,...extra},{p_id:p});}
async function bill(extra={}){
  const qrr=(await w.db.query('select ah_billing.reference($1::date,1) as value',[today])).rows[0].value;
  return {id:1,auftragId:1,kundeId:1,datum:today,status:'ausstehend',subtotal:100,total:108.1,mwst:8.1,mwstBetrag:8.1,qrr,
    snapshot:{firma:{name:'Testgarage',qr_iban:'CH4431999123000889012',strasse:'Testweg',plz:'4000',ort:'Basel'}},
    positionen:[{typ:'arbeit',beschreibung:'Service',preis:200,menge:1,rabatt:100,zwischensumme:0},{typ:'arbeit',beschreibung:'Zusatzdiagnose',preis:100,menge:1,rabatt:0,zwischensumme:100}],...extra};
}
async function issue(row,extra={},key=randomUUID()){
  const a=(await w.rpc('ah_workshop_snapshot')).data.auftraege.find(a=>a.id===row.auftragId);
  return w.rpc('ah_invoice_commit',{p_request_id:key,p_payload:{action:'issue',rows:[row],orderVersion:a.updatedAt??null,...extra}});
}
before(async()=>{
  w=await workshopDatabase();today=(await w.db.query("select (clock_timestamp() at time zone 'Europe/Zurich')::date::text as d")).rows[0].d;
  await w.db.query("insert into public.profile(id,garage_id,rolle,vorname,nachname) values($1,$2,'admin','Zweite','Leitung')",[second,garages.own]);
  await w.rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()});
  await w.rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()},users.other);
  await w.db.query("select set_config('request.jwt.claim.sub',$1,false)",[users.admin]);
});
beforeEach(async()=>{
  await w.db.exec('truncate ah_vehicles.requests,ah_vehicles.events,ah_vehicles.redemptions,ah_vehicles.documents,ah_vehicles.promises,ah_vehicles.notes,ah_vehicles.periods,ah_vehicles.numbers,ah_vehicles.heads cascade;delete from ah_billing.costs;delete from ah_billing.bills;delete from ah_billing.receipts;delete from public.ah_workshop_sessions;delete from public.ah_sales;');
  const seed=seedWorkshop();seed.kunden.push({...seed.kunden[0],id:2,vorname:'Anderer',nachname:'Muster'});seed._c.k=2;
  for(const a of seed.auftraege)Object.assign(a,{status:'storniert',datum:day(-1)});
  Object.assign(seed.auftraege[0],{status:'freigegeben',beschreibung:'Service',positionen:[{typ:'arbeit',beschreibung:'Service',menge:1,preis:200}]});
  // Ausschliesslich lokale Fixture erneuern; geprüfte Client-Aufrufe laufen mit aktivem Guard.
  await w.db.exec('alter table public.ah_workshops disable trigger ah_vehicle_document_guard');
  await w.db.query('update public.ah_workshops set document=$1::jsonb,revision=revision+1 where garage_id=$2',[JSON.stringify(seed),garages.own]);
  await w.db.query('update public.ah_workshops set document=$1::jsonb,revision=revision+1 where garage_id=$2',[JSON.stringify(seed),garages.other]);
  await w.db.exec('alter table public.ah_workshops enable trigger ah_vehicle_document_guard');
  await w.db.query('update ah_billing.books set revision=0,last_id=0 where garage=$1',[garages.own]);
});
after(async()=>w.close());
test('Fehlende Altwerte sind unbekannt; read bleibt lesend und Hinweis enthält keine Privatwerte',async()=>{
  const a=await read();assert.equal(a.summary.soldByUs,'unknown');assert.equal(a.summary.purchaseCHF,null);assert.equal(a.summary.internalCHF,null);
  assert.equal(a.mode,'standard');const again=await read();delete a.serverNow;delete again.serverNow;assert.deepEqual(again,a);
  await call('note',{text:'PRIVATE-NOTIZ'});await promise();
  const hint=await w.rpc('ah_vehicle_history',{p_action:'hint',p_vehicle:1,p_data:{job:1}},users.pascal);
  assert.equal(hint.hints[0].text,'Ein Gratisservice offen');assert.doesNotMatch(JSON.stringify(hint),/PRIVATE|periods|documents|purchaseCHF|notes/);
  await assert.rejects(read(1,users.pascal),/AH_ADMIN_REQUIRED/);
  await assert.rejects(w.rpc('ah_vehicle_history',{p_action:'hint',p_vehicle:1,p_data:{job:1}},users.ruben),/AH_OWN_ORDER_REQUIRED/);
});
test('Ankauf, Quality1-Verkauf und erneuter Ankauf behalten zwei getrennte Perioden',async()=>{
  const a=await sold();assert.equal(a.state.periods.length,1);assert.equal(a.state.summary.soldByUs,'yes');assert.equal(a.state.periods[0].warranty.type,'quality1');
  assert.equal((await w.rpc('ah_workshop_snapshot')).data.fahrzeuge[0].kundeId,1);
  const p=await promise({period:a.period});assert.equal(p.state.promises[0].eligible,true);
  await patch('fahrzeuge',1,{kennzeichen:'BL 987654'});assert.equal((await read()).promises[0].eligible,true);
  const again=await call('acquire',{date:today,purchaseCHF:null,reviewed:true});assert.equal(again.state.periods.length,2);
  assert.equal(again.state.periods[0].saleCHF,16000);assert.equal(again.state.periods[1].purchaseCHF,null);assert.equal(again.state.promises[0].eligible,false);
});
test('CAS, verlorene Antwort und Requestbindung verhindern doppelte Perioden',async()=>{
  const rev=(await read()).rev,request=randomUUID(),args={p_rev:rev,p_request:request};
  const data={date:day(-20),purchaseCHF:null,reviewed:true},a=await call('acquire',data,args);
  assert.equal((await call('acquire',data,args)).replayed,true);assert.equal((await read()).periods.length,1);
  await assert.rejects(call('acquire',{...data,purchaseCHF:10},args),/AH_VEHICLE_REQUEST_REUSED/);
  await assert.rejects(call('note',{text:'Nicht über alten Stand speichern'},{p_rev:rev}),/AH_VEHICLE_CONFLICT/);
  await assert.rejects(call('acquire',data,args,second),/AH_VEHICLE_REQUEST_REUSED/);
});
test('Jeder Halterwechsel einschliesslich A-B-A entwertet die ursprüngliche Zusage',async()=>{
  await promise();const first=await read();await patch('fahrzeuge',1,{kundeId:2});await patch('fahrzeuge',1,{kundeId:1});
  const now=await read();assert.equal(now.ownerRev,first.ownerRev+2);assert.equal(now.promises[0].eligible,false);
  await assert.rejects(redeem(now.promises[0].id),/AH_VEHICLE_INELIGIBLE/);
  await assert.rejects(call('promise',promiseData(),{p_id:now.promises[0].id}),/AH_VEHICLE_OWNER_CHANGED/);
});
test('Unveröffentlichte aktuelle Zusage bleibt für Admin sichtbar, für Werkstatt verborgen',async()=>{
  await promise({released:false});const a=await read();assert.equal(a.promises[0].eligible,true);assert.equal(a.summary.openServices,1);
  const admin=await w.rpc('ah_vehicle_history',{p_action:'hint',p_vehicle:1});assert.equal(admin.openServices,1);
  const mech=await w.rpc('ah_vehicle_history',{p_action:'hint',p_vehicle:1,p_data:{job:1}},users.pascal);assert.deepEqual(mech.hints,[]);assert.equal(mech.openServices,0);
});
test('Kulanz wird Admin vor Verrechnung mitgezählt; Werkstatt sieht nur freigegebene öffentliche Hinweise',async()=>{
  const p=await promise({kind:'goodwill',qty:2,released:false,text:'PRIVATE-KULANZ: Zwei Prüfungen',publicText:'Zwei zugesagte Prüfungen'});
  const admin=await w.rpc('ah_vehicle_history',{p_action:'hint',p_vehicle:1,p_data:{job:1}});
  assert.equal(admin.openBenefits,2);assert.equal(admin.summary.openBenefits,2);assert.equal(admin.openServices,0);
  const hidden=await w.rpc('ah_vehicle_history',{p_action:'hint',p_vehicle:1,p_data:{job:1}},users.pascal);
  assert.equal(hidden.openBenefits,0);assert.deepEqual(hidden.hints,[]);assert.doesNotMatch(JSON.stringify(hidden),/PRIVATE|Zwei zugesagte/);
  await call('promise',promiseData({kind:'goodwill',qty:2,released:true,text:'PRIVATE-KULANZ: Zwei Prüfungen',publicText:'Zwei zugesagte Prüfungen'}),{p_id:p.promise});
  const shown=await w.rpc('ah_vehicle_history',{p_action:'hint',p_vehicle:1,p_data:{job:1}},users.pascal);
  assert.equal(shown.openBenefits,2);assert.equal(shown.openServices,0);assert.equal(shown.hints[0].text,'Zwei zugesagte Prüfungen');assert.doesNotMatch(JSON.stringify(shown),/PRIVATE/);
});
test('Vollständig gratis: genau eine Einlösung, privater Nullbeleg, keine Kundenforderung',async()=>{
  const p=(await promise()).promise,a=await redeem(p);assert.equal(a.state.promises[0].remaining,0);assert.equal(a.state.documents[0].kind,'free');
  assert.equal(a.state.documents[0].total,0);assert.match(a.state.documents[0].number,/^GL-/);
  assert.equal((await w.rpc('ah_invoice_state')).rows.length,0);assert.equal((await w.rpc('ah_workshop_snapshot')).data.auftraege[0].gratisErledigt,true);
  await assert.rejects(redeem(p),/AH_VEHICLE_INELIGIBLE/);
  const back=await call('reverse',{reason:'Lokale Korrektur'},{p_id:a.redemption});assert.equal(back.state.promises[0].remaining,1);
  assert.equal(back.state.documents[0].status,'void');assert.equal((await w.rpc('ah_workshop_snapshot')).data.auftraege[0].gratisErledigt,undefined);
});
test('Nur freigegebene ausgeführte Arbeit und bekannter Preis dürfen im Nachweis stehen',async()=>{
  const p=(await promise()).promise;await assert.rejects(redeem(p,{scopeConfirmed:false}),/AH_VEHICLE_INELIGIBLE/);
  await assert.rejects(redeem(p,{lines:[{typ:'arbeit',beschreibung:'Service',menge:1,preis:null,rabatt:100,priceKnown:false}]}),/AH_VEHICLE_PRICE_UNKNOWN/);
  await patch('auftraege',1,{status:'offen'});await assert.rejects(redeem(p),/AH_VEHICLE_INELIGIBLE/);
});
test('Interne Kosten verwenden vorhandene costs genau einmal; unbekannte Werte bleiben Entwurf',async()=>{
  const p=(await acquire()).period;await patch('auftraege',2,{auftragstyp:'intern',typ:'intern',kundeId:null,fahrzeugId:null,internFahrzeugId:1,status:'erledigt'});
  let a=(await w.rpc('ah_workshop_snapshot')).data.auftraege.find(a=>a.id===2);
  const input={job:2,period:p,costRev:0,jobVersion:a.updatedAt??null,reviewed:true,values:{rate:null,hours:null,material:null,external:null}};
  const draft=await call('internal_receipt',input);assert.equal(draft.state.documents[0].complete,false);assert.equal(draft.state.documents[0].total,null);assert.deepEqual(await w.rpc('ah_cost_sheet'),[]);
  const complete=await call('internal_receipt',{...input,values:{rate:60,hours:2,material:50,external:10}},{p_id:draft.document});
  assert.equal(complete.state.documents[0].status,'final');assert.equal(complete.state.documents[0].total,180);assert.equal(complete.state.summary.internalCHF,180);
  assert.equal((await w.rpc('ah_cost_sheet')).length,1);assert.equal((await w.rpc('ah_invoice_state')).rows.length,0);
  await assert.rejects(w.rpc('ah_cost_sheet',{p_job:2,p_revision:1,p_values:{rate:70,hours:2,material:50,external:10}}),/AH_INTERNAL_RECEIPT_LOCKED/);
  await call('void_receipt',{reason:'Korrektur des Ansatzes'},{p_id:draft.document});
  await w.rpc('ah_cost_sheet',{p_job:2,p_revision:1,p_values:{rate:70,hours:2,material:50,external:10}});
});
test('Gemischte Rechnung löst bekannte gewählte Positionen atomar ein; Storno stellt einmalig zurück',async()=>{
  const pid=(await promise()).promise,h=await read(),row=await bill();
  const vehicleRedemption={vehicle:1,rev:h.rev,promise:pid,qty:1,positions:[0],reviewed:true,scopeConfirmed:true};
  await assert.rejects(issue({...row,total:1},{vehicleRedemption}),/AH_BAD_BILL/);
  assert.equal((await read()).promises[0].remaining,1);assert.equal((await read()).redemptions.length,0);
  const key=randomUUID(),a=await issue(row,{vehicleRedemption,orderVersion:null},key);assert.equal(a.rows.length,1);
  assert.equal((await read()).redemptions[0].bill,1);assert.equal((await read()).promises[0].remaining,0);assert.deepEqual((await read()).documents,[]);
  assert.equal((await issue(row,{vehicleRedemption,orderVersion:null},key)).rows.length,1);
  await assert.rejects(call('reverse',{reason:'Nicht ohne Rechnungsstorno'},{p_id:(await read()).redemptions[0].id}),/AH_VEHICLE_INVOICE_ACTIVE/);
  const current=(await w.rpc('ah_invoice_state')).rows[0];
  await w.rpc('ah_invoice_commit',{p_request_id:randomUUID(),p_payload:{action:'change',rows:[{...current,status:'storniert'}]}});
  const after=await read();assert.equal(after.promises[0].remaining,1);assert.equal(after.redemptions[0].status,'reversed');
  await call('reverse',{reason:'Bereits korrigiert'},{p_id:after.redemptions[0].id});assert.equal((await read()).promises[0].remaining,1);
});
test('Vollgratis sperrt Kundenissue/import und schützt den Marker gegen Clients',async()=>{
  await assert.rejects(patch('auftraege',1,{gratisErledigt:true}),/AH_VEHICLE_PRIVATE_MARKER/);
  const p=(await promise()).promise,r=await redeem(p),row=await bill();
  await assert.rejects(patch('auftraege',1,{gratisErledigt:false}),/AH_VEHICLE_PRIVATE_MARKER/);
  await assert.rejects(patch('auftraege',1,{geloescht:true}),/AH_VEHICLE_DOCUMENT_SOURCE/);
  await assert.rejects(issue(row),/AH_BILL_ORDER/);
  await assert.rejects(w.rpc('ah_invoice_commit',{p_request_id:randomUUID(),p_payload:{action:'import',rows:[row]}}),/AH_BILL_ORDER/);
  assert.equal((await w.rpc('ah_invoice_state')).rows.length,0);
  await call('reverse',{reason:'Zusage falsch zugeordnet'},{p_id:r.redemption});assert.equal((await issue(row)).rows.length,1);
});
test('Interne typ-Aufträge und private strukturierte Felder gelangen nicht in Kundenbelege',async()=>{
  await patch('auftraege',1,{typ:'intern'});
  await assert.rejects(issue(await bill()),/AH_BILL_ORDER/);
  await assert.rejects(w.rpc('ah_invoice_commit',{p_request_id:randomUUID(),p_payload:{action:'import',rows:[await bill()]}}),/AH_BILL_ORDER/);
  for(const fields of [{vehicleHistory:{purchaseCHF:9}},{notiz:{privateVehicleNotes:'PRIVATE'}}])await assert.rejects(patch('fahrzeuge',1,fields),/AH_VEHICLE_PRIVATE_FIELDS/);
  await assert.rejects(patch('auftraege',1,{internFahrzeugId:1}),/AH_VEHICLE_INTERNAL_LINK/);
  await patch('auftraege',1,{typ:'kunde'});const a=await issue(await bill());assert.equal(a.rows.length,1);
});
test('ACL sperrt alle privaten Tabellen und Helfer; Archiv nur für den berechtigten Admin',async()=>{
  await sold();await call('note',{text:'PRIVATE-ARCHIV'});
  const tables=(await w.db.query("select tablename from pg_tables where schemaname='ah_vehicles'")).rows;
  for(const {tablename} of tables)await assert.rejects(w.authenticated(users.admin,tx=>tx.query('select * from ah_vehicles.'+tablename)),/permission denied/);
  const fns=(await w.db.query("select oid::regprocedure::text as f,has_function_privilege('authenticated',oid,'EXECUTE') as auth,has_function_privilege('anon',oid,'EXECUTE') as anon from pg_proc where pronamespace='ah_vehicles'::regnamespace")).rows;
  for(const f of fns){assert.equal(f.anon,false,f.f);assert.equal(f.auth,f.f.startsWith('ah_vehicles.manage('),f.f);}
  await assert.rejects(w.authenticated(users.admin,tx=>tx.query('select ah_vehicles.state($1,1)',[garages.other])),/permission denied/);
  const archived=await w.rpc('ah_garage_archive');assert.match(JSON.stringify(archived.vehicleHistory),/PRIVATE-ARCHIV/);
  await assert.rejects(w.rpc('ah_garage_archive',{},users.pascal),/AH_ADMIN_REQUIRED/);
  assert.doesNotMatch(JSON.stringify(await w.rpc('ah_garage_archive',{},users.other)),/PRIVATE|12345\.67/);
  assert.doesNotMatch(JSON.stringify(await w.rpc('ah_workshop_snapshot',{},users.pascal)),/PRIVATE|purchaseCHF|saleCHF|quality1/);
  await assert.rejects(w.rpc('ah_vehicle_history',{p_action:'read',p_vehicle:1},null),/AH_/);
});
test('Bestehender bestätigter Abschluss wird bewusst stabil zugeordnet, Centbeträge bleiben exakt',async()=>{
  const key='a:radar.stock.synthetic',offer={kind:'stock',garageId:garages.own,status:'sold',marke:'Škoda',modell:'Octavia',gear:'manual',year:2020,typ:'Combi',km:60000};
  offer.deal={garageId:garages.own,identity:JSON.stringify([key,'skoda','octavia','manual',2020,'combi',60000]),boughtOn:day(-50),soldOn:day(-30),receipt:'TEST-2026-1',verified:true,purchase:1234567,sale:1500001};
  const source=await w.rpc('ah_sales_save',{p_key:key,p_rev:0,p_data:offer});
  await patch('fahrzeuge',1,{kundeId:2}); // Heute ein anderer Halter; historischer Import darf ihn nicht überschreiben.
  const args={key,stockRev:source.rev,buyer:1,reviewed:true};
  await assert.rejects(call('attach_stock',{...args,stockRev:source.rev+1}),/AH_VEHICLE_STOCK_CONFLICT/);
  const first=await call('attach_stock',args);assert.equal(first.state.periods[0].purchaseCHF,12345.67);assert.equal(first.state.periods[0].saleCHF,15000.01);
  assert.equal(first.state.periods[0].buyer,1);assert.equal(first.state.periods[0].warranty.type,'unknown');
  assert.equal((await w.rpc('ah_workshop_snapshot')).data.fahrzeuge[0].kundeId,2);
  assert.deepEqual((await w.rpc('ah_sales_read',{p_key:key}))[key],source);
  await assert.rejects(call('attach_stock',args),/AH_VEHICLE_STOCK_ATTACHED/);
  await assert.rejects(call('attach_stock',args,{p_vehicle:2,p_rev:(await read(2)).rev}),/AH_VEHICLE_STOCK_ATTACHED/);
});
test('Ungeprüfter Abschluss, geänderte Identität, fehlender Käufer und Inseratpreis ergeben keine privaten Zahlen',async()=>{
  const key='a:radar.stock.unverified',offer={kind:'stock',garageId:garages.own,status:'sold',marke:'VW',modell:'Golf',gear:'auto',year:2020,typ:'',km:30000,price:19000};
  const deal={garageId:garages.own,identity:JSON.stringify([key,'volkswagen','golf','auto',2020,'',30000]),boughtOn:day(-50),soldOn:day(-30),receipt:'TEST-2',verified:true};
  for(const extra of [{deal:{...deal,verified:false}},{deal:{...deal,identity:'[]'}},{deal:{...deal,purchase:100,sale:200},garageId:garages.other},{deal,garage_id:garages.other},{deal:{...deal,purchase:'100',sale:200}}]){
    const old=(await w.rpc('ah_sales_read',{p_key:key}))[key];const r=await w.rpc('ah_sales_save',{p_key:key,p_rev:old?.rev||0,p_data:{...offer,...extra}});
    await assert.rejects(call('attach_stock',{key,stockRev:r.rev,buyer:1,reviewed:true}),/AH_VEHICLE_STOCK_UNVERIFIED/);
  }
  const old=(await w.rpc('ah_sales_read',{p_key:key}))[key];const r=await w.rpc('ah_sales_save',{p_key:key,p_rev:old.rev,p_data:{...offer,deal}});
  await assert.rejects(call('attach_stock',{key,stockRev:r.rev,buyer:null,reviewed:true}),/AH_VEHICLE_STOCK_UNVERIFIED/);
  const result=await call('attach_stock',{key,stockRev:r.rev,buyer:1,reviewed:true});assert.equal(result.state.periods[0].purchaseCHF,null);assert.equal(result.state.periods[0].saleCHF,null);
});
test('Besitzperioden überschneiden sich nicht; Abschlusskorrektur braucht Grund und behält alte Periode',async()=>{
  const p=await sold();await assert.rejects(call('period_update',{boughtOn:day(-21),reviewed:true},{p_id:p.period}),/AH_VEHICLE_PERIOD/);
  const corrected=await call('period_update',{boughtOn:day(-21),purchaseCHF:null,reason:'Belegdatum korrigiert',reviewed:true},{p_id:p.period});assert.equal(corrected.state.periods[0].boughtOn,day(-21));assert.equal(corrected.state.periods[0].purchaseCHF,null);
  const second=await call('acquire',{date:day(-5),purchaseCHF:5000,reviewed:true});
  await assert.rejects(call('period_update',{soldOn:today,reason:'Überschneidung',reviewed:true},{p_id:p.period}),/AH_VEHICLE_PERIOD/);
  assert.equal((await read()).periods[1].id,second.period);
});
test('Ungleiche Halterhistorie, doppelte VIN und inaktiver Anspruch werden zur Prüfung gehalten',async()=>{
  const p=(await promise()).promise;
  await patch('fahrzeuge',1,{besitzHistory:[{kundeId:2,von:day(-1),bis:null}]});assert.equal((await read()).promises[0].eligible,false);
  await assert.rejects(call('note',{text:'Keine unklare Zuordnung übernehmen'}),/AH_VEHICLE_IDENTITY/);
  await patch('fahrzeuge',1,{besitzHistory:[],vin:'SYNTHETICVIN000001'});await patch('fahrzeuge',2,{vin:'SYNTHETICVIN000001'});
  assert.equal((await read()).promises[0].eligible,false);
  await assert.rejects(call('note',{text:'Dubletten manuell klären'}),/AH_VEHICLE_IDENTITY/);
  await patch('fahrzeuge',2,{vin:'SYNTHETICVIN000002'});await patch('kunden',1,{status:'inaktiv'});
  assert.equal((await read()).promises[0].eligible,false);await assert.rejects(redeem(p),/AH_VEHICLE_INELIGIBLE/);
});
test('Private Korrekturen und endgültige Belege behalten eine unveränderliche Auditspur',async()=>{
  const p=await sold();await call('period_update',{purchaseCHF:12000,reason:'Belegwert nachgeprüft',reviewed:true},{p_id:p.period});
  const events=(await w.db.query("select data from ah_vehicles.events where garage=$1 and action='period_update'",[garages.own])).rows;
  assert.equal(events[0].data.before.purchaseCHF,12345.67);assert.equal(events[0].data.input.purchaseCHF,12000);
  await assert.rejects(w.db.query("update ah_vehicles.events set action='anderer' where garage=$1",[garages.own]),/AH_VEHICLE_AUDIT_IMMUTABLE/);
  const owned=await call('acquire',{date:day(-5),purchaseCHF:null,reviewed:true});
  await assert.rejects(call('period_update',{saleCHF:500,buyer:1,reviewed:true},{p_id:owned.period}),/AH_VEHICLE_PERIOD/);
});
test('Gemischte Einlösung prüft Identität auch ohne vorgeschalteten manage-Aufruf',async()=>{
  const pid=(await promise()).promise;await patch('fahrzeuge',1,{vin:'SYNTHETICVIN000001'});await patch('fahrzeuge',2,{vin:'SYNTHETICVIN000001'});
  // Eine bewusst neu geprüfte Zusage kann das Fahrzeug nicht über die Rechnungs-API entdoppeln.
  const h=await read();await assert.rejects(issue(await bill(),{vehicleRedemption:{vehicle:1,rev:h.rev,promise:pid,qty:1,positions:[0],reviewed:true,scopeConfirmed:true}}),/AH_VEHICLE_IDENTITY/);
  assert.equal((await read()).redemptions.length,0);assert.equal((await w.rpc('ah_invoice_state')).rows.length,0);
});
test('Veraltete Kosten und falsche Periode erzeugen keinen Beleg; unbekannt bleibt speicherbar',async()=>{
  const period=(await acquire()).period;await patch('auftraege',2,{auftragstyp:'intern',typ:'intern',kundeId:null,fahrzeugId:null,internFahrzeugId:1,status:'erledigt'});
  const a=(await w.rpc('ah_workshop_snapshot')).data.auftraege[1];
  const input={job:2,period,costRev:0,jobVersion:a.updatedAt??null,reviewed:true,values:{rate:60,hours:1,material:10,external:0}};
  await w.rpc('ah_cost_sheet',{p_job:2,p_values:input.values});
  await assert.rejects(call('internal_receipt',input),/AH_COST_CONFLICT/);
  await assert.rejects(call('internal_receipt',{...input,costRev:1,jobVersion:'changed'}),/AH_VEHICLE_INELIGIBLE/);
  await assert.rejects(call('internal_receipt',{...input,costRev:1,date:'not-a-date'}),/AH_VEHICLE_PERIOD/);
  for(const values of [{...input.values,rate:100001},{...input.values,hours:10001},{...input.values,material:10000001}])await assert.rejects(call('internal_receipt',{...input,costRev:1,values}),/AH_VEHICLE_ARGUMENTS/);
  const r=await call('internal_receipt',{job:2,period,costRev:1,jobVersion:a.updatedAt??null,reviewed:true});assert.equal(r.state.documents[0].costRev,1);
  assert.equal((await w.rpc('ah_cost_sheet',{p_job:2}))[0].revision,1);assert.equal(r.state.summary.internalCHF,70);
});
test('Zwei Admin-Geräte und wiederholte Antwort verbrauchen eine Zusage nur einmal',async()=>{
  const p=(await promise()).promise,h=await read(),job=(await w.rpc('ah_workshop_snapshot')).data.auftraege[0],request=randomUUID();
  const args={p_action:'redeem',p_vehicle:1,p_id:p,p_rev:h.rev,p_request:request,p_data:{job:1,qty:1,jobVersion:job.updatedAt??null,reviewed:true,scopeConfirmed:true}};
  const first=await w.rpc('ah_vehicle_history',args);assert.equal((await w.rpc('ah_vehicle_history',args)).replayed,true);
  await assert.rejects(w.rpc('ah_vehicle_history',{...args,p_request:randomUUID()},second),/AH_VEHICLE_CONFLICT/);
  assert.equal((await read()).documents.length,1);assert.equal((await read()).redemptions.length,1);
  assert.equal((await read()).redemptions[0].id,first.redemption);
});
test('Nicht eingebaute oder abgelehnte Teile können keinen vollständigen Gratisnachweis bilden',async()=>{
  const p=(await promise()).promise;
  // Simulierter unvollständiger Altauftrag: neue reguläre Abschlüsse blockiert bereits ah_check_fit.
  await w.db.exec('alter table public.ah_workshops disable trigger ah_check_fit');
  try{await patch('auftraege',1,{material:[{beschreibung:'Ölfilter',menge:1,preis:20}],teileEinbau:{}});}finally{await w.db.exec('alter table public.ah_workshops enable trigger ah_check_fit');}
  await assert.rejects(redeem(p),/AH_VEHICLE_INELIGIBLE/);assert.equal((await read()).documents.length,0);
  await patch('auftraege',1,{material:[]});await patch('auftraege',1,{checkliste:[{text:'Prüfen',erledigt:false}]});await assert.rejects(redeem(p),/AH_VEHICLE_INELIGIBLE/);
});
test('Betriebsarten bleiben unabhängig, Dispatcher kann keine fremde Garage wählen',async()=>{
  await call('note',{text:'PRIVATE-TESTBETRIEB'});
  const live=(await w.db.query('select ah_core.operation_provision($1,$2::uuid) as g',[garages.own,users.admin])).rows[0].g;
  assert.equal((await read()).mode,'test');await w.rpc('ah_operation_start',{p_actor:users.admin,p_base:garages.own,p_live:live,p_settings:{}});
  const run=(p_rpc,p_args={},p_garage=live,p_actor=users.admin)=>w.rpc('ah_operation_rpc',{p_garage,p_actor,p_rpc,p_args});
  const liveData=seedWorkshop();await run('ah_workshop_reserve_ids',{p_request_id:randomUUID(),p_size:16});
  await run('ah_workshop_patch',{p_operations:['kunden','fahrzeuge','auftraege','mitarbeiter'].flatMap(kind=>liveData[kind].map(after=>({kind,id:after.id,before:null,after}))),p_request_id:randomUUID()});
  const initial=await run('ah_vehicle_history',{p_action:'read',p_vehicle:1});assert.equal(initial.mode,'live');assert.deepEqual(initial.notes,[]);
  await run('ah_vehicle_history',{p_action:'note',p_vehicle:1,p_rev:initial.rev,p_request:randomUUID(),p_data:{text:'PRIVATE-ECHTBETRIEB'}});
  assert.doesNotMatch(JSON.stringify(await read()),/PRIVATE-ECHTBETRIEB/);
  assert.doesNotMatch(JSON.stringify(await run('ah_vehicle_history',{p_action:'read',p_vehicle:1})),/PRIVATE-TESTBETRIEB/);
  await assert.rejects(run('ah_vehicle_history',{p_action:'read',p_vehicle:1,garage:garages.other}),/AH_OPERATION_ARGUMENTS/);
  await assert.rejects(run('ah_vehicle_history',{p_action:'read',p_vehicle:1},garages.other),/AH_/);
  await assert.rejects(run('ah_vehicle_history',{p_action:'read',p_vehicle:1},live,users.other),/AH_/);
});
test('Alter Auftrag von Käufer A zeigt keine aktuelle Zusage für Käufer B',async()=>{
  await patch('fahrzeuge',1,{kundeId:2});await promise({buyer:2});
  const current=await w.rpc('ah_vehicle_history',{p_action:'hint',p_vehicle:1});assert.equal(current.openServices,1);
  const old=await w.rpc('ah_vehicle_history',{p_action:'hint',p_vehicle:1,p_data:{job:1}});assert.equal(old.openServices,0);assert.equal(old.openBenefits,0);assert.deepEqual(old.hints,[]);
  await assert.rejects(w.rpc('ah_vehicle_history',{p_action:'hint',p_vehicle:1,p_data:{job:1}},users.pascal),/AH_OWN_ORDER_REQUIRED/);
});
test('Upgrade erhält vorhandene Werkstatt-, Verkaufs-, Kosten- und Kundenrechnungsdaten unverändert',async()=>{
  const file='20261225130000_crm_vehicle_history.sql',old=await workshopDatabase({stopBefore:file});
  try{
    const data=seedWorkshop();data.fahrzeuge[0].vonUnsVerkauft=true;data.auftraege[0].status='freigegeben';
    await old.rpc('ah_workshop_import',{p_data:data,p_request_id:randomUUID()});
    await old.rpc('ah_cost_sheet',{p_job:1,p_values:{rate:70,hours:2,material:10,external:0}});
    await old.rpc('ah_sales_save',{p_key:'a:radar.stock.legacy',p_rev:0,p_data:{kind:'stock',garageId:garages.own,status:'sold',deal:{verified:true}}});
    await old.rpc('ah_invoice_commit',{p_request_id:randomUUID(),p_payload:{action:'import',rows:[{id:1,auftragId:1,kundeId:1,datum:today,status:'ausstehend',total:50}]}});
    const before={workshop:(await old.rpc('ah_workshop_snapshot')).data,costs:await old.rpc('ah_cost_sheet'),sales:await old.rpc('ah_sales_read'),bills:await old.rpc('ah_invoice_state')};
    await old.db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
    assert.deepEqual((await old.rpc('ah_workshop_snapshot')).data,before.workshop);assert.deepEqual(await old.rpc('ah_cost_sheet'),before.costs);assert.deepEqual(await old.rpc('ah_sales_read'),before.sales);assert.deepEqual(await old.rpc('ah_invoice_state'),before.bills);
    const state=await old.rpc('ah_vehicle_history',{p_action:'read',p_vehicle:1});assert.equal(state.summary.soldByUs,'unknown');assert.deepEqual(state.periods,[]);assert.deepEqual(state.documents,[]);
    assert.equal((await old.rpc('ah_garage_archive')).costs.length,1);
  }finally{await old.close();}
});
