const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
function part(start,end){
  const a=html.indexOf(start),b=html.indexOf(end,a);
  assert.ok(a>0&&b>a,start);
  return html.slice(a,b);
}
const {build,adjust,evaluate}=vm.runInNewContext([
  part('function getSchweizFeiertage(','// ============================================================'),
  part('function maAnstellungen(','function maZeitenPruefen('),
  part('function wpPositiveHours(','function wpCapacity('),
  part('// L5-HISTORY-START','// L5-HISTORY-END'),
  part('// L5-PLAN-START','// L5-PLAN-END'),
  '({...l5Plan,evaluate:l5History.evaluate})'
].join('\n'));

const dates=['2026-11-02','2026-11-09','2026-11-16','2026-11-23','2026-11-30'];
const future='2026-12-21';
function job(d,id,stop='13:00'){
  return {id,datum:d,kundeId:1,status:'fakturiert',geplantH:'4,0',abholung:'14:00',abgeholtAm:d+'T17:00:00Z',
    zeiterfassung:[{start:d+'T07:00:00Z',stop:d+'T'+stop+':00Z',mechanikerId:'1',mechanikerName:'Alex Muster'}]};
}
const next={id:100,datum:future,kundeId:1,geplantH:4,status:'geplant'};
function input(){
  return {garage:'g',admin:true,today:'2026-12-20',capacityReady:true,
    staff:[{id:1,vorname:'Alex',nachname:'Muster'}],plans:{'Alex Muster':{tage:{1:8,2:8,3:8,4:8,5:8,6:0},produktivitaet:75}},
    db:{garageId:'g',auftraege:[...dates.map((d,i)=>job(d,i+1)),{...next}]}};
}
const run=i=>structuredClone(build(i));

test('Prognosen für Montage lernen aus abgeschlossenen Tagen, mit Stundenfaktor, aktueller Nettokapazität und Quellen',()=>{
  const i=input(),before=structuredClone(i),d=run(i);
  assert.deepEqual(i,before);
  assert.equal(d.actuals.length,5);
  assert.equal(d.forecasts.length,1);
  assert.deepEqual(d.actuals[0],{kind:'plan',date:dates[0],value:100,target:dates[0]});
  const p=d.forecasts[0],card=d.cards.find(c=>c.id===p.group);
  assert.deepEqual([p.kind,p.target,p.due,p.value,p.n],['plan',future,future,100,5]);
  assert.equal(card.date,future);
  assert.equal(card.sources.length,5);
  assert.match(card.text,/100 %/);
  assert.match(card.detail,/1.50/);
  assert.ok(d.cards.find(c=>c.title.includes('Engpass')));
  assert.doesNotMatch(JSON.stringify(d),/Alex|Muster/);
  i.staff[0].abwesenheiten=[{von:future,bis:future,stunden:2}];
  assert.equal(run(i).forecasts[0].value,133.3);
  i.staff[0].abwesenheiten[0].stunden=8;
  assert.equal(run(i).forecasts.length,0);
});

test('Erst nach dem Tagesabschluss wird eine Auslastung zum Istwert, ohne laufende oder unklare Zeiten',()=>{
  const i=input();
  i.db.auftraege[5]=job(future,100,'12:00');
  assert.equal(run(i).actuals.length,5);
  i.today=future;
  assert.equal(run(i).actuals.length,5);
  assert.equal(run(i).forecasts.length,0);
  i.today='2026-12-22';
  const d=run(i);
  assert.deepEqual(d.actuals.at(-1),{kind:'plan',target:future,value:83.3,date:future});
  i.db.auftraege[5].zeiterfassung[0].stop=null;
  assert.equal(run(i).actuals.length,5);
});

test('Zu wenig vergleichbare Tage, Fehler beim Plan oder fremde Daten sperren die Prognose',()=>{
  const variants=[
    i=>i.admin=false,i=>i.admin='true',i=>i.db.garage_id='fremd',i=>i.db.garage={id:'fremd'},i=>i.garage='',i=>i.today='2026-02-30',
    i=>i.capacityReady=false,i=>i.staff=[],i=>i.staff.push({...i.staff[0]}),i=>i.staff[0].garageId='fremd',
    i=>i.staff[0].abwesenheiten=[{von:dates[0]}],i=>i.staff[0].anstellungen=[{eintritt:dates[1]}],
    i=>i.plans={},i=>i.plans['Alex Muster'].garage='fremd',i=>i.plans['Alex Muster'].produktivitaet=130,
    i=>i.db.auftraege.shift(),i=>i.db.auftraege[0].garage_id='fremd',i=>i.db.auftraege[0].status='storniert',
    i=>i.db.auftraege[0].status='offerte',i=>i.db.auftraege[0].geloescht=true,i=>i.db.auftraege[0].geplantH=null,
    i=>i.db.auftraege[0].id=2,i=>i.db.auftraege[0].geplantH=0.000001,i=>i.db.auftraege[1].zeiterfassung[0].garageId='x',
    i=>i.db.auftraege[0].zeiterfassung[0].mechanikerId='andere',i=>i.db.auftraege[1].abholDatum=dates[2],
    i=>i.db.auftraege[0].zeiterfassung[0].stop=dates[0]+'T23:01:00Z',
    i=>i.db.auftraege.push(job(dates[0],33)),i=>i.db.auftraege[5].datum='2026-12-22',
    i=>i.db.auftraege[5].datum='2026-12-25',i=>i.db.auftraege[5].datum='2027-01-11',
    i=>i.db.auftraege[5].geplantH=null
  ];
  for(const change of variants){
    const source=input();
    change(source);
    const result=run(source);
    assert.equal(result.forecasts.length,0,String(change));
  }
  const empty=run({...input(),admin:false});
  assert.deepEqual(empty,{cards:[],notes:[],actuals:[],forecasts:[]});
});

test('Nur dokumentierte verspätete Werkstattfreigaben zählen, Abholungen und Sommerzeit werden korrekt unterschieden',()=>{
  const i=input(),rows=i.db.auftraege.slice(0,5);
  const delay=()=>run(i).cards.find(c=>c.title.includes('Freigabe'));
  assert.equal(delay(),undefined);
  for(const j of rows)j.freigegebenAt=j.datum+'T13:00:00Z';
  assert.equal(delay(),undefined);
  for(const j of rows.slice(0,3))j.freigegebenAt=j.datum+'T13:05:00Z';
  assert.match(delay().text,/3 von 5/);
  assert.match(delay().sources[0],/14:05/);
  rows[1].freigegebenAt='2026-12-21T12:00:00Z';
  assert.equal(delay(),undefined);
  i.db.auftraege=['2026-06-01','2026-06-08','2026-06-15','2026-06-22','2026-06-29'].map((d,id)=>({
    ...job(d,id+1,'12:00'),freigegebenAt:d+'T12:15:00Z'}));
  assert.match(delay().sources[0],/14:15/);
});

test('Saisonmuster über mehrere Jahre, eigene Vergleichstage und keine erfundene Saison nach einem einzigen Quartal',()=>{
  const i=input(),other=['2026-06-01','2026-06-08','2026-06-15','2026-06-22','2026-06-29'];
  i.db.auftraege.push(...other.map((d,k)=>job(d,20+k,'10:00')));
  const season=d=>d.cards.find(c=>c.title.includes('Saisonmuster'));
  assert.equal(season(run(i)),undefined);
  i.db.auftraege.push(job('2025-12-01',42));
  const d=run(i),s=season(d);
  assert.equal(s.n,6);
  assert.match(s.text,/4\. Quartal.*100 %.*50 %/);
  assert.equal(d.forecasts[0].n,6);
  assert.equal(d.forecasts[0].value,100);
  assert.ok(d.cards.every(c=>c.sources.length<=5&&c.n>=5));
  i.db.auftraege.push({...next,id:101,datum:'2026-12-28'});
  const second=run(i);
  assert.equal(second.forecasts.length,2);
  assert.ok(second.forecasts.every(p=>second.cards.some(c=>c.id===p.group)));
  assert.equal(new Set(second.cards.map(c=>c.id)).size,second.cards.length);
});

test('Der Kalender lernt aus früheren Abweichungen und trennt die heutige Schätzung von der ursprünglichen',()=>{
  const i=input(),d=run(i),card=d.cards.find(c=>c.date===future),copy=structuredClone(card);
  const forecasts=dates.map(date=>({...d.forecasts[0],target:date,due:date,value:80}));
  const record=evaluate({...i,today:'2026-10-30',forecasts,actuals:[]}).body;
  const report=evaluate({...i,record,forecasts:d.forecasts,actuals:d.actuals});
  assert.equal(report.rows[0].value,110);
  const revised=adjust(card,report.rows,i.today);
  assert.match(revised.text,/110 %/);
  assert.match(revised.detail,/mit 5 Vergleichsergebnissen/);
  assert.doesNotMatch(revised.detail,/erste Schätzung/);
  assert.deepEqual(card,copy);
  i.db.auftraege.at(-1).geplantH=3;
  const current=run(i).cards.find(c=>c.date===future);
  const update=adjust(current,report.rows,i.today);
  assert.match(update.text,/85 %/);
  assert.match(update.detail,/erste Schätzung/);
  assert.equal(report.rows[0].value,110);
});
