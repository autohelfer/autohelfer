const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const html=read('index.html');
function section(start,end){
  const i=html.indexOf(start),j=html.indexOf(end,i);
  assert.ok(i>=0&&j>i,start);
  return html.slice(i,j);
}
const today='2026-12-28',slot={day:today,minutes:180};
const dest='41790000000';
const load=new Function('globalThis','db','ctx','ahQuoteCore',[
  'const AH_SYNC=ctx.sync,CURRENT_PROFILE={aktiv:true},_mechMode=false;',
  'const ahSettings={manager:()=>ctx.admin,tireTimes:()=>ctx.times},ahSales={allowed:()=>ctx.admin,contact:k=>({wa:k.mobile})};',
  'const isoDate=()=>ctx.today,rlGueltigerTag=d=>!!ahQuoteCore.day(d),FZ_DETAIL_STORAGE="",ahStorage={getItem:()=>JSON.stringify(ctx.details)};',
  'const ahApproval={preview:()=>ctx.preview,basis:()=>ctx.basis},ahCost={checkInputs:()=>ctx.inputs},ahVatDefault=()=>8.1;',
  'const ahSyncEqual=(a,b)=>JSON.stringify(a)===JSON.stringify(b),rvCurrent=()=>ctx.tyres,rvContactState=()=>ctx.tyreState;',
  section('function fzServiceStand(','function loadFzDetail('),
  section('function formatDateDE(','function formatDateLong('),
  section('function stTireOwner(','function rlMountParts('),
  section('function stTireCalc(','function stTireStock('),
  section('function mechIstArbeitsauftrag(','function mechStartklar('),
  section('function ahQuestions(','function ahStillChecking('),
  section('function getSchweizFeiertage(','function loadMechKap('),
  section('function wpPositiveHours(','function wpPersonHours('),
  section('function tmMounting(','function tmWindow('),
  section('function bmPart(','function bmSet('),
  section('function bmDate(','function bmCheck('),
  section('const ahMPCore=','// Ende ahMPCore'),
  section('const ahMPEdit=','  function mount(container,plan,work)')+'return {suggest};})();',
  read('lib/quote-planning.js'),'const ahQuotePlan=globalThis.ahQuotePlan;',
  read('lib/gap-matches.js'),'return globalThis.ahGapMatches;'
].join('\n'));

function setup(){
  const k={id:1,mobile:dest},f={id:2,kundeId:1,vin:'V1'};
  const db={kunden:[k],fahrzeuge:[f],auftraege:[]};
  const profile={},profiles={'a:1':{data:profile}};
  const ctx={today,sync:{garage:'G',phase:'ready',outbox:[]},admin:true,tyreState:{},details:{},
    tyres:[],times:{wheel:30,tyre:45,stock:15,balance:15,valid:true},
    preview:{total:108.10,net:100},basis:{kundeId:1},inputs:{material:2000,labour:4000,external:1000}};
  const contacts={day:today,proposals:[],dues:[],consents:[]},quotes={garage:'G',items:[],settings:{}};
  const data={contacts,quotes,profiles};
  const api=load({},db,ctx,require('../lib/quote-followup-core.js'));
  const collect=()=>api.collect(today,data);
  const match=(s=slot)=>api.rank(collect(),s);
  function service(){
    contacts.dues.push({id:'d1',customer:1,vehicle:2,topic:'service',state:'date',due:today});
    contacts.consents.push({customer:1,channel:'wa',state:'ok',purpose:'appointment_invite',dest});
    contacts.proposals.push({id:'t1',purpose:'appointment_invite',topic:'service',due:today,dueId:'d1',
      customer:1,vehicle:2,status:'proposal',current:true,destination:dest,channel:'wa'});
  }
  function offer(){
    const a={id:3,fahrzeugId:2,kundeId:1,status:'offerte',datum:'2026-12-10',geplantH:1.25,
      beschreibung:'Licht einstellen',positionen:[{typ:'arbeit',beschreibung:'Licht einstellen',menge:1,preis:100}]};
    db.auftraege.push(a);
    const item={job:3,customer:1,vehicle:2,sentAt:'2026-12-15T08:00:00Z',amount:10810,basis:ctx.basis,state:'open',contacts:0};
    quotes.items.push(item);
    return {item,a};
  }
  return {ctx,profile,profiles,contacts,quotes,db,f,k,service,offer,collect,match,api};
}

test('Bestätigte und lokal vorgemerkte Services bleiben getrennt. Kein Speichern durch die Auswahl',()=>{
  const x=setup();
  x.f.naechsterService=today;
  assert.equal(x.match()[0].wa,false);
  assert.equal(x.match()[0].phone,true);
  x.service();
  const before=structuredClone(x.db);
  const [c]=x.match();
  assert.equal(c.key,'service:1:2:'+today);
  assert.equal(c.minutes,120);
  assert.ok(c.estimated&&c.check&&!c.review&&c.wa&&c.phone);
  assert.equal(c.proposalId,'t1');
  assert.equal(x.match({...slot,minutes:119}).length,0);
  assert.deepEqual(x.db,before);
  x.contacts.dues[0].state='none';
  assert.deepEqual(x.match(),[]);
});
test('MFK-Vorbereitung erfolgt spätestens am vorgemerkten Tag',()=>{
  const x=setup();
  x.ctx.details[2]={naechsteMfk:'2027-01-05'};
  assert.equal(x.match()[0].kind,'mfk');
  assert.deepEqual(x.match({...slot,day:'2027-01-06'}),[]);
  x.f.naechsteMfk='2027-01-07';
  assert.deepEqual(x.match(),[]);
});
test('Andere Garage, Rollenwechsel, alte Kontakte, Halterwechsel und Dubletten werden abgesichert',()=>{
  for(const change of [
    x=>x.ctx.admin=false,x=>x.ctx.sync.outbox.push({}),x=>x.quotes.garage='Fremd',
    x=>x.contacts.day='2026-12-27',x=>x.f.garageId='Fremd',x=>x.f.besitzHistory=[{kundeId:4}],
    x=>x.db.fahrzeuge.push({...x.f,id:4}),x=>x.db.kunden.push(x.k),x=>x.profile.recallAfter='2027-01-01',
    x=>x.profile.log=[{at:'2026-12-23T13:00:00Z'}],x=>x.ctx.details[2]={kontaktLog:[{datum:'2026-12-27'}]},
    x=>x.contacts.proposals[0].status='claimed',x=>x.contacts.proposals[0].status='suppressed',
    x=>x.db.auftraege.push({id:3,kundeId:1,status:'geplant',fahrzeugId:2}),
    x=>x.db.auftraege.push({id:3,kundeId:1,status:'geplant',schnellinfo:'Gasttermin'})
  ]){
    const x=setup();x.service();change(x);assert.deepEqual(x.match(),[],String(change));
  }
});
test('Kontaktkanäle berücksichtigen STOP und dieselbe Nummer bei anderen Profilen',()=>{
  for(const change of [
    x=>x.profile.wa={state:'stop'},x=>x.contacts.consents[0].state='stop',
    x=>x.profiles['a:44']={data:{wa:{state:'stop',dest:'079 000 00 00'}}}
  ]){
    const x=setup();x.service();change(x);
    assert.deepEqual(x.match(),[]);
  }
  const x=setup();x.service();x.db.kunden.push({id:3,telefon:'+41 79 000 00 00'});
  const [c]=x.match();assert.equal(c.wa,false);assert.equal(c.phone,false);
});
test('Nur fällige versandte oder zugesagte Offerten. Ausreichend Planzeit und vollständige Marge',()=>{
  const x=setup(),{item,a}=x.offer();
  const [c]=x.match();
  assert.ok(c.wa&&!c.estimated&&!c.accepted&&!c.review);
  assert.equal(c.minutes,75);assert.equal(c.margin,30);assert.equal(c.amount,10810);
  assert.ok(!('inputs' in c||'labour' in c||'materialCost' in c));
  assert.equal(c.order,a);
  x.ctx.inputs.labour=null;
  assert.equal(x.match()[0].margin,null);
  item.decision='approved';
  assert.ok(x.match()[0].accepted&&!x.match()[0].wa);
  a.geplantH=4;
  assert.deepEqual(x.match(),[]);
});
test('Eine offene Übergabe, Verschiebung oder Teilfreigabe ergibt keinen neuen Kontaktvorschlag',()=>{
  for(const invalid of [{pending:true},{decision:'partial'},{state:'lost'},{due:'2027-01-07'},
    {state:'won',decision:'declined'},{stale:true},{basis:{}},{customer:7},
    {sentAt:'2026-12-28T10:45:00Z'},{contacts:1,lastAt:'2026-12-27T10:57:00Z'}]){
    const x=setup(),{item}=x.offer();Object.assign(item,invalid);
    assert.deepEqual(x.match(),[],JSON.stringify(invalid));
  }
});
test('Späteste Lieferung entscheidet. Kein Vorschlag am Liefertag. Unklare Materiallage sichtbar markieren',()=>{
  const x=setup(),{a}=x.offer();
  const part={beschreibung:'Probe',menge:1,bestellStatus:'bestellt',lieferDatum:today};
  a.material=[part,{...part,lieferDatum:'2026-12-30'}];
  assert.deepEqual(x.match({...slot,day:'2026-12-30'}),[]);
  const [c]=x.match({...slot,day:'2026-12-31'});
  assert.ok(c.check&&!c.review);
  a.material=[{...part,bestellStatus:'offen'}];
  assert.ok(x.match().every(v=>v.review));
  a.material=[];a.beschreibung='Grosser Service';
  assert.ok(x.match()[0].review);
});
test('Reifen nur mit dokumentiertem Bedarf, Zuordnung und gültigen Zeiten der Garage',()=>{
  const x=setup();
  const tire={r:{id:1,pruefDatum:today},f:x.f,k:x.k,stock:true,key:'t',safe:true,dimensionsReady:true,
    documented:true,axleReady:true,axle:'rear'};
  x.ctx.tyres.push(tire);
  const [c]=x.match();
  assert.equal(c.setId,1);assert.equal(c.minutes,75);
  assert.match(c.reason,/2 hinten/);
  x.ctx.times.tyre=55;assert.equal(x.match()[0].minutes,85);
  x.ctx.tyreState.status={state:'declined'};assert.deepEqual(x.match(),[]);
  x.ctx.tyreState={};tire.documented=false;assert.deepEqual(x.match(),[]);
});
test('Priorität für Zusage, dann geeignete Arbeiten. Sortieren lässt die Eingangsliste unangetastet',()=>{
  const x=setup();x.service();x.offer();
  const candidates=x.collect();
  const q=candidates.find(c=>c.kind==='quote');
  q.accepted=true;
  const before=candidates.slice();
  assert.equal(x.api.rank(candidates,slot)[0],q);
  assert.deepEqual(candidates,before);
});
test('Ein schon umgewandelter Auftrag braucht noch einen Termin, solange keine weitere Buchung vorliegt',()=>{
  const x=setup(),{item,a}=x.offer();
  item.state='won';a.status='offen';a.datum='';
  assert.equal(x.match()[0].accepted,true);
  a.datum='2027-01-04';
  assert.deepEqual(x.match(),[]);
  a.datum='';
  x.db.auftraege.push({id:23,fahrzeugId:2,kundeId:1,status:'geplant',datum:'2027-01-05'});
  assert.deepEqual(x.match(),[]);
});

test('Ein vereinbarter Telefonrückruf ohne Uhrzeit gibt WhatsApp nicht frei',()=>{
  const x=setup(),{item}=x.offer();
  Object.assign(item,{due:'2026-12-21',note:'Telefonisch nicht erreicht.',revision:3});
  const [c]=x.match();
  assert.ok(!c.wa&&c.phone);
  assert.equal(c.quoteRevision,3);
});
