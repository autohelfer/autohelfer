const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const html=read('index.html');
function section(from,to){
  const a=html.indexOf(from),b=html.indexOf(to,a);
  assert.ok(a>=0&&b>a,from);
  return html.slice(a,b);
}
// Dieselben Vergleichs- und Patchfunktionen, die der produktive Werkstattabgleich verwendet.
const {fields,suggest,build,fuelSuggestion}=new Function('globalThis',[
  section('const AH_SYNC_KINDS =','function ahSyncUuid('),
  "const ahSyncNow=()=>Date.parse('2026-03-01T23:20:00Z');",
  section('function ahSyncStable(','function ahSyncOverlay('),
  read('lib/registration-match.js'),
  'return globalThis.ahRegistrationMatch;'
].join('\n'))({});
const vin='WVWZZZ1JZXW000001',vin2='WVWZZZ1JZXW000002';
const name={vorname:'Ada',nachname:'Muster'};
const address={strasse:'Beispielweg 6',plz:'4000',ort:'Basel'};
const shared={customerId:1,vehicleId:2};
function data(){
  return {
    kunden:[{id:1,...name,...address,geburtsdatum:'1985-06-07',mobile:'intern',updatedAt:'2025-03-01'}],
    fahrzeuge:[{id:2,kundeId:1,kennzeichen:'BL 123456',marke:'VW',vin,stammnummer:'100.123.456',
      treibstoff:'Diesel',versicherung:'Alt',fahrerName:'Fahrer',fahrerMobile:'intern',
      createdAt:'2021-03-01T08:00:00Z',updatedAt:'2026-03-01'}],
  };
}
test('Zulässige Ausweisfelder, kein Treibstoff, keine Policennummer und keine fremden Eigenschaften',()=>{
  assert.deepEqual(fields({
    halter_vorname:' Ada ',halter_nachname:'Muster',halter_firma:'',halter_geburtsdatum:'1985-06-07',
    halter_status:'inaktiv',halter_mobile:'intern',halter_rabatt:80,
    kennzeichen:' bl 123 456 ',vin:vin.toLowerCase(),stammnummer:'100 123 456',leistung:110,
    versicherung:'Neue Versicherung',treibstoff:'Benzin',policenNr:'1',kundeId:8
  }),{customer:{...name,geburtsdatum:'1985-06-07'},vehicle:{
    kennzeichen:'BL123456',vin,stammnummer:'100.123.456',leistung:'110',versicherung:'Neue Versicherung'}});
  assert.deepEqual(fields(),{customer:{},vehicle:{}});
  assert.deepEqual(fields({halter_firma:'  Beispiel   AG  '}).customer,{firma:'Beispiel AG'});
});
test('Das Kontrollschild ist ein Hinweis, die Fahrgestellnummer bestimmt das Fahrzeug',()=>{
  const db=data();
  db.fahrzeuge.push({id:3,kennzeichen:'BS 77',vin:vin2,kundeId:1});
  const result=suggest({customer:name,vehicle:{kennzeichen:'BS77',vin:vin.toLowerCase()}},db);
  assert.equal(result.vehicleId,2);
  assert.equal(result.customerId,1);
  assert.deepEqual(result.vehicles.map(v=>v.id),[2,3]);
  assert.match(result.warnings.join(' '),/Kontrollschild/);
  const plate=suggest({vehicle:{kennzeichen:'BL-123456'}},db);
  assert.equal(plate.vehicleId,null);
  assert.equal(plate.customerId,null);
  assert.deepEqual(plate.vehicles,[{id:2,reason:'Nur Kontrollschild'}]);
});
test('Stammnummer gleicht Format aus, widersprüchliche Identitäten bleiben gesperrt',()=>{
  const db=data();
  const base=suggest({vehicle:{stammnummer:'100123456'}},db);
  assert.equal(base.vehicleId,2);
  assert.equal(base.customerId,null);
  assert.equal(base.customers[0].id,1);
  assert.equal(suggest({vehicle:{vin:vin2,stammnummer:'100123456'}},db).vehicleId,null);
  db.fahrzeuge.push({id:3,vin:vin2,stammnummer:'000.001.002'});
  const conflict=suggest({vehicle:{vin,stammnummer:'000.001.002'}},db);
  assert.equal(conflict.vehicleId,null);
  assert.deepEqual(conflict.vehicles.map(v=>v.id),[2,3]);
  assert.match(conflict.warnings.join(' '),/eindeutig/);
  db.fahrzeuge.push({id:4,vin});
  assert.equal(suggest({vehicle:{vin}},db).vehicleId,null);
  assert.throws(()=>build({},db,shared),/Fahrgestellnummer bereits/);
});
test('Name und volle Adresse oder Geburtsdatum, keine Zuordnung bei Zweifeln oder abweichendem Geburtsdatum',()=>{
  const db=data();
  const match=customer=>suggest({customer},db).customerId;
  assert.equal(match({...name,...address,ort:'BASEL'}),1);
  assert.equal(match({...name,geburtsdatum:'1985-06-07'}),1);
  assert.equal(match({...name,...address,geburtsdatum:'1985-06-08'}),null);
  assert.equal(match(name),null);
  assert.equal(match({...address,nachname:name.nachname}),null);
  db.kunden.push({id:3,...name,...address});
  assert.equal(match({...name,...address}),null);
  assert.equal(match({...name,geburtsdatum:'1985-06-07'}),1);
  db.kunden.push({id:4,firma:'Muster GmbH',kundenArt:'firma',...address});
  assert.equal(match({firma:'MUSTER GmbH',...address}),4);
  assert.equal(match({firma:'Muster GmbH'}),null);
});
test('Halterwechsel wird als solcher angezeigt und erfordert eine ausdrückliche Bestätigung',()=>{
  const db=data();
  const other={vorname:'Jo',nachname:'Neu',...address};
  db.kunden.push({id:3,...other});
  const proposed=suggest({customer:other,vehicle:{vin}},db);
  assert.equal(proposed.customerId,3);
  assert.match(proposed.warnings.join(' '),/Halterwechsel/);
  const options={customerId:3,vehicleId:2};
  assert.throws(()=>build({customer:other},db,shared),/Halterdaten/);
  assert.throws(()=>build({},db,options),{code:'OWNER'});
  const {vehicle,operations}=build({},db,{...options,confirmOwner:true});
  assert.equal(vehicle.kundeId,3);
  assert.equal(vehicle.fahrerName,'');
  assert.equal(vehicle.fahrerMobile,'');
  assert.deepEqual(vehicle.besitzHistory,[
    {kundeId:1,von:'2021-03-01',bis:'2026-03-02'},
    {kundeId:3,von:'2026-03-02',bis:null}
  ]);
  assert.deepEqual(operations.map(op=>op.kind),['fahrzeuge']);
  assert.deepEqual(db.fahrzeuge,data().fahrzeuge);
});
test('Bestehender offener Besitz wird geschlossen, ohne die Vorlage zu verändern',()=>{
  const db=data();
  db.fahrzeuge[0].besitzHistory=[{kundeId:1,von:'2026-01-01',bis:null}];
  const patch={customer:{firma:'Neue Firma AG'}};
  const options={vehicleId:2,newCustomerId:3,confirmOwner:true};
  const {vehicle,customer}=build(patch,db,options);
  assert.equal(customer.kundenArt,'firma');
  assert.equal(vehicle.besitzHistory.length,2);
  assert.equal(vehicle.besitzHistory[0].bis,'2026-03-02');
  assert.equal(db.fahrzeuge[0].besitzHistory[0].bis,null);
  db.fahrzeuge[0].besitzHistory[0].kundeId=99;
  assert.throws(()=>build(patch,db,options),/Halterhistorie/);
});
test('Die erste Zuordnung schliesst einen offenen Zeitraum ohne Halter',()=>{
  const db=data();
  db.fahrzeuge[0].kundeId=null;
  db.fahrzeuge[0].besitzHistory=[{kundeId:null,von:'2026-01-01',bis:null}];
  const {vehicle}=build({},db,shared);
  assert.equal(vehicle.besitzHistory[0].bis,'2026-03-02');
  assert.deepEqual(vehicle.besitzHistory.filter(h=>!h.bis),[{kundeId:1,von:'2026-03-02',bis:null}]);
});
test('Nur bestätigte Felder in den Werkstattpatch, kein Leeren, kein Ändern manueller Daten',()=>{
  const db=data();
  const patch={customer:{ort:'Anderswo',mobile:'fremd'},vehicle:{versicherung:'Neu',marke:' ',km:'0',kundeId:99}};
  const {beforeVehicle,beforeCustomer,operations,customer,vehicle}=build(patch,db,shared);
  assert.deepEqual(operations,[
    {kind:'kunden',id:1,before:beforeCustomer,after:{...beforeCustomer,ort:'Anderswo'}},
    {kind:'fahrzeuge',id:2,before:beforeVehicle,after:{...beforeVehicle,versicherung:'Neu'}}
  ]);
  assert.equal(beforeVehicle.updatedAt,undefined);
  assert.equal(beforeCustomer.updatedAt,undefined);
  assert.equal(vehicle.treibstoff,'Diesel');
  assert.equal(vehicle.marke,'VW');
  assert.equal(vehicle.kundeId,1);
  assert.equal(customer.mobile,'intern');
  assert.deepEqual(db,data());
  assert.deepEqual(build({vehicle:{versicherung:'Alt'}},db,shared).operations,[]);
  assert.deepEqual(build({},db,shared).operations,[]);
});
test('Neuanlage nutzt reservierte IDs und Schweizer Tagesdatum, legt keinen Treibstoff an',()=>{
  const proposed={customer:{vorname:'Robin',nachname:'Test'},vehicle:{marke:'Test',kennzeichen:'BL 90',vin:vin2}};
  const options={newVehicleId:7,newCustomerId:8};
  const result=build(proposed,data(),options);
  assert.equal(result.beforeCustomer,null);
  assert.equal(result.beforeVehicle,null);
  assert.equal(result.customer.kundenArt,'privat');
  assert.equal(result.vehicle.kundeId,8);
  assert.equal(result.vehicle.treibstoff,undefined);
  assert.equal(result.vehicle.besitzHistory[0].von,'2026-03-02');
  assert.deepEqual(result.operations.map(op=>[op.kind,op.id,op.before]),[['kunden',8,null],['fahrzeuge',7,null]]);
  assert.throws(()=>build(proposed,data(),{...options,newVehicleId:2}),/reservieren/);
  assert.throws(()=>build(proposed,data(),{...options,newCustomerId:1}),/reservieren/);
});
test('Dubletten, Wechselschild und Namensgleichheit werden unterschieden',()=>{
  const db=data(),options={newVehicleId:9,newCustomerId:8};
  const vehicle={kennzeichen:'BL123456',marke:'Test',vin:vin2};
  const input={customer:name,vehicle};
  assert.throws(()=>build(input,db,options),{code:'CUSTOMER'});
  options.confirmCustomer=true;
  assert.throws(()=>build(input,db,options),{code:'PLATE'});
  options.confirmPlate=true;
  assert.equal(build(input,db,options).vehicle.id,9);
  assert.throws(()=>build({...input,customer:{...name,...address}},db,options),/Kunde ist bereits/);
  assert.throws(()=>build({...input,vehicle:{...vehicle,vin}},db,options),/Fahrgestellnummer bereits/);
  assert.throws(()=>build({...input,vehicle:{...vehicle,stammnummer:'100123456'}},db,options),/Stammnummer bereits/);
});
test('Keine Änderung von Identitäten, keine unplausiblen Werte oder inaktiven Datensätze',()=>{
  const db=data();
  for(const [key,value] of Object.entries({vin:vin2,stammnummer:'999999999',erstzulassung:'2026-02-29',leistung:'viel'}))
    assert.throws(()=>build({vehicle:{[key]:value}},db,shared));
  for(const [key,value] of Object.entries({geburtsdatum:'2027-02-20',firma:'Andere AG',nachname:'Anders'}))
    assert.throws(()=>build({customer:{[key]:value}},db,shared));
  assert.throws(()=>build({vehicle:{vin:'ABCIQ000000000000'}},db,shared),/Fahrgestellnummer/);
  assert.throws(()=>build({vehicle:{stammnummer:'1234'}},db,shared),/Stammnummer/);
  assert.throws(()=>build({},db,{customerId:1,newVehicleId:3}),/Kontrollschild/);
  assert.throws(()=>build({},db,{newCustomerId:5,vehicleId:2}),/Vorname/);
  db.fahrzeuge[0].status='inaktiv';
  assert.equal(suggest({vehicle:{vin}},db).vehicleId,null);
  assert.throws(()=>build({},db,shared),/inaktiv/);
  db.kunden[0].geloescht=true;
  assert.throws(()=>build({},db,shared),/fehlt/);
});

test('Treibstoff bleibt ein kontrollierter Vorschlag, nie ein OCR-Feld',()=>{
  const db=data();
  for(const [modell,value] of [['Golf TDI','diesel'],['Golf TSI','benzin'],['Golf eTSI','hybrid'],['Golf',''],['TDI TSI',''],['Plug-in Hybrid','plug-in-hybrid']]){
    assert.equal(fuelSuggestion({marke:'VW',modell},db).value,value);
  }
  db.fahrzeuge[0].typengenehmigung='1AB234';
  assert.equal(fuelSuggestion({marke:'VW',typengenehmigung:'1AB234'},db).value,'diesel');
  assert.equal(fuelSuggestion({marke:'VW',typengenehmigung:'1AB234',modell:'TSI'},db).value,'');
  assert.equal(build({vehicle:{treibstoff:'benzin'}},db,shared).vehicle.treibstoff,'benzin');
  assert.throws(()=>build({vehicle:{treibstoff:'unbekannt'}},db,shared),/Treibstoff/);
});
