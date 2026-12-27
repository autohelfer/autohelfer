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
  section('function stWindows(','function stSlotList('),
  section('function mechIstArbeitsauftrag(','function mechStartklar('),
  section('function wpHours(','function wpBalance('),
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
  section('function rlGueltigerTag(','function rlMounted('),
  section('function ahQuestions(','function ahStillChecking('),
  read('lib/gap-slots.js'),
  'return globalThis.ahGapSlots;'
].join('\n'));
const day='2026-12-28',name='Team Eins',other='Team Zwei';
const plan=()=>({tage:{1:8.5,2:8.5,3:8.5,4:8.5,5:8.5,6:8.5},produktivitaet:100});
const worker={vorname:'Team',nachname:'Eins',rolle:'Mechaniker'};
const service={customerId:3,vehicleId:6,minutes:120,kind:'service',title:'Service'};
const visit=(id,ankunft,geplantH,extra={})=>({id,mechanikerName:name,datum:day,status:'geplant',ankunft,geplantH,fahrzeugId:id+30,...extra});
function context(jobs=[],second=false){
  const staff=[{...worker}],plans={[name]:plan()};
  if(second){staff.push({...worker,nachname:'Zwei'});plans[other]=plan();}
  const db={auftraege:jobs,kunden:[{id:3}],fahrzeuge:[{id:6,kundeId:3}]};
  const sync={admin:true,now:'2026-12-27T23:30:00Z',outbox:[]};
  const shared={ready:true,checkLocal:()=>false},net={onLine:true};
  const api=load({},db,staff,plans,sync,shared,net);
  return {api,staff,plans,db,sync,shared,net,today:()=>api.list().filter(s=>s.day===day)};
}

test('Freie Zeit über Mittag oder bei verschiedenen Mechanikern bleibt getrennt',()=>{
  const c=context([visit(1,'07:30',3.5),visit(2,'14.00',3),visit(3,'08:30',7.5,{mechanikerName:other})],true);
  const before=structuredClone(c.db),slots=c.today();
  assert.deepEqual(slots.map(s=>[s.staff,s.start,s.end,s.minutes]),[
    [other,'07:30','08:30',60],[name,'11:00','12:00',60],[name,'13:00','14:00',60]]);
  for(const s of slots)assert.equal(c.api.fits(s,service),false);
  assert.deepEqual(c.db,before);
});

test('Schweizer Tagesgrenze, nächste Viertelstunde, Feiertage, Wochenende und exakt 14 Kalendertage',()=>{
  const c=context();
  const slots=c.api.list();
  assert.equal(slots[0].day,day);
  assert.deepEqual([...new Set(slots.map(s=>s.day))],['2026-12-28','2026-12-29','2026-12-30',
    '2026-12-31','2027-01-04','2027-01-05','2027-01-06','2027-01-07','2027-01-08']);
  c.sync.now='2026-12-28T08:02:00Z';
  assert.equal(c.today()[0].start,'09:15');
  c.sync.now='2026-12-28T11:22:00Z';
  assert.equal(c.today()[0].start,'13:00');
  c.sync.now='2026-12-28T15:55:00Z';
  assert.equal(c.today().length,0);
});

test('Teilzeit und Produktivität begrenzen jedes Angebot, der Nachmittag bleibt eine Alternative',()=>{
  const c=context();
  c.plans[name].produktivitaet=20;
  assert.deepEqual(c.today().map(s=>[s.start,s.end,s.minutes]),[['07:30','09:00',90],['13:00','14:30',90]]);
});

test('Teilabsenz, fehlende Zuteilung und unklare Pläne verhindern einen ungesicherten Vorschlag',()=>{
  for(const alter of [
    c=>delete c.plans[name], c=>c.staff.push({...worker}),c=>c.staff[0].austritt='2026-12-26',
    c=>c.staff[0].rolle='Büro',c=>c.staff[0].abwesenheiten=[{von:day,bis:day,stunden:2}],
    c=>c.staff[0].abwesenheiten=[{von:day,bis:day}],c=>c.plans[name].tage[1]=0,
    c=>c.db.auftraege.push(visit(1,'07:30',0)),c=>c.db.auftraege.push(visit(1,'',1)),
    c=>c.db.auftraege.push(visit(1,'07:30',1,{mechanikerName:''})),
    c=>c.db.auftraege.push(visit(1,'07:30',1,{mechanikerName:'Unbekannt'})),
    c=>c.net.onLine=false,c=>c.sync.admin=false,c=>c.shared.ready=false,
    c=>c.sync.outbox.push({}),c=>c.shared.checkLocal=k=>k==='capacity'
  ]){
    const c=context();alter(c);
    assert.equal(c.today().length,0,String(alter));
  }
});

test('Dreistündige Absage ergibt genau die vergrösserte Lücke am richtigen Tag und bei der richtigen Person',()=>{
  const cancelled=visit(2,'13:00',3);
  const c=context([visit(1,'07:30',4.5),cancelled,visit(3,'16:00',1)],true);
  assert.equal(c.api.freed(cancelled,c.today()),null);
  c.db.auftraege.splice(1,1);
  const slots=c.today(),s=c.api.freed(cancelled,slots);
  assert.deepEqual(s,{start:'13:00',end:'16:00',day,minutes:180,staff:name});
  assert.equal(c.api.fits(s,service),true);
  assert.equal(c.api.freed({...cancelled,ankunft:''},slots),null);
  assert.equal(c.api.freed({...cancelled,mechanikerName:''},slots),null);
  assert.equal(c.api.freed({...cancelled,abholDatum:'2026-12-29'},slots),null);
  c.db.auftraege.push(visit(4,'15:30',.5));
  assert.equal(c.api.fits(s,service),false);
  assert.equal(c.api.freed(cancelled,c.today()),null);
});

test('Termine und Zuordnung am Fahrzeug, bestehender Auftrag, Ersatzwagen und nachträgliche Änderungen',()=>{
  const quote={id:9,kundeId:3,fahrzeugId:6,status:'offerte',datum:day,geplantH:2};
  const c=context([quote]),s=c.today()[0];
  const candidate={...service,kind:'quote',order:quote};
  assert.ok(c.api.fits(s,candidate));
  for(const change of [{ersatzwagen:true},{mechanikerName:other},{geloescht:true},{status:'storniert'},{status:'offen'}]){
    const copy={...quote,...change};c.db.auftraege[0]=copy;
    assert.equal(c.api.fits(s,{...candidate,order:copy}),false);
  }
  Object.assign(quote,{status:'offen',datum:''});c.db.auftraege[0]=quote;
  assert.ok(c.api.fits(s,candidate));
  assert.equal(c.api.fits(s,{...candidate,order:{...quote}}),false);
  c.db.fahrzeuge[0].kundeId=4;
  assert.equal(c.api.fits(s,candidate),false);
  c.db.fahrzeuge[0].kundeId=3;
  c.db.auftraege.push(visit(10,'14:00',1,{fahrzeugId:6}));
  assert.equal(c.api.fits(s,service),false);
});

test('Montiermaschine ist geteilt, während der Belegung bleibt ein Service möglich',()=>{
  const c=context([visit(2,'07:30',2,{mechanikerName:other,beschreibung:'Reifenmontage'})],true);
  const s=c.today()[0],fits=c.api.matcher();
  assert.ok(fits(s,service));
  assert.equal(fits(s,{...service,kind:'tire'}),false);
  assert.ok(fits(c.today()[1],{...service,kind:'tire'}));
  const q={id:9,kundeId:3,fahrzeugId:6,status:'offerte',reifenOfferte:'abc',geplantH:2};
  c.db.auftraege.push(q);
  assert.equal(c.api.fits(s,{...service,kind:'quote',order:q}),false);
});

test('Mehrtageseinsatz über frühere Plannamen sperrt nur die betroffene Person und ihr Gerät',()=>{
  const c=context([visit(4,'07:30',1,{datum:'2026-12-24',abholDatum:'2026-12-30',
    mechanikerName:'Früher',beschreibung:'Reifenmontage'})],true);
  c.staff[0].planNamen=['Früher'];
  const slots=c.today();
  assert.ok(slots.length&&slots.every(s=>s.staff===other));
  assert.ok(c.api.fits(slots[0],service));
  assert.equal(c.api.fits(slots[0],{...service,kind:'tire'}),false);
});

test('Fremd markierte Mitarbeitende, Pläne und Absenzen niemals für eine Lücke verwenden',()=>{
  for(const change of [
    c=>c.staff[0].garage_id='fremd',c=>c.plans[name].garageId='fremd',
    c=>c.staff[0].abwesenheiten=[{garage:'fremd',von:'2026-12-24',bis:'2026-12-25'}],
    c=>c.staff[0].status='inaktiv',c=>c.staff[0].geloescht=true,c=>c.shared.unreviewed=true,
    c=>c.staff[0].abwesenheiten={}
  ]){
    const c=context();change(c);
    assert.deepEqual(c.today(),[],String(change));
  }
});

test('Ein Suchlauf endet bei einem Wechsel der Garage, der Rolle oder der Revision',()=>{
  for(const change of [c=>c.sync.garage='neu',c=>c.sync.admin=false,c=>c.sync.revision=4,c=>c.sync.epoch=2]){
    const c=context(),slot=c.today()[0],fits=c.api.matcher();
    assert.ok(fits(slot,service));
    change(c);
    assert.equal(fits(slot,service),false,String(change));
  }
});
