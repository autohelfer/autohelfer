const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
function section(a,b){
  const first=html.indexOf(a),last=html.indexOf(b,first);
  assert.ok(first>0&&last>first,a);return html.slice(first,last);
}
const {build,bmSet}=vm.runInNewContext([
  section('function getSchweizFeiertage(','// ============================================================'),
  section('function maAnstellungen(','function maZeitenPruefen('),
  section('function wpPositiveHours(','function wpCapacity('),
  section('function ahKundenauftrag(','function ahKundeBenachrichtigt('),
  section('function ahQuestions(','function ahBlockRelease('),
  section('function mechIstArbeitsauftrag(','function mechStartklar('),
  section('function mechIstPausiert(','function mechPauseText('),
  section('function mechHatLaufendeSession(','function mechStartTimerUhr('),
  section('function bmPart(','function bmRemoveLine('),
  section('function bmDate(','function bmCheck('),
  section('// G4-WORK-START','// G4-WORK-END'),
  '({build:g4Work.build,bmSet})'
].join('\n'));
const today='2026-12-18',monday='2026-12-21',tuesday='2026-12-22';
const job=(id,extra={})=>({id,kundeId:1,fahrzeugId:2,status:'geplant',datum:today,geplantH:'1,5',...extra});
function fixture(jobs=[],extra={}){
  const owner={id:1,vorname:'Alex',nachname:'Muster'};
  const car={id:2,kundeId:1,vin:'VL100',marke:'Testauto',modell:'Eins'};
  const plan={tage:{1:8,2:8,3:8,4:8,5:8,6:0},produktivitaet:75};
  const staff=[{id:1,vorname:'Kim',nachname:'Test'}];
  const db={kunden:[owner],fahrzeuge:[car],auftraege:jobs};
  const input={db,today,garage:'g',now:'07:15',admin:true,capacityReady:true,plans:{'Kim Test':plan},staff,...extra};
  const run=(change={})=>structuredClone(build({...input,...change}));
  return {input,staff,plan,owner,car,db,run};
}
const find=(d,kind)=>[...d.urgent,...d.workshop,...d.future].find(x=>x.kind===kind);

test('Tagesplan ist lesend, geschäftsleitungs- und garagengebunden. Keine Querzuordnung bei doppelten IDs oder falschem Halter',()=>{
  const {input,db,run,car,owner}=fixture([job(3),job(4,{garage_id:'fremd'}),job(5,{typ:'intern'}),job(6,{schnellinfo:{name:'Privat'}})]);
  for(const change of [{admin:'true'},{admin:false},{garage:null},{db:{...db,garageId:'fremd'}},{today:'2026-02-29'}])
    assert.equal(run(change),null);
  const before=structuredClone(input);
  assert.deepEqual(find(run(),'today').items.map(i=>i.job),[3]);
  assert.ok(find(run(),'review'));assert.doesNotMatch(JSON.stringify(run()),/Privat/);
  assert.deepEqual(input,before);
  for(const change of [{kunden:[owner,{...owner}]},{fahrzeuge:[car,{...car,id:12}]},{auftraege:[job(3),job(3)]},
    {fahrzeuge:[{...car,garage:'andere'}]},{auftraege:[job(7,{kundeId:4})]},
    {auftraege:[job(7,{material:[{garageId:'andere',beschreibung:'Ausblenden',bestellStatus:'offen'}]})]}]){
    const d=run({db:{...db,...change}});
    assert.equal(find(d,'today').items.length,0);assert.ok(find(d,'review'));
    assert.doesNotMatch(JSON.stringify(d),/Testauto|Alex|Ausblenden/);
  }
});

test('Fristen, Wartekunden, Abnahme und Rückfragen, ohne erledigte Übergaben, stornierte Arbeiten und Offerten',()=>{
  const {run}=fixture([
    job(1,{abholung:'07:10'}),job(2,{abholung:'07:20'}),job(3,{datum:'2026-12-17',abholDatum:monday}),
    job(4,{status:'fertig'}),job(5,{status:'freigegeben'}),job(6,{status:'erledigt',abgeholtAm:'2026-12-18T06:00:00Z'}),
    job(7,{datum:'2026-12-17'}),job(8,{status:'offerte'}),job(9,{status:'storniert'}),
    job(10,{wartekunde:true,werkstattFragen:[{id:'a',status:'offen'}]})
  ]);
  const result=run();
  assert.deepEqual(find(result,'deadline').items.map(x=>x.job),[7,1,2,10]);
  assert.match(find(result,'deadline').text,/2 Rückstände/);
  assert.match(find(run({now:'07:20'}),'deadline').text,/3 Rückstände/);
  assert.equal(find(result,'acceptance').items[0].job,4);
  assert.equal(find(result,'questions').items[0].job,10);
  assert.match(find(result,'today').items.find(i=>i.job===5).detail,/Abholbereit/);
  assert.equal(find(result,'today').items.length,6);
  assert.equal(find(fixture([]).run(),'deadline'),undefined);
  assert.equal(find(fixture([job(1,{abholDatum:today})]).run(),'deadline'),undefined);
});

test('Teilestatus nur bei belegtem Bestellstand. Überholte Logistik und eingetroffene Teile werden nicht als fehlend gemeldet',()=>{
  const part={beschreibung:'Bremsscheiben',menge:2};
  const a=job(1,{material:[part]});
  const {run}=fixture([a]);
  assert.equal(find(run(),'parts'),undefined);
  bmSet(a,'material',0,'bestellt','Test','2026-12-17');
  assert.match(find(run(),'parts').items[0].detail,/Lieferung überfällig/);
  part.menge=4;
  assert.equal(find(run(),'parts'),undefined);
  bmSet(a,'material',0,'eingetroffen');
  assert.equal(find(run(),'parts'),undefined);
  a.datum=monday;
  bmSet(a,'material',0,'offen');
  assert.equal(find(run(),'parts').level,'attention');
  bmSet(a,'material',0,'bestellt','Test','2026-12-19');
  assert.equal(find(run(),'parts'),undefined);
});

test('Wochenplan zieht interne Arbeiten und Teilabsenzen ab, zählt Mehrtagesaufträge nur einmal und beachtet Feiertage',()=>{
  const {run,staff,plan}=fixture([job(1,{datum:monday,abholDatum:tuesday}),job(2,{datum:tuesday,geplantH:1,typ:'intern'}),
    job(3,{datum:tuesday,status:'offerte'}),job(4,{datum:monday,garageId:'fremd'})]);
  staff[0].abwesenheiten=[{von:monday,bis:monday,stunden:2},{von:'2026-12-23',bis:'2026-12-23'}];
  const d=find(run(),'nextWeek');
  assert.deepEqual(d.items.map(i=>i.date),[monday,tuesday,'2026-12-24']);
  assert.equal(d.free,14);
  assert.equal(find(run({today:'2026-12-20'}),'nextWeek').free,14);
  assert.equal(find(run({today:'2026-12-20'}),'capacity'),undefined);
  assert.equal(find(run({today:'2026-12-27'}),'nextWeek').free,24);
  assert.equal(find(run({today:'2026-12-28'}),'nextWeek').items[0].date,'2027-01-04');
  staff[0].anstellungen=[{austritt:monday},{eintritt:'2026-12-24'}];
  assert.equal(find(run(),'nextWeek').free,9);
  assert.equal(find(run(),'nextWeek').level,'attention');
  plan.produktivitaet=120;
  assert.equal(find(run(),'nextWeek').free,null);
});

test('Bei fehlenden Planzeiten und unklarem Personalbestand werden keine freien Stunden versprochen',()=>{
  const {run,staff}=fixture([job(1,{datum:monday,geplantH:''})]);
  assert.equal(find(run(),'nextWeek').free,null);
  assert.match(find(run(),'nextWeek').text,/fehlen Planzeiten/);
  const db={kunden:[],fahrzeuge:[],auftraege:[]};
  for(const change of [{staff:[]},{plans:{}},{capacityReady:false},{staff:[...staff,{...staff[0]}]},
    {staff:[{...staff[0],abwesenheiten:[{von:monday}]}]}])assert.equal(find(run({db,...change}),'nextWeek').free,null);
});

test('Service und MFK unterscheiden Erinnerungen und tatsächlich geplante Termine, vermeiden Doppeltermine und alte Halterdaten',()=>{
  const {run,db,car}=fixture([]);
  car.naechsterService=monday;
  const details={2:{naechsteMfk:'2027-01-17'}};
  const read=()=>run({details});
  assert.equal(find(read(),'service').candidates,1);
  assert.equal(find(read(),'mfk').candidates,1);
  assert.equal(find(read(),'mfk').planned,0);
  details[2].naechsteMfk='2027-01-18';
  assert.equal(find(read(),'mfk').candidates,0);
  details[2].naechsteMfk=tuesday;
  car.besitzHistory=[{kundeId:8,bis:'2026-12-15'},{kundeId:1}];
  assert.equal(find(read(),'mfk').candidates,0);
  details[2].kundeId=1;
  assert.equal(find(read(),'mfk').candidates,1);
  details[2].naechsterService=tuesday;
  assert.equal(find(read(),'service').candidates,0);
  delete details[2].naechsterService;
  db.auftraege=[job(1,{datum:monday,beschreibung:'Reifenservice'})];
  assert.equal(find(read(),'service').planned,0);
  assert.equal(find(read(),'service').candidates,0);
  for(const text of ['Service und Reifenwechsel','Reifenwechsel & Service','Service + Reifenwechsel']){
    db.auftraege[0].beschreibung=text;
    assert.equal(find(read(),'service').planned,1);
  }
  db.auftraege[0].beschreibung='Jahresservice';
  db.auftraege[0].mfkDatum=tuesday;
  for(const kind of ['mfk','service']){
    const result=find(read(),kind);
    assert.equal(result.planned,1);assert.equal(result.candidates,0);
    assert.equal(result.items[0].job,1);
  }
  db.auftraege=[job(2,{datum:today,status:'erledigt',beschreibung:'Service'})];
  car.naechsterService=today;
  assert.equal(find(read(),'service').candidates,0);
  car.besitzHistory.push({kundeId:2});
  assert.equal(find(read(),'mfk').candidates,0);
});
