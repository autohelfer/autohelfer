const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'..','index.html'),'utf8');
function section(start,end){
  const i=html.indexOf(start),j=html.indexOf(end,i);
  assert.ok(i>=0&&j>i,start);
  return html.slice(i,j);
}
const build=vm.runInNewContext([
  "const ahSyncNow=()=>Date.parse('2026-12-31T23:00:00Z');",
  section('function posZwischensumme(','function roundRp('),
  section('function ahJobLines(','// Werkstattfragen'),
  section('function mechCalcGesamtzeit(','// ---- Timer-Uhr'),
  section('function calc(a,cost,bill){','  function result(a,inputs=costs.')+'const ahCost={calc};',
  section('// DNA-FINANCE-START','// DNA-FINANCE-END'),
  'dnaFinance.build'
].join('\n'));

function fixture(){
  const job={id:15,kundeId:42,fahrzeugId:12,status:'fakturiert',datum:'2025-12-31',zeiterfassung:[
    {start:'2026-03-02T07:00:00Z',stop:'2026-03-02T08:30:00Z'}]};
  const bill={id:4,auftragId:15,kundeId:42,datum:'2026-03-03',status:'ausstehend',subtotal:350.95,
    total:379.40,bezahlt:25,mwstBetrag:28.45,snapshot:{auftrag:{id:15,fahrzeugId:12},garage:{name:'Garage A'}},
    positionen:[
      {typ:'arbeit',beschreibung:'Kleiner Service',preis:175,menge:1.5,rabatt:10,zwischensumme:236.25},
      {typ:'material',beschreibung:'Filter',preis:55,menge:2,rabatt:5,zwischensumme:104.50},
      {typ:'diverses',beschreibung:'Gebühren',zwischensumme:10.20}]};
  const db={kunden:[{id:42}],fahrzeuge:[{id:12,kundeId:42,vin:'TESTVIN'}],auftraege:[job],rechnungen:[bill]};
  const cost={job:15,rate:62.50,material:70.25,external:10,hours:null};
  const costs=new Map([[15,cost]]);
  const run=(overrides={})=>structuredClone(build({db,costs,today:'2026-03-03',from:'2026-03-01',to:'2026-03-03',
    garage:'g',admin:true,billsReady:true,costsReady:true,...overrides}));
  return {run,bill,job,cost,db,costs};
}

test('Nettoerlös folgt dem Belegdatum bis heute und ignoriert Zahlungen, Steuern und Stornos',()=>{
  const {db,bill,run}=fixture();
  let n=40;
  function add(datum,subtotal,extra){
    n++;
    db.rechnungen.push({id:n,auftragId:n,datum,subtotal,status:'bezahlt',...extra});
  }
  add('2026-03-03',1.11,{status:'mahnung'});
  add('2026-03-02','5.29');
  add('2026-01-01',99.95);
  add('2025-12-31',5);
  add('2026-03-04',99);
  add('2026-02-29',55);
  add('2026-03-03',777,{geloescht:true});
  add('2026-03-03',555,{status:'offerte'});
  add('2026-03-03',444,{status:'storniert',auftragId:bill.auftragId});
  const data=run({to:'2026-03-31'});
  assert.deepEqual(data.day,{count:2,net:35206,missing:0});
  assert.deepEqual(data.month,{count:3,net:35735,missing:0});
  assert.deepEqual(data.year,{count:4,net:45730,missing:0});
  assert.equal(data.period.net,35735);
  assert.equal(data.undated,1);
  assert.equal(run({from:'2025-12-01',to:'2025-12-31'}).period.net,500);
  assert.equal(run({from:'2025-12-01',to:'2025-12-30'}).period.net,0);
});

test('Kalkulation bleibt unverändert bei späteren Änderungen der Auftragspositionen',()=>{
  const {job,db,costs,run}=fixture();
  job.positionen=[{typ:'arbeit',beschreibung:'Andere Arbeit',menge:7,preis:999}];
  const before=structuredClone({db,costs});
  const p=run().period;
  assert.deepEqual(p.services,[{label:'Kleiner Service',count:1,net:35095,margin:17695}]);
  assert.equal(p.coveredNet,35095);
  assert.equal(p.margin,17695);
  assert.equal(p.covered,1);
  assert.equal(p.materialNet,10450);
  assert.equal(p.materialMargin,3425);
  assert.equal(p.materialCovered,1);
  assert.deepEqual({db,costs},before);
});

test('Fehlende Zeit schliesst einen Beitrag aus, ohne bekannte Materialmargen zu verlieren',()=>{
  const {job,cost,costs,run}=fixture();
  job.zeiterfassung=[];
  assert.equal(run().period.margin,null);
  assert.deepEqual(run().period.needsCosts,[15]);
  assert.equal(run().period.materialMargin,3425);
  cost.hours=5;
  assert.equal(run().period.margin,-4180);
  cost.hours=0;
  assert.equal(run().period.margin,27070);
  job.zeiterfassung=[{start:'2026-03-03T07:00:00Z'}];
  assert.equal(run().period.margin,null);
  job.zeiterfassung=[];
  cost.external=null;
  assert.equal(run().period.margin,null);
  costs.clear();
  assert.equal(run().period.materialMargin,null);
  assert.deepEqual(run().period.needsCosts,[15]);
});

test('Übernahmen ohne Typ oder mit inkonsistenten Beträgen liefern keine angebliche Materialmarge',()=>{
  const {bill,run}=fixture();
  delete bill.positionen[1].zwischensumme;
  assert.equal(run().period.materialMargin,3425);
  bill.positionen[1].zwischensumme=110;
  assert.equal(run().period.materialMargin,null);
  bill.positionen[1].zwischensumme=104.50;
  delete bill.positionen[2].typ;
  assert.equal(run().period.materialMargin,null);
  assert.equal(run().period.margin,17695);
  assert.equal(run().period.services[0].label,'Ohne eindeutige Arbeitsposition');
});

test('Gleich benannte Leistungen werden zusammengefasst und Sammelaufträge nur einmal gewertet',()=>{
  const {db,job,bill,costs,cost,run}=fixture();
  for(const id of [16,17]){
    db.auftraege.push({...job,id});
    const copy={...structuredClone(bill),id,auftragId:id,snapshot:undefined};
    copy.positionen[0].beschreibung=' kleiner   service ';
    if(id===17)Object.assign(copy.positionen[2],{typ:'arbeit',beschreibung:'Diagnose'});
    db.rechnungen.push(copy);
    costs.set(id,{...cost,job:id});
  }
  const p=run().period;
  assert.deepEqual(p.services,[
    {label:'Kleiner Service',count:2,net:70190,margin:35390},
    {label:'Mehrere Leistungen',count:1,net:35095,margin:17695}]);
  assert.equal(p.services.reduce((n,r)=>n+r.margin,0),p.margin);
  assert.equal(p.services.reduce((n,r)=>n+r.net,0),p.coveredNet);
});

test('Keine Doppelzählung bei Mehrfachbelegen oder ungeklärter Zuordnung',()=>{
  for(const patch of [{id:22,datum:'2025-12-15'},{auftragId:30}]){
    const {db,bill,run}=fixture();
    db.rechnungen.push({...bill,...patch});
    const result=run().period;
    assert.equal(result.net,null);
    assert.equal(result.margin,null);
    assert.equal(result.unclear,result.count);
  }
  for(const patch of [{kundeId:14},{snapshot:{auftrag:{id:9}}},{snapshot:{fahrzeug:{id:888}}}]){
    const {bill,run}=fixture();
    Object.assign(bill,patch);
    assert.equal(run().period.margin,null);
    assert.equal(run().period.net,35095);
    assert.equal(run().period.unclear,1);
  }
  const {job,db,run}=fixture();
  db.auftraege.push({...job});
  assert.equal(run().period.materialMargin,null);
});

test('Geänderte Fahrzeugzuordnung erlaubt keine Verbindung mit den internen Auftragskosten',()=>{
  const {bill,run,db}=fixture();
  bill.snapshot.fahrzeug={vin:'ANDERE'};
  assert.equal(run().period.margin,null);
  bill.snapshot.fahrzeug.vin='testvin';
  assert.equal(run().period.margin,17695);
  db.fahrzeuge[0].kundeId=4444;
  assert.equal(run().period.margin,null);
  db.fahrzeuge[0].kundeId=42;
  db.kunden[0].garageId='fremd';
  assert.equal(run().period.margin,null);
  assert.equal(run().period.unclear,1);
});

test('Kostenlos abgegebenes Material bleibt bei bekanntem Einkauf als negativer Beitrag sichtbar',()=>{
  const {bill,run}=fixture();
  Object.assign(bill.positionen[1],{rabatt:100,zwischensumme:0});
  bill.subtotal=246.45;
  const p=run().period;
  assert.equal(p.materialNet,0);
  assert.equal(p.materialCovered,1);
  assert.equal(p.materialMargin,-7025);
  assert.equal(p.margin,7245);
});

test('Keine Anzeige bei ausstehendem Rechnungsabgleich oder falschem Mandanten',()=>{
  const {job,bill,cost,run}=fixture();
  for(const patch of [{billsReady:false},{garage:null},{admin:false},{admin:'true'},{today:'2026-02-30'},
    {from:'2026-03-04'},{db:{garage_id:'other',rechnungen:[],auftraege:[]}}])assert.equal(run(patch),null);
  assert.equal(run({costsReady:false}).period.net,35095);
  assert.equal(run({costsReady:false}).period.materialMargin,null);
  assert.deepEqual(run({costsReady:false}).period.needsCosts,[]);
  cost.garage='foreign';
  assert.equal(run().period.margin,null);
  delete cost.garage;
  job.garageId='foreign';
  assert.equal(run().period.margin,null);
  bill.garage_id='foreign';
  assert.equal(run().period.count,0);
});

test('Bei unvollständigen Belegen ist nur der bekannte Teil auswertbar',()=>{
  const {bill,db,run}=fixture();
  for(const value of [false,undefined,null,'',{},-10,4.001,'NaN',Number.POSITIVE_INFINITY]){
    bill.subtotal=value;
    assert.deepEqual(run().month,{count:1,net:null,missing:1});
    assert.equal(run().period.margin,null);
  }
  db.rechnungen.push({id:99,auftragId:1,datum:bill.datum,status:'bezahlt',subtotal:'12.25'});
  assert.deepEqual(run().month,{count:2,net:1225,missing:1});
});

test('Altbelege nutzen betrag als Nettowert, niemals das Bruttototal',()=>{
  const {bill,run}=fixture();
  const before=run();
  bill.betrag=bill.subtotal;
  delete bill.subtotal;
  assert.deepEqual(run(),before);
  assert.equal(bill.subtotal,undefined);
  delete bill.betrag;
  assert.equal(run().period.net,null);
  assert.equal(run().period.margin,null);
});

test('Leeres Fahrzeugfeld im Beleg entspricht einem Auftrag ohne Fahrzeug',()=>{
  const {bill,job,run}=fixture();
  delete job.fahrzeugId;
  bill.snapshot.auftrag.fahrzeugId='';
  bill.snapshot.fahrzeug=null;
  assert.equal(run().period.margin,17695);
  job.fahrzeugId=12;
  assert.equal(run().period.margin,null);
});

test('Fremde Leistungsbezeichnungen und künftige automatische Arbeitszeiten bleiben ausgeschlossen',()=>{
  const {job,bill,run}=fixture();
  bill.positionen[0].garageId='other';
  bill.positionen[0].beschreibung='FREMD';
  assert.equal(run().period.services.length,0);
  assert.equal(run().period.margin,null);
  delete bill.positionen[0].garageId;
  job.zeiterfassung.push({start:'2099-03-02T08:00:00Z',stop:'2099-03-02T11:00:00Z'});
  assert.equal(run().period.margin,null);
});
