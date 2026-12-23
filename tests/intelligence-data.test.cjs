const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
function section(start,end){
  const a=html.indexOf(start),b=html.indexOf(end,a);
  assert.ok(a>0&&b>a,start);
  return html.slice(a,b);
}
const {build,bmRef}=vm.runInNewContext(section('function bmPart(','function bmSet(')+'\n'+
  section('// AH-FIT-START','// AH-FIT-END')+'\n'+section('function ahPartDeclined(','function ahPartOmitted(')+'\n'+
  section('// IX-DATA-START','// IX-DATA-END')+'\n({build:ixData.build,bmRef})',{});
const plain=x=>JSON.parse(JSON.stringify(x));
function fixture(){
  const vehicle={id:2,kundeId:1,vin:'TESTVIN0000000001',kennzeichen:'BL 123'};
  const job={id:3,fahrzeugId:2,kundeId:1,status:'fakturiert',datum:'2025-12-30',beschreibung:'Service',
    kmEingang:'79’900',kmAusgang:'80000',mechNotizen:'Bremsen prüfen',kosten:987,material:[{beschreibung:'Ölfilter'}],
    positionen:[{typ:'arbeit',beschreibung:'Motoröl wechseln'},{typ:'material',beschreibung:'Motoröl'}]};
  const bill={id:4,auftragId:3,kundeId:1,datum:'2026-01-02',status:'ausstehend',total:118.20,bezahlt:21,
    snapshot:{auftrag:{id:3,fahrzeugId:2},fahrzeug:{vin:vehicle.vin}}};
  const db={fahrzeuge:[vehicle],kunden:[{id:1}],auftraege:[job],rechnungen:[bill]};
  const run=(overrides={})=>plain(build({db,vehicle,today:'2026-12-31',admin:true,garage:'garage-1',...overrides}));
  return {db,vehicle,job,bill,run};
}

test('Geschichte trennt Werkstatt, Material, bestätigten Verbau, Vorschäden und Beleg',()=>{
  const {db,job,run}=fixture();
  job.mechMaterial=[{bezeichnung:'Dichtring',bestellStatus:'verbaut'}];
  job.teileLogistik={'material:0':{ref:bmRef(job,job.material[0]),bestellStatus:'verbaut'}};
  job.maengel=[{text:'Wischer hinten'}];
  job.fahrzeugannahme={job:3,kid:1,fid:2,condition:'damage',notes:'Stossfänger',count:3,signature:'secret'};
  job.mechFotos=['data:image/jpeg;base64,aGVsbG8=','https://example.invalid'];
  const before=structuredClone(db),d=run(),h=d.history[0];
  assert.equal(d.ok,true);
  assert.equal(d.conflict,false);
  assert.deepEqual(h.parts,['Motoröl']);
  assert.deepEqual(h.fitted,['Ölfilter','Dichtring']);
  assert.deepEqual(h.work,['Motoröl wechseln']);
  assert.deepEqual(h.defects,['Wischer hinten']);
  assert.equal(h.notes,'Bremsen prüfen');
  assert.equal(h.photos,4);
  assert.equal(h.intakePhotos,3);
  assert.equal(h.damage,'Stossfänger');
  assert.equal(h.billId,4);
  assert.equal(h.billDate,'2026-01-02');
  assert.equal(h.date,'2025-12-30');
  assert.equal(h.km,80000);
  assert.doesNotMatch(JSON.stringify(d),/secret|base64/);
  assert.deepEqual(db,before);
  job.material[0].beschreibung='Anderes Teil';
  assert.deepEqual(run().history[0].fitted,['Dichtring']);
});

test('Jahresbeträge folgen Rechnungsdatum und Bruttototal, mit Rappengenauigkeit und ohne Saldo oder Storno',()=>{
  const {db,job,bill,run}=fixture();
  db.auftraege.push({...job,id:5,datum:'2026-01-22'});
  const paid={...bill,id:6,auftragId:5,snapshot:undefined,status:'bezahlt',total:'14.10',datum:'2026-02-04'};
  db.rechnungen.push(paid,{...paid,id:7,status:'storniert'},{...paid,id:8,geloescht:true});
  const d=run();
  assert.deepEqual(d.years,[{year:2026,count:2,cost:132.30,missing:0}]);
  assert.deepEqual(d.history.map(h=>h.id),[5,3]);
  paid.status='storniert';
  assert.deepEqual(run().years,[{year:2026,count:1,cost:118.20,missing:1}]);
  bill.geloescht=true;
  assert.deepEqual(run().years.map(y=>y.cost),[null,null]);
});

test('Mehrfachbelege und fremde Rechnungsdaten verhindern eine Kostenzuordnung',()=>{
  for(const change of [{kundeId:9},{garage_id:'garage-2'},{fahrzeugId:9},{snapshot:{fahrzeug:{vin:'ANDERE'}}},
    {snapshot:{auftrag:{id:4}}},{snapshot:{auftrag:{fahrzeugId:8}}},{snapshot:{kunde:{id:8}}}]){
    const {bill,run}=fixture();
    Object.assign(bill,change);
    const d=run();
    assert.equal(d.conflict,true);
    assert.equal(d.history[0].billId,null);
    assert.equal(d.years[0].cost,null);
    assert.equal(d.years[0].missing,1);
  }
  for(const change of [{id:7},{auftragId:8},{}]){
    const {db,bill,run}=fixture();
    db.rechnungen.push({...bill,...change});
    assert.equal(run().history[0].cost,null);
    assert.equal(run().conflict,true);
  }
});

test('Ungültige oder künftige Belege und unbestätigte Kosten nie als Nullbetrag ausgeben',()=>{
  for(const change of [{total:null},{total:-30},{total:'gratis'},{total:'4.123'},{datum:'2026-02-30'},
    {datum:'2027-01-01'},{status:'offerte'}]){
    const {bill,run}=fixture();
    Object.assign(bill,change);
    assert.equal(run().years[0].cost,null);
  }
  const {run}=fixture();
  const d=run({billsReady:false});
  assert.deepEqual(d.years,[]);
  assert.equal(d.history[0].billId,null);
  assert.equal(d.history[0].cost,null);
  assert.doesNotMatch(JSON.stringify(d),/118\.2|987/);
});

test('Ohne bestätigte Adminrolle werden auch keine Werkstattinformationen oder km-Stände geliefert',()=>{
  const {run}=fixture();
  for(const admin of [false,undefined,null,'true',1]){
    const d=run({admin});
    assert.equal(d.ok,false);
    assert.deepEqual([d.history,d.years,d.readings],[[],[],[]]);
    assert.equal(d.km,null);
    assert.equal(d.annual,null);
    assert.deepEqual(d.warnings,[]);
  }
});

test('Unklare Fahrzeug- und Kundenidentitäten liefern keine Historie',()=>{
  for(const change of [
    ({db,vehicle})=>db.fahrzeuge.push({...vehicle}),
    ({db,vehicle})=>db.fahrzeuge.push({...vehicle,id:5,vin:vehicle.vin.toLowerCase()}),
    ({db})=>db.kunden.push({id:1}),
    ({db})=>{db.kunden[0].geloescht=true;},
    ({vehicle})=>{vehicle.garageId='garage-2';},
    ({vehicle})=>{vehicle.geloescht=true;},
    ({vehicle})=>{vehicle.kundeId=null;}
  ]){
    const x=fixture();
    change(x);
    const d=x.run();
    assert.equal(d.ok,false);
    assert.equal(d.conflict,true);
    assert.deepEqual(d.history,[]);
    assert.deepEqual(d.years,[]);
  }
});

test('Gleiche Nummernschilder, fremde Halter und alte Annahmeprotokolle führen nie zu Datenübernahme',()=>{
  const {db,job,vehicle,run}=fixture();
  db.fahrzeuge.push({...vehicle,id:7,vin:'TESTVIN0000000002'});
  db.auftraege.push({...job,id:10,fahrzeugId:7});
  assert.deepEqual(run().history.map(h=>h.id),[3]);
  for(const change of [{kundeId:2},{garageId:'garage-2'},{vin:'ANDERE'},{fahrzeugannahme:{job:3,kid:2,fid:2}}]){
    const x=fixture();
    Object.assign(x.job,change);
    assert.equal(x.run().conflict,true);
    assert.deepEqual(x.run().history,[]);
  }
  db.auftraege.push({...job,fahrzeugId:7});
  assert.deepEqual(run().history,[]);
});

test('Termine in der Zukunft, interne, stornierte und gelöschte Aufträge nicht als Arbeiten zählen',()=>{
  for(const change of [{auftragstyp:'intern'},{typ:'intern'},{status:'offerte'},{status:'storniert'},
    {datum:'2027-01-01'},{geloescht:true},{schnellinfo:'Gast'},{datum:'2026-02-30'}]){
    const {job,run}=fixture();
    Object.assign(job,change);
    const d=run();
    assert.deepEqual([d.history,d.years,d.readings],[[],[],[]]);
  }
});

test('Jahresleistung aus datierten, plausiblen Messwerten, neueste zuerst',()=>{
  const {vehicle,job,run}=fixture();
  Object.assign(vehicle,{km:'92’000',kmDatum:'2026-12-30'});
  assert.equal(run().annual,12000);
  assert.deepEqual(run().readings.map(r=>r.km),[92000,80000]);
  vehicle.kmDatum='2026-01-03';
  assert.equal(run().annual,null);
  vehicle.kmDatum='2026-12-30';
  vehicle.km='76000';
  assert.equal(run().annual,null);
  assert.ok(run().warnings.length);
  vehicle.km='92000';
  job.kmEingang='90000';
  assert.equal(run().annual,null);
  job.kmEingang=job.kmAusgang=null;
  vehicle.kmDatum=null;
  assert.equal(run().km,92000);
  assert.deepEqual(run().readings,[]);
  assert.equal(run().annual,null);
  vehicle.km='12.34';
  assert.equal(run().km,null);
});

test('Bei vorgezogener Annahme zählt die tatsächliche Übergabe in Schweizer Zeit',()=>{
  const {job,run}=fixture();
  job.datum='2027-01-02';
  job.status='geplant';
  job.kmAusgang='';
  assert.deepEqual(run().readings,[]);
  job.fahrzeugannahme={job:3,kid:1,fid:2,condition:'clear',at:'2026-12-30T23:10:00Z'};
  assert.deepEqual(run().readings,[{date:'2026-12-31',km:79900,source:'Eingang'}]);
  assert.equal(run().history[0].done,false);
  job.fahrzeugannahme.at='2026-12-31T23:00:00Z';
  assert.deepEqual(run().readings,[]);
});

test('42 · Mechanikerentscheid geht vor älterem Logistikstatus',()=>{
  const {job,run}=fixture();
  job.teileEinbau={'material:0':{status:'verbaut',ref:[3,1,2,'material',0,null,null,'','Ölfilter','',null]}};
  assert.deepEqual(run().history[0].fitted,['Ölfilter']);
  job.material[0].bestellStatus='verbaut';
  job.teileEinbau['material:0'].status='nicht_verbaut';
  assert.deepEqual(run().history[0].fitted,[]);
});
