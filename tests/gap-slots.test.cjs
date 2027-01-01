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
  section('function formatDateDE(','function formatDateLong('),
  section('function fuocoCapacity(','function planWarning('),
  section('// L6-DELAY-START','// L6-DELAY-END'),
  section('function stWindows(','function stSlotList('),
  section('function mechHatLaufendeSession(','function mechStartTimerUhr('),
  section('function mechIstPausiert(','function mechPauseText('),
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
  `return {...globalThis.ahGapSlots,wpCapacity,fuocoCapacity,calJobsAmTag,wpEinsatzFehler,sessionKey:l6Delay.sessionKey,forecast:l6Delay.build,
    slots:(form,now)=>stWindows(form,fuocoCapacity(form.datum,null,form.geplantH),
      calJobsAmTag(form.datum),wpCapacity(form.datum),now,6)};`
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

const moment=time=>day+'T'+time+':00+01:00';
function openJob(start='08:00'){
  return visit(11,'08:00',1,{status:'in_arbeit',eingetroffenAm:moment('08:00'),
    zeiterfassung:[{mechanikerId:1,mechanikerName:name,start:moment(start)}]});
}
function quick(c,time,opts={}){
  c.sync.now=moment(time);
  return c.api.slots({datum:day,geplantH:1,status:'geplant',beschreibung:'Test',...opts},{day,time});
}

test('Laufender Überzug sperrt nur die betroffene Person, auch bei nachträglicher Prüfung einer Lücke',()=>{
  const a=openJob(),c=context([],true);
  c.sync.now=moment('09:10');
  const stale=c.today().find(s=>s.staff===name);
  assert.ok(c.api.fits(stale,service));
  c.db.auftraege.push(a);
  assert.equal(c.api.fits(stale,service),false);
  assert.equal(c.today().some(s=>s.staff===name),false);
  assert.equal(quick(c,'09:10').find(s=>s.name).name,other);
  assert.equal(quick(c,'09:10',{mechanikerName:name}).find(s=>s.time==='09:15').reason,'Restzeit klären');
  a.restzeitPlan={am:c.sync.now,session:c.api.sessionKey(a),minuten:30};
  const first=()=>quick(c,'09:10',{mechanikerName:name}).find(s=>s.name);
  assert.equal(first().time,'10:00');
  assert.equal(c.today().find(s=>s.staff===name).start,'10:00');
  assert.equal(quick(c,'09:39',{mechanikerName:name}).find(s=>s.name).time,'10:00');
  assert.equal(quick(c,'09:40',{mechanikerName:name}).some(s=>s.name),false);
  assert.equal(c.today().some(s=>s.staff===name),false);
  for(const minuten of [null,-1,90,'30']){
    a.restzeitPlan.minuten=minuten;
    assert.equal(first(),undefined);
  }
  a.restzeitPlan.minuten=30;
  a.zeiterfassung[0].start=moment('07:55');
  assert.equal(first(),undefined);
  a.datum='2026-12-24';
  assert.equal(first(),undefined);
  a.zeiterfassung[0].stop=moment('09:10');
  assert.equal(first().time,'09:15');
});

test('Echte Startzeit, Mittag, verspätete Folgearbeit und Nettokapazität verschieben freie Zeiten',()=>{
  const a=openJob('08:30'),c=context([a]);
  assert.equal(quick(c,'09:10').find(s=>s.name).time,'09:45');
  a.zeiterfassung[0].start=moment('10:45');
  a.restzeitPlan={am:moment('11:45'),session:c.api.sessionKey(a),minuten:30};
  assert.equal(quick(c,'11:45').find(s=>s.name).time,'13:30');
  assert.equal(quick(c,'13:10').find(s=>s.name).time,'13:30');
  c.db.auftraege.push(visit(12,'13:00',1));
  assert.equal(quick(c,'13:10').find(s=>s.name).time,'14:45');
  c.plans[name].produktivitaet=35;
  assert.equal(quick(c,'13:10').some(s=>s.name),false);
  assert.equal(c.today().length,0);
});

test('Abschluss vor der Mittagspause, am Abend und bei manuell gesetzter Abholzeit',()=>{
  const c=context(),find=(time,opts)=>quick(c,'07:10',opts).find(s=>s.time===time);
  assert.equal(find('08:00').end,'09:10');
  assert.equal(find('08:03',{ankunft:'08:03'}).end,'09:15');
  assert.equal(find('08:03',{ankunft:'08:03',abholung:'09:13'}).name,name);
  assert.equal(find('11:00').end,'13:10');
  assert.equal(find('10:50',{ankunft:'10:50'}).end,'12:00');
  assert.equal(find('11:00',{wartekunde:true}).name,'');
  assert.equal(find('15:50',{ankunft:'15:50'}).end,'17:00');
  assert.equal(find('16:00').pickupDay,'2026-12-29');
  assert.equal(find('16:00').end,'07:40');
  assert.equal(find('16:00',{wartekunde:true}).name,'');
  assert.equal(find('16:00',{abholung:'17:00'}).name,'');
  assert.equal(find('16:00',{ersatzwagen:true}).name,'');
  assert.equal(find('08:00',{abholung:'09:09'}).name,'');
  assert.equal(find('08:00',{abholung:'09:10'}).name,name);
  assert.equal(find('08:00',{estimate:()=>90}).end,'09:40');
  c.db.auftraege.push(visit(13,'07:30',1));
  assert.equal(find('08:30').name,'');
  assert.equal(find('08:45').name,name);
});

test('Übernommene freie Zeiten erzeugen auch bei späterem Arbeitsbeginn keine sofort rote Prognose',()=>{
  for(const jobs of [[],[visit(21,'08:00',1,{eingetroffenAm:moment('08:00')})],[openJob('08:30')]]){
    const c=context(jobs);
    const slots=quick(c,'09:10',{ankunft:'14:03'}).filter(s=>s.name);
    assert.ok(slots.length);
    if(jobs[0]?.id===21)assert.equal(slots[0].time,'10:30');
    for(const s of slots){
      const a=visit(99,s.time,1,{abholung:s.end,abholDatum:s.pickupDay||day});
      const result=c.api.forecast({today:day,minute:550,now:Date.parse(c.sync.now),garage:'test',
        people:[{name,cap:{[day]:{minutes:510},'2026-12-29':{minutes:510}}}],jobs:[...jobs,a].map(a=>({a,planned:60}))}).get(99);
      assert.ok(result&&result.eta,s.time);
      assert.equal(result.eta,(s.pickupDay?'29.12. ':'')+s.end,s.time);
      assert.notEqual(result.level,'red',s.time);
    }
  }
});

test('Abschluss über Nacht prüft Folgetag, Belegung, Feiertage und Schichten vor der Zusage',()=>{
  const c=context(),next='2026-12-29';
  const last=(datum=day)=>quick(c,'07:10',{datum}).find(s=>s.time==='16:00');
  assert.equal(last().pickupDay,next);
  c.db.auftraege.push(visit(21,'07:30',1,{datum:next}));
  assert.equal(last().name,'');
  c.db.auftraege[0].ankunft='07:45';
  assert.ok(last().name);
  c.db.auftraege[0].fahrzeugId=6;
  c.db.auftraege[0].ankunft='07:30';
  c.db.auftraege[0].mechanikerName='Unbekannt';
  assert.equal(last().name,'');
  c.db.auftraege=[];
  c.staff[0].abwesenheiten=[{von:next,bis:next}];
  assert.equal(last().pickupDay,'2026-12-30');
  c.plans[name].tage[6]=0;
  assert.equal(last('2026-12-31').pickupDay,'2027-01-04');
});

const tue='2026-12-29',wed='2026-12-30';
function distributed(extra={}){
  return visit(51,'08:00',6,{abholDatum:wed,abholung:'16:00',
    einsatzplan:[{tag:day,beginn:'08:00',minuten:90,arbeit:'Diagnose'},
      {tag:tue,beginn:'08:00',minuten:210,arbeit:'Reparatur'},
      {tag:wed,beginn:'13:00',minuten:60,arbeit:'Kontrolle'}],...extra});
}

test('W-05 · pausierter Auftrag mit sechs Stunden an drei Tagen, auch am Abholtag nur einmal',()=>{
  const a=distributed({status:'in_arbeit',zeitPause:{start:moment('09:30')}}),c=context([a]);
  const before=structuredClone(a),totals=[];
  for(const [datum,hours] of [[day,1.5],[tue,3.5],[wed,1]]){
    assert.deepEqual(c.api.calJobsAmTag(datum),[a]);
    const row=c.api.fuocoCapacity(datum,null,1)[0];
    assert.equal(row.booked,hours);
    assert.equal(row.movable.length,0);
    assert.equal(c.api.fuocoCapacity(datum,a.id,1)[0].booked,0);
    totals.push(c.api.wpCapacity(datum).booked);
  }
  assert.deepEqual(totals,[1.5,3.5,1]);
  assert.equal(totals.reduce((n,h)=>n+h),6);
  const free=c.api.list().filter(s=>s.day===tue);
  assert.deepEqual(free.map(s=>[s.start,s.end]),[['07:30','08:00'],['11:30','12:00'],['13:00','17:00']]);
  const slots=quick(c,'07:00',{datum:tue,existingEstimate:()=>360});
  assert.equal(slots.find(s=>s.time==='09:00').name,'');
  assert.equal(slots.find(s=>s.name).time,'11:30');
  assert.deepEqual(a,before);
});

test('W-05 · Tag ohne Arbeit gibt Mechaniker frei, das Fahrzeug bleibt in der Garage',()=>{
  const a=distributed({fahrzeugId:6,geplantH:2.5});
  a.einsatzplan.splice(1,1);
  const c=context([a]);
  assert.equal(c.api.calJobsAmTag(tue).length,0);
  assert.equal(c.api.wpCapacity(tue).booked,0);
  const slot=c.api.list().find(s=>s.day===tue);
  assert.equal(slot.start,'07:30');
  assert.equal(c.api.fits(slot,service),false);
  c.db.fahrzeuge.push({id:9,kundeId:3});
  assert.equal(c.api.fits(slot,{...service,vehicleId:9}),true);
  assert.equal(c.api.list().some(s=>s.day===wed&&s.start==='13:00'),false);
});

test('W-05 · fehlende und ungültige Aufteilung erzeugt keine freien Vorschläge',()=>{
  for(const change of [a=>delete a.einsatzplan,a=>a.einsatzplan[1].minuten--,
      a=>a.einsatzplan[0].beginn='07:30',a=>a.einsatzplan[1].beginn='12:15',
      a=>a.einsatzplan[1].tag=day,a=>a.einsatzplan[2].tag='2026-12-31',
      a=>a.abholung='14:09',a=>a.einsatzplan[0].minuten=-1,a=>a.wartekunde=true]){
    const a=distributed({zeitPause:{start:moment('09:00')}});change(a);
    const c=context([a]);
    assert.ok(c.api.wpEinsatzFehler(a));
    assert.equal(c.api.calJobsAmTag(tue).length,1);
    assert.equal(c.api.wpCapacity(day).booked,6);
    assert.equal(c.api.wpCapacity(tue).booked,0);
    assert.equal(c.api.list().some(s=>s.day===tue),false);
    assert.equal(quick(c,'07:00',{datum:tue}).some(s=>s.name),false);
  }
});

test('W-05 · laufende Reparatur zählt nur heutige Stempel, kein zusätzlicher Abschluss am Zwischentag',()=>{
  const stamp=(tag,t)=>tag+'T'+t+':00+01:00';
  const a=distributed({status:'in_arbeit',zeiterfassung:[
    {mechanikerName:name,start:moment('08:00'),stop:moment('09:30')},
    {mechanikerName:name,start:stamp(tue,'08:00')}]});
  const c=context([a]);
  c.sync.now=stamp(tue,'09:00');
  const slots=c.api.slots({datum:tue,geplantH:.25,status:'geplant'},{day:tue,time:'09:00'});
  assert.equal(slots.find(s=>s.name).time,'11:30');
  assert.equal(c.api.list().find(s=>s.day===tue).start,'11:30');
  assert.equal(c.api.wpCapacity(wed).booked,1);
});

test('W-05 · kein Einsatz bei Löschung, Offerte oder Storno, kein doppelter Plan bei der Abholung',()=>{
  for(const fields of [{geloescht:true},{status:'offerte'},{status:'storniert'}]){
    const c=context([distributed(fields)]);
    for(const d of [day,tue,wed])assert.equal(c.api.wpCapacity(d).booked,0);
  }
  const a=distributed({geplantH:3.5});a.einsatzplan=a.einsatzplan.slice(1,2);
  const c=context([a]);
  for(const d of [day,wed]){
    assert.equal(c.api.calJobsAmTag(d).length,1);
    assert.equal(c.api.wpCapacity(d).booked,0);
    assert.equal(c.api.fuocoCapacity(d,null,1)[0].booked,0);
  }
});

test('W-05 · Fertigstellung erst nach dem letzten Einsatz, andere Arbeit passt am Montag noch hinein',()=>{
  const a=distributed(),b=visit(88,'10:00',1,{abholung:'11:30'}),c=context([a,b]);
  const check=()=>c.api.forecast({today:day,minute:450,now:Date.parse(moment('07:30')),garage:'test',
    people:[{name,cap:{[day]:{minutes:400},[tue]:{minutes:400},[wed]:{minutes:400}}}],
    jobs:[{a,planned:360,learned:420},{a:b,planned:60}]});
  assert.equal(check().get(a.id).eta,'30.12. 14:10');
  assert.equal(check().get(b.id).eta,'11:10');
  a.zeitPause={start:moment('07:10')};
  assert.ok(!check().get(a.id)?.eta);
});

test('W-05 · Pause nach einer Stunde blockiert nur die noch offenen 150 Minuten am Dienstag',()=>{
  const a=distributed({status:'in_arbeit',zeitPause:{start:tue+'T09:00:00+01:00'},zeiterfassung:[
    {mechanikerName:name,start:moment('08:00'),stop:moment('09:30')},
    {mechanikerName:name,start:tue+'T08:00:00+01:00',stop:tue+'T09:00:00+01:00'}]});
  const c=context([a]);
  c.sync.now=tue+'T09:00:00+01:00';
  const slots=c.api.slots({datum:tue,geplantH:.25,status:'geplant'},{day:tue,time:'09:00'});
  assert.equal(slots.find(s=>s.name).time,'11:30');
  assert.equal(c.api.list().find(s=>s.day===tue).start,'11:30');
  assert.equal(c.api.wpCapacity(tue).booked,3.5);
});

test('W-05 · Frühere Namen und Maschinenbelegung zählen am Einsatztag, auch nach der Mittagspause',()=>{
  const a=distributed({mechanikerName:'Früher',beschreibung:'Reifenmontage'});
  a.einsatzplan[1].beginn='10:30';
  const c=context([a],true);
  c.staff[0].planNamen=['Früher'];
  assert.equal(c.api.fuocoCapacity(tue,null,0)[0].booked,3.5);
  const slots=c.api.list().filter(s=>s.day===tue&&s.staff===name);
  assert.deepEqual(slots.map(s=>[s.start,s.end]),[['07:30','10:30'],['15:00','17:00']]);
  const free=c.api.list().find(s=>s.day===tue&&s.staff===other&&s.start==='13:00');
  assert.ok(c.api.fits(free,service));
  assert.equal(c.api.fits(free,{...service,kind:'tire'}),false);
});

test('W-06 · Vier Stunden am Vormittag, Abschluss und neue Prüfung bei Änderung',()=>{
  const c=context(),cfg=c.plans[name];
  cfg.tage[1]=4;
  cfg.werkstattzeiten={1:{von:'08:00',bis:'12:00'}};
  assert.deepEqual(c.today().map(s=>[s.start,s.end]),[['08:00','12:00']]);
  const old=c.today()[0];
  const times=()=>quick(c,'07:00').filter(w=>w.name).map(w=>w.time);
  assert.equal(times()[0],'08:00');
  assert.equal(times().at(-1),'10:45');
  assert.equal(times().includes('15:00'),false);
  assert.equal(c.api.fuocoCapacity(day,null,1,{ankunft:'15:00'})[0].restricted,true);
  cfg.werkstattzeiten[1]={von:'13:00',bis:'17:00'};
  assert.equal(c.api.fits(old,service),false);
  assert.equal(times()[0],'13:00');
  assert.ok(times().includes('15:00'));
  assert.equal(c.api.wpCapacity(day).capacity,4);
  assert.equal(c.api.wpCapacity('2026-12-29').capacity,8.5);
});

test('W-06 · Büro, gemischter Einsatz und keine Änderung der bisherigen Belegung',()=>{
  const job=visit(1,'09:00',1),c=context([job]),cfg=c.plans[name];
  c.staff[0].rolle='Büro';
  const before=structuredClone(c.db);
  assert.equal(c.api.wpCapacity(day).capacity,0);
  assert.equal(c.api.wpCapacity(day).booked,1);
  assert.equal(quick(c,'07:00').some(s=>s.name),false);
  assert.deepEqual(c.today(),[]);
  cfg.einsatzbereich='werkstatt';
  cfg.werkstattzeiten={1:{von:'10:00',bis:'15:00'},2:'frei'};
  cfg.produktivitaet=75;
  assert.equal(c.api.wpCapacity(day).capacity,3);
  assert.equal(c.api.wpCapacity('2026-12-29').capacity,0);
  assert.equal(quick(c,'07:00').find(s=>s.name).time,'11:15');
  assert.ok(c.today().length);
  c.staff[0].abwesenheiten=[{von:day,bis:day,stunden:1}];
  assert.equal(c.api.wpCapacity(day).capacity,2.25);
  assert.equal(quick(c,'07:00').some(s=>s.name),false);
  c.staff[0].rolle='Mechaniker';
  cfg.einsatzbereich='ohne';
  assert.equal(c.api.wpCapacity(day).capacity,0);
  assert.deepEqual(c.db,before);
});

test('W-06 · Defekte oder zu lange Zeitfenster führen zu keiner Zusage',()=>{
  const c=context(),cfg=c.plans[name];
  cfg.tage[1]=4;
  for(const slot of [null,{},'frei',{von:'08:00',bis:'17:00'},{von:'11:00',bis:'12:30'},
    {von:'12:00',bis:'14:00'},{von:'10:00',bis:'08:00'},{von:'07:20',bis:'08:00'}]){
    cfg.werkstattzeiten={1:slot};
    assert.equal(c.api.wpCapacity(day).capacity,0);
    assert.deepEqual(c.today(),[]);
    assert.ok(!quick(c,'07:00').some(s=>s.name));
  }
});

test('W-06 · Verspätung zählt nur die persönlichen Arbeitsfenster',()=>{
  const a=visit(1,'08:00',2,{abholung:'11:00'}),c=context([a]);
  const result=c.api.forecast({today:day,minute:450,now:Date.parse(moment('07:30')),garage:'test',
    people:[{name,cap:{[day]:{minutes:240,start:660,end:720},[tue]:{minutes:240,start:840,end:1020}}}],
    jobs:[{a,planned:120}]});
  assert.equal(result.get(a.id).eta,'29.12. 15:10');
});

test('Hebebühne · Eine freie Person reicht bei einer Offerte mit belegter Bühne nicht aus',()=>{
  const c=context([visit(2,'07:30',2,{mechanikerName:other,hebebuehne:1})],true);
  const q={id:9,kundeId:3,fahrzeugId:6,status:'offerte',hebebuehne:1,geplantH:2};
  c.db.auftraege.push(q);
  const first=c.today()[0];
  assert.equal(c.api.fits(first,{...service,kind:'quote',order:q}),false);
  q.hebebuehne=2;
  assert.ok(c.api.fits(first,{...service,kind:'quote',order:q}));
  assert.ok(c.api.fits(first,service));
});
