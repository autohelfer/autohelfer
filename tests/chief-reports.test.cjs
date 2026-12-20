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
const {reports,finance}=vm.runInNewContext([
  "const ahSyncNow=()=>Date.parse('2027-12-31T23:00:00Z');",
  section('function posZwischensumme(','function roundRp('),
  section('function ahJobLines(','// Werkstattfragen'),
  section('function mechCalcGesamtzeit(','// ---- Timer-Uhr'),
  section('function calc(a,cost,bill){','  function result(a,inputs=costs.')+'const ahCost={calc};',
  section('function getSchweizFeiertage(','// ============================================================'),
  section('function maAnstellungen(','function maZeitenPruefen('),
  section('function wpPositiveHours(','function wpCapacity('),
  section('// DNA-CAPACITY-START','// DNA-CAPACITY-END'),
  section('// DNA-FINANCE-START','// DNA-FINANCE-END'),
  section('// G4-REPORTS-START','// G4-REPORTS-END'),
  '({reports:g4Reports,finance:dnaFinance.build})'
].join('\n'));

function fixture(today='2026-12-20'){
  const db={kunden:[{id:41,nachname:'Intern'}],fahrzeuge:[{id:9,kundeId:41}],auftraege:[],rechnungen:[]};
  const costs=new Map();
  const staff=[{id:1,vorname:'Kim',nachname:'Probe'}];
  const plans={'Kim Probe':{tage:{1:8,2:8,3:8,4:8,5:8,6:0},produktivitaet:75}};
  function bill(datum,subtotal,overrides={}){
    const id=db.auftraege.length+1;
    db.auftraege.push({id,datum,kundeId:41,fahrzeugId:9,status:'fakturiert',geplantH:3,zeiterfassung:[]});
    db.rechnungen.push({id,auftragId:id,kundeId:41,datum,status:'bezahlt',subtotal,total:subtotal*1.081,
      positionen:[{typ:'material',beschreibung:'Filter',zwischensumme:subtotal}],...overrides});
    costs.set(id,{job:id,hours:1,rate:60,material:30,external:10});
  }
  const input={db,today,garage:'test',admin:true,billsReady:true,capacityReady:true,plans,staff};
  const calc=(from,to)=>finance({...input,from,to,costsReady:true,costs});
  const run=(range=reports.current(today),opts={})=>structuredClone(reports.build({...input,finance:calc,range,...opts}));
  return {db,costs,bill,run,staff,plans};
}

test('Freitagsbericht bleibt bis Donnerstag verfügbar. Der laufende Freitag zählt erst nach Tageswechsel zum Vergleich',()=>{
  const fri=reports.periods('2027-01-01').week;
  assert.equal(fri.weekday,5);
  assert.equal(fri.from,'2026-12-28');
  assert.equal(fri.to,'2027-01-01');
  assert.equal(fri.interim,true);
  assert.equal(fri.compareTo,'2026-12-31');
  assert.equal(fri.previousFrom,'2026-12-21');
  assert.equal(fri.previousTo,'2026-12-24');
  for(const today of ['2027-01-02','2027-01-03','2027-01-04','2027-01-07']){
    const closed=reports.periods(today).week;
    assert.equal(closed.from,fri.from);
    assert.equal(closed.to,fri.to);
    assert.equal(closed.interim,false);
    assert.equal(closed.compareTo,fri.to);
    assert.equal(closed.previousTo,'2026-12-25');
  }
  assert.equal(reports.periods('2027-01-08').week.to,'2027-01-08');
  for(const [today,friday] of [['2026-03-29','2026-03-27'],['2026-10-25','2026-10-23']]){
    assert.equal(reports.periods(today).week.to,friday);
    assert.equal(reports.weekday(today),7);
  }
});

test('Letzter Monatstag, Jahreswechsel, Februar und unterschiedlich lange Monate liefern klare Vergleichsgrenzen',()=>{
  const month=reports.periods('2024-02-29').month;
  assert.equal(month.from,'2024-02-01');
  assert.equal(month.interim,true);
  assert.equal(month.previousTo,'2024-01-28');
  const closed=reports.periods('2024-03-01').month;
  assert.equal(closed.to,'2024-02-29');
  assert.equal(closed.previousFrom,'2024-01-01');
  assert.equal(closed.previousTo,'2024-01-31');
  const end=reports.current('2026-03-31');
  assert.equal(end.compareTo,'2026-03-28');
  assert.equal(end.previousTo,'2026-02-28');
  const jan=reports.current('2027-01-01');
  assert.equal(jan.previousTo,null);
  assert.equal(jan.compareTo,null);
  assert.equal(reports.periods('2027-01-01').month.to,'2026-12-31');
  assert.equal(reports.current('2026-02-29'),null);
});

test('Monatsvergleich umfasst gleich viele abgeschlossene Tage. Der aktuelle Umsatz enthält heute, jedoch keine Stornos oder künftigen Rechnungen',()=>{
  const {bill,run}=fixture();
  bill('2026-11-19',100);
  bill('2026-11-20',999);
  bill('2026-12-19',241.65,{status:'ausstehend'});
  bill('2026-12-20',80);
  bill('2026-12-20',888,{status:'storniert'});
  bill('2026-12-21',999);
  const x=run();
  assert.equal(x.net,32165);
  assert.equal(x.previousNet,10000);
  assert.equal(x.comparableNet,24165);
  assert.equal(x.delta,14165);
  assert.equal(x.count,2);
  assert.match(x.summary,/141.65 mehr/);
  assert.match(x.notes[0],/Zwischenstand/);
  assert.equal(x.margin,12165);
  assert.match(x.lines.find(l=>l.label==='Materialmarge').value,/261.65/);
});

test('Wochenauswertung zeigt getrennte Werte für Planzeit, Schweizer Stempelzeit und Deckungsbeitrag',()=>{
  const {db,costs,staff,plans,bill,run}=fixture();
  bill('2026-12-11',200);
  bill('2026-12-14',50);
  db.auftraege[1].zeiterfassung=[{mechanikerId:1,start:'2026-12-13T22:00:00Z',stop:'2026-12-14T01:00:00Z'}];
  const before=structuredClone({db,costs,staff,plans});
  const x=run(reports.periods('2026-12-20').week);
  assert.equal(x.net,5000);
  assert.equal(x.delta,-15000);
  assert.equal(x.margin,-5000);
  assert.match(x.summary,/150.00 weniger/);
  assert.match(x.notes.join(' '),/direkten Kosten/);
  assert.equal(x.lines.find(l=>l.label==='Geplante Auslastung').value,'10 %');
  assert.equal(x.lines.find(l=>l.label==='Gestempelte Kundenzeit').value,'2 h');
  assert.doesNotMatch(JSON.stringify(x),/Kim|Probe|Intern|Filter/);
  assert.deepEqual({db,costs,staff,plans},before);
});

test('Fehlende Kosten, Beträge, Pläne oder unklare Daten verursachen keinen Vergleich mit erfundenen Nullwerten',()=>{
  const {bill,costs,db,run}=fixture();
  bill('2026-12-14',350);
  bill('2026-12-15',150);
  costs.delete(2);
  const x=run(undefined,{capacityReady:false});
  assert.equal(x.margin,null);
  assert.equal(x.delta,null);
  assert.equal(x.net,50000);
  assert.match(x.lines.find(l=>l.label==='Deckungsbeitrag').detail,/Teilbetrag CHF 250.00/);
  assert.equal(x.lines.find(l=>l.label==='Geplante Auslastung').value,'Offen');
  bill('2026-11-15',200);
  db.rechnungen[1].subtotal='?';
  assert.equal(run().net,null);
  assert.equal(run().delta,null);
  db.rechnungen[1].datum='2026-02-29';
  assert.equal(run().delta,null);
  const pending=run(undefined,{billsReady:false,finance:()=>assert.fail('Finanzdaten gesperrt')});
  assert.equal(pending.net,null);
  assert.equal(pending.count,null);
  assert.match(pending.notes.join(' '),/Rechnungsabgleich/);
});

test('Rollen, Garage und gültiger Zeitraum werden vor dem Abgleich geprüft',()=>{
  const {bill,db,run}=fixture();
  const blocked={finance:()=>assert.fail('Zugriff auf Finanzdaten')};
  for(const patch of [{admin:false},{admin:'true'},{garage:null},{db:{...db,garageId:'andere'}},{today:'2026-02-29'}]){
    assert.equal(run(undefined,{...blocked,...patch}),null);
  }
  assert.equal(run({...reports.current('2026-12-20'),to:'2027-01-01'},blocked),null);
  bill('2026-12-18',900,{garage_id:'fremd'});
  db.auftraege[0].garageId='fremd';
  assert.equal(run().count,0);
  assert.equal(run().net,0);
  assert.equal(run().delta,null);
});
