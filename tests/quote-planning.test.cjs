const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const html=read('index.html');
function section(start,end){
  const i=html.indexOf(start),j=html.indexOf(end,i);
  assert.ok(i>=0&&j>i,start);
  return html.slice(i,j);
}
// Produktive Zeit-, Kapazitäts-, Material- und Konfliktprüfungen ohne Browser.
const load=new Function('globalThis','db','staff','plans','AH_SYNC','ahShared','navigator',[
  'const loadMitarbeiter=()=>staff,loadMechKap=()=>plans,ahSyncNow=()=>Date.parse(AH_SYNC.now);',
  'const CURRENT_PROFILE={aktiv:true},_mechMode=false,ahSettings={manager:()=>AH_SYNC.admin};',
  section('function fuocoCapacity(','function planWarning('),
  section('// L6-DELAY-START','// L6-DELAY-END'),
  section('function stWindows(','function stSlotList('),
  section('function mechIstArbeitsauftrag(','function mechStartklar('),
  section('function formatDateDE(','function formatDateLong('),
  section('function calIsoDate(','function calGetKW('),
  section('function getSchweizFeiertage(','function loadMechKap('),
  section('function mechKapDefault(','function mechKapNettoH('),
  section('function calJobsAmTag(','function calAnlegenErlaubt('),
  section('function maAnstellungen(','function maZeitenPruefen('),
  section('function maAbsenzenAm(','function maZeile('),
  section('function wpPositiveHours(','function calAuftragsStand('),
  section('function rlTirePlan(','function rlMountParts('),
  section('function rlNextWorkday(','function rlSetIdentity('),
  section('function rlArrival(','function rlOfferSetMatch('),
  section('function ahQuestions(','function ahStillChecking('),
  section('function bmPart(','function bmSet('),
  section('function bmDate(','function bmCheck('),
  section('const ahMPCore=','// Ende ahMPCore'),
  section('const ahMPEdit=','  function mount(container,plan,work)')+'return {suggest};})();',
  read('lib/quote-planning.js'),
  'return {...globalThis.ahQuotePlan,ahMPCore};'
].join('\n'));
const monday='2026-12-28';
const name='Test Eins';
const worker={vorname:'Test',nachname:'Eins',rolle:'Mechaniker'};
const plan={tage:{1:8.5,2:8.5,3:8.5,4:8.5,5:8.5},produktivitaet:100};
const part={beschreibung:'Testteil',menge:1,bestellStatus:'eingetroffen'};
const work={typ:'arbeit',beschreibung:'Licht einstellen',menge:1};
const visit=(id,ankunft,geplantH,extra={})=>({
  id,ankunft,geplantH,status:'geplant',datum:monday,mechanikerName:name,fahrzeugId:id+100,...extra
});
function context(fields={},jobs=[]){
  const quote={id:1,kundeId:2,fahrzeugId:3,status:'offerte',datum:'2026-12-18',positionen:[work],geplantH:1.5,...fields};
  const db={auftraege:[quote,...jobs],kunden:[{id:2}],fahrzeuge:[{id:3,kundeId:2}]};
  const staff=[{...worker}],plans={[name]:structuredClone(plan)};
  const sync={now:'2026-12-24T11:00:00Z',admin:true,outbox:[]};
  const shared={ready:true,checkLocal:()=>false};
  const net={onLine:true};
  const api=load({},db,staff,plans,sync,shared,net);
  return {check:()=>api.suggest(quote),api,db,quote,staff,plans,sync,shared,net};
}
test('Drei Stunden echte Lücke am ersten Arbeitstag nach Weihnachten, ohne Reservierung',()=>{
  const c=context({},[visit(5,'07:30',4.25),visit(6,'13.00',0.5),visit(7,'16:30',0.5)]);
  const before=structuredClone(c.db);
  assert.deepEqual(c.check(),{slot:{day:monday,start:'13:30',minutes:180,need:90,staff:name},material:'Nur Arbeit offeriert',reason:''});
  assert.deepEqual(c.db,before);
  c.db.auftraege.push(visit(8,'13:30',2));
  assert.equal(c.check().slot.day,'2026-12-29');
});
test('Schweizer Tagesgrenze, Teilabwesenheit, Ferien, Anstellung und Pausen',()=>{
  const c=context({wartekunde:true},[visit(5,'07:30',4,{datum:'2026-12-31'})]);
  c.sync.now='2026-12-27T23:05:00Z';
  c.staff[0].abwesenheiten=[{typ:'krank',von:'2026-12-29',bis:'2026-12-29',stunden:1},
    {typ:'ferien',von:'2026-12-30',bis:'2026-12-30'}];
  assert.equal(c.check().slot.day,'2026-12-31');
  assert.equal(c.check().slot.start,'13:00');
  c.staff[0].austritt='2026-12-30';
  assert.equal(c.check().slot,null);
});
test('Unklare Einsätze, blockiertes Fahrzeug und fehlende Nettokapazität lassen keinen vermeintlich freien Termin zu',()=>{
  for(const job of [visit(9,'',1),visit(9,'07:30',0),visit(9,'07:30',1,{mechanikerName:''}),
    visit(9,'07:30',1,{fahrzeugId:3}),visit(9,'07:30',7.25)]){
    assert.equal(context({},[job]).check().slot.day,'2026-12-29');
  }
  const days=visit(9,'07:30',1,{datum:'2026-12-24',abholDatum:'2026-12-29',internFahrzeugId:3});
  assert.equal(context({},[days]).check().slot.day,'2026-12-30');
  const c=context();
  c.plans[name].produktivitaet=20;
  assert.equal(c.check().slot.minutes,102);
  c.plans[name].produktivitaet=10;
  assert.equal(c.check().slot,null);
});
test('Die gemeinsame Reifenmaschine bleibt während einer anderen Montage gesperrt',()=>{
  const c=context({reifenOfferte:'test',mechanikerName:name,material:[part]},
    [visit(6,'07:30',2,{mechanikerName:'Test Zwei',beschreibung:'Reifenmontage'})]);
  c.staff.push({...worker,nachname:'Zwei'});
  c.plans['Test Zwei']=plan;
  assert.equal(c.check().slot.start,'09:30');
  assert.equal(c.check().slot.staff,name);
});
test('Erst nach der letzten erwarteten Lieferung, auch bei manueller Bestellung',()=>{
  const order=eta=>({...part,bestellStatus:'bestellt',lieferDatum:eta});
  const c=context({material:[order('2026-12-29'),order(monday),part]});
  assert.match(c.check().material,/29\.12\.2026/);
  assert.equal(c.check().slot.day,'2026-12-30');
  const item={name:'Weitere Position',qty:1,days:2};
  item.order={eta:monday,ref:c.api.ahMPCore.itemRef(c.quote,item)};
  c.quote.material=[];
  c.quote.materialPlan={mode:'plan',items:[item]};
  assert.equal(c.check().slot.day,'2026-12-29');
  item.order.ref='veraltet';
  assert.equal(c.check().slot,null);
  delete item.order;
  item.stock=true;
  assert.equal(c.check().slot.day,monday);
});
test('Keine Zusage bei offenen, verspäteten oder unklaren Teilen, selbst bei freiem Kalender',()=>{
  for(const material of [[{...part,bestellStatus:'offen'}],[{...part,bestellStatus:'bestellt'}],
    [{...part,bestellStatus:'bestellt',lieferDatum:'2026-12-21'}],[{...part,bestellStatus:'retoure'}]]){
    assert.equal(context({material}).check().slot,null);
  }
  for(const fields of [{beschreibung:'Grosser Service'},{materialPlan:{mode:'diagnosis'}},{reifenOfferte:'test'},
    {material:[part],teileLogistik:{'material:0':{ref:'alt'}}}]){
    assert.equal(context(fields).check().slot,null);
  }
});
test('Nur aktuelle gespeicherte Offerten mit eindeutiger Zuordnung und Planzeit',()=>{
  for(const fields of [{geplantH:0},{geplantH:9},{ersatzwagen:true},{mfkDatum:monday},{geloescht:true},
    {status:'geplant'},{mechanikerName:'Test Unbekannt'},{schnellinfo:'Gast'}]){
    const result=context(fields).check();
    assert.ok(!result.slot&&result.reason);
  }
  for(const invalidate of [
    c=>c.sync.admin=false,c=>c.sync.outbox.push({}),c=>c.sync.conflict=true,c=>c.net.onLine=false,
    c=>c.shared.ready=false,c=>c.shared.busy=true,c=>c.shared.checkLocal=k=>k==='capacity',
    c=>c.db.fahrzeuge[0].kundeId=77,c=>c.db.auftraege.pop(),c=>c.staff.push({...worker}),
    c=>c.staff.pop(),c=>delete c.plans[name]
  ]){
    const c=context();
    invalidate(c);
    assert.equal(c.check().slot,null);
  }
});
test('Mehrtageseinsatz bindet nur die betroffene Person einschliesslich früherer Plannamen',()=>{
  const c=context({},[visit(11,'07:30',2,{datum:'2026-12-24',abholDatum:monday,mechanikerName:'Test Alt'})]);
  c.staff[0].planNamen=['Test Alt'];
  c.staff.push({...worker,nachname:'Zwei'});
  c.plans['Test Zwei']=plan;
  assert.equal(c.check().slot.day,monday);
  assert.equal(c.check().slot.staff,'Test Zwei');
  c.quote.mechanikerName=name;
  assert.equal(c.check().slot.day,'2026-12-29');
});
test('Uneindeutige oder unvollständige Altdaten dürfen keinen Vorschlag auslösen',()=>{
  for(const fields of [{material:[part,{...part,beschreibung:''}]},{material:[{...part,menge:0}]},
    {materialPlan:{mode:'plan',items:[null]}},{positionen:[null]},{geplantH:true}]){
    assert.equal(context(fields).check().slot,null);
  }
});

test('W-05 · Offertenvorschlag nutzt freie Zeit nach der Diagnose und schützt dasselbe Fahrzeug',()=>{
  const a=visit(52,'07:30',4,{abholDatum:'2026-12-30',einsatzplan:[
    {tag:monday,beginn:'07:30',minuten:90},{tag:'2026-12-30',beginn:'08:00',minuten:150}]});
  const c=context({},[a]);
  assert.equal(c.check().slot.day,monday);
  assert.equal(c.check().slot.start,'09:00');
  a.fahrzeugId=3;
  assert.equal(c.check().slot.day,'2026-12-31');
});

test('W-06 · Offerte nutzt dieselbe Aufgabe und das persönliche Zeitfenster',()=>{
  const c=context();
  c.staff[0].rolle='Büro und Verkauf';
  assert.equal(c.check().slot,null);
  Object.assign(c.plans[name],{einsatzbereich:'werkstatt',werkstattzeiten:{1:{von:'14:15',bis:'16:00'}}});
  assert.deepEqual(c.check().slot,{day:monday,start:'14:15',minutes:105,need:90,staff:name});
  c.plans[name].werkstattzeiten[1]='frei';
  assert.equal(c.check().slot.day,'2026-12-29');
  c.plans[name].einsatzbereich='ohne';
  assert.equal(c.check().slot,null);
});
