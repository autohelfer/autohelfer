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
const {dnaControl,dnaFinance,g4Fin}=vm.runInNewContext([
  section('function fmtNr(','function validateFields('),
  section('function posZwischensumme(','// ── Mahnwesen:'),
  section('function ahKundenauftrag(','function ahAbholbereit('),
  section('function ahJobLines(','function ahBlockRelease('),
  section('function mechIstArbeitsauftrag(','function mechStartklar('),
  section('function mechIstPausiert(','function mechPauseText('),
  section('function mechCalcGesamtzeit(','// ---- Timer-Uhr'),
  section('function bmPart(','function bmSet('),
  section('function rlGueltigerTag(','function rlBewertung('),
  section('function calc(a,cost,bill){','  function result(a,inputs=costs.')+'const ahCost={calc};',
  section('// AH-FIT-START','// AH-FIT-END'),
  section('function ahPartDeclined(','function ahPartOmitted('),
  section('// DNA-CONTROL-START','// DNA-CONTROL-END'),
  section('// DNA-FINANCE-START','// DNA-FINANCE-END'),
  section('// G4-FIN-START','// G4-FIN-END'),
  '({dnaControl,dnaFinance,g4Fin})'
].join('\n'),{ahSyncNow:()=>Date.parse('2026-12-20T12:00:00Z')});

function fixture(){
  const a={id:2,kundeId:1,fahrzeugId:5,datum:'2026-12-01',status:'fakturiert',
    positionen:[{typ:'arbeit',beschreibung:'Service',menge:1,preis:200}]};
  const b={id:15,auftragId:2,kundeId:1,datum:'2026-12-02',status:'mahnung',mahnstufe:3,bezahlt:45.10,
    subtotal:200,total:216.20,positionen:structuredClone(a.positionen),
    snapshot:{auftrag:{id:2,fahrzeugId:5},firma:{zahlungsfrist_tage:10,mahnung3_gebuehr:40},fahrzeug:{vin:'XYZ'}}};
  const db={auftraege:[a],rechnungen:[b],kunden:[{id:1}],fahrzeuge:[{id:5,kundeId:1,vin:'XYZ'}]};
  const costs=new Map([[2,{job:2,material:40,external:20,hours:1,rate:180}]]);
  function run(extra={}){
    const basic={db,garage:'g',today:'2026-12-20',admin:true,billsReady:true,costsReady:true,paymentDays:30};
    const ctx={...basic,...extra};
    const control=dnaControl.build({...ctx,rate:200,approvals:extra.approvals===undefined?[]:extra.approvals});
    const finance=dnaFinance.build({...ctx,from:ctx.today.slice(0,7)+'-01',to:ctx.today,costs});
    const before=structuredClone({db,control,finance});
    const rows=structuredClone(g4Fin.build({...ctx,control,finance,...extra}));
    assert.deepEqual(structuredClone({db,control,finance}),before);
    return rows;
  }
  const card=(key,extra)=>run(extra).find(x=>x.kind===key);
  return {db,a,b,costs,run,card};
}
test('Kein Finanzbriefing ohne Admin und zugehörige Garage. Offener Rechnungsabgleich sperrt alle Zahlen',()=>{
  const {run,db}=fixture();
  for(const extra of [{admin:false},{admin:1},{garage:''},{today:'2026-02-30'}])assert.deepEqual(run(extra),[]);
  const pending=run({billsReady:false});
  assert.deepEqual(pending.map(x=>x.kind),['pending']);
  assert.doesNotMatch(JSON.stringify(pending),/CHF|Service/);
  db.garage_id='andere';
  assert.deepEqual(run(),[]);
});
test('Restbeträge nach Teilzahlung einschliesslich MwSt., überfälliger Anteil ohne Mahngebühren oder Doppelzählung',()=>{
  const {db,run}=fixture();
  db.rechnungen.push({id:16,kundeId:1,datum:'2026-11-20',betrag:'100.00',mwstBetrag:8.10,status:'ausstehend'},
    {id:17,kundeId:1,datum:'2026-11-01',total:111,status:'bezahlt'},
    {id:18,kundeId:1,datum:'2026-11-01',total:222,status:'storniert'},
    {id:19,kundeId:1,datum:'2026-11-01',total:333,status:'ausstehend',geloescht:true});
  const rows=run(),r=rows[0];
  assert.equal(r.kind,'late');
  assert.equal(r.level,'urgent');
  assert.match(r.text,/CHF 171\.10 überfällig von CHF 279\.20 offen/);
  assert.match(r.detail,/ohne Mahngebühren/);
  assert.deepEqual(r.items.map(x=>x.bill),[15,16]);
  assert.match(r.items[1].detail,/Fällig am 20\.12\.2026/);
  assert.ok(!rows.some(x=>x.kind==='open'||x.kind==='unbilled'));
});
test('Bei Fälligkeit heute, unklarer Zahlungsfrist und Datumswechsel nicht voreilig mahnen',()=>{
  const {card,b}=fixture();
  assert.equal(card('open',{today:'2026-12-12'}).level,'normal');
  assert.equal(card('late',{today:'2026-12-13'}).level,'urgent');
  b.snapshot.firma.zahlungsfrist_tage='zehn';
  const open=card('open');
  assert.equal(open.level,'attention');
  assert.match(open.items[0].detail,/Frist|frist/);
  assert.match(open.text,/171\.10/);
  b.bezahlt='17x';
  assert.equal(card('open').items.length,0);
});
test('Fremde Garage, widersprüchliche Belege und doppelte Zuordnungen erzeugen keinen Betrag oder Rechnungssprung',()=>{
  for(const mutate of [
    ({db,b})=>db.rechnungen.push({...b,id:24}),({db,b})=>db.rechnungen.push({...b,auftragId:undefined}),
    ({b})=>b.snapshot.kunde={id:8},({b})=>b.snapshot.auftrag.id=9,({b})=>b.snapshot.fahrzeug.vin='ALT',
    ({b})=>b.garageId='fremd',({b})=>b.snapshot.firma.garage_id='fremd',({db})=>db.fahrzeuge[0].kundeId=9,
    ({b})=>b.datum='2026-12-21',({b})=>b.datum='2026-11-31',({a})=>a.geloescht=true,({a})=>a.typ='intern'
  ]){
    const f=fixture();mutate(f);
    const result=f.run();
    assert.ok(!result.some(r=>r.kind==='late'||r.items.some(i=>i.bill)));
    assert.doesNotMatch(JSON.stringify(result),/171\.10/);
  }
});
test('Prüfbares Verrechnungspotenzial netto, keine Offerte, kein Garantiefall und keine Rechnung doppelt',()=>{
  const {db,a,card}=fixture();
  db.auftraege.push({...a,id:3,status:'erledigt',positionen:[{beschreibung:'Filter',menge:2,preis:25,rabatt:10}]},
    {...a,id:4,status:'freigegeben',beschreibung:'Kulanz'},{...a,id:5,status:'offerte'},{...a,id:6,status:'fertig'},
    {...a,id:7,status:'erledigt',garage:'fremd'});
  const current=card('unbilled');
  assert.match(current.text,/CHF 45\.00 netto aus 1 von 2 Aufträgen/);
  assert.deepEqual(current.items.map(x=>x.job),[3]);
  for(const approvals of [null,[{job:3,state:'pending'}]]){
    const pending=card('unbilled',{approvals});
    assert.doesNotMatch(pending.text,/CHF/);
    assert.deepEqual(pending.items,[]);
  }
  db.rechnungen.push({id:34,status:'ausstehend',auftragId:3,kundeId:1,datum:a.datum,total:48.65});
  assert.deepEqual(card('unbilled').items,[]);
});
test('Deckungsbeitrag nach Leistungsgruppe mit Kostenabgleich, fehlenden Kosten und Differenzen',()=>{
  const {a,costs,card}=fixture();
  const result=card('margin');
  assert.equal(result.level,'attention');
  assert.match(result.text,/Service · CHF -40\.00 Deckungsbeitrag/);
  assert.match(result.detail,/1 von 1/);
  a.positionen[0].preis=180;
  assert.match(card('margin').items[0].detail,/Nettobetrag/);
  const partial=card('margin',{costsReady:false});
  assert.doesNotMatch(JSON.stringify(partial),/CHF/);
  costs.clear();
  const missing=card('margin');
  assert.match(missing.text,/offen/);
  assert.match(missing.detail,/0 von 1/);
  assert.equal(missing.items[0].job,2);
  assert.match(missing.items[0].detail,/Kosten/);
});
test('Schwächste Gruppe öffnet nur zugehörige Aufträge. Verfügbare Einzelwerte nie als Gesamtverlust ausgeben',()=>{
  const {db,a,b,costs,card}=fixture();
  const positionen=[{typ:'arbeit',beschreibung:'Bremsen',menge:3,preis:200}];
  db.auftraege.push({...a,id:3,positionen});
  db.rechnungen.push({...b,id:16,auftragId:3,snapshot:{auftrag:{id:3}},subtotal:600,total:648.60,positionen});
  costs.set(3,{...costs.get(2),job:3});
  const result=card('margin');
  assert.deepEqual(result.items.map(x=>x.job),[2]);
  assert.match(result.text,/Service · CHF -40\.00/);
  assert.match(result.detail,/Schwächste Leistungsgruppe/);
  assert.doesNotMatch(result.text,/Gesamt|Verlust/);
  b.snapshot.firma.garage_id='andere';
  assert.doesNotMatch(JSON.stringify(card('margin')),/Service|-40\.00/);
});

test('40 · Chefbriefing zählt nicht montierte Teile nicht zum offenen Umsatz',()=>{
  const {a,db,card}=fixture();
  a.status='freigegeben';db.rechnungen=[];
  a.material=[{beschreibung:'Licht',menge:1,preis:100}];
  a.teileEinbau={'material:0':{status:'nicht_verbaut',ref:[2,1,5,'material',0,null,null,'','Licht','',1]}};
  assert.equal(card('unbilled').items[0].cents,20000);
  a.teileEinbau['material:0'].status='verbaut';
  assert.equal(card('unbilled').items[0].cents,30000);
});
