const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');

const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
const source=[
  'calKapazitaetFuerDatum','calJobsAmTag','getSchweizFeiertage','mechKapDefault',
  'maAnstellungen','maAngestellt','maAktivAm','maAbsenzenAm','mechIstArbeitsauftrag',
  'wpPositiveHours','wpWeekday','wpWerkstatt','wpPersonHours','wpCapacity','kz','wpFleetReady','wpFleet','wpCar','ewVergeben'
].map(name=>{
  const start=html.indexOf('function '+name+'(');
  assert.ok(start>=0,name);
  const first=html.slice(start,html.indexOf('\n',start)).trimEnd();
  return first.endsWith('}')?first:html.slice(start,html.indexOf('\n}',start)+2);
}).join('\n');

const day='2026-12-17',pickup='2026-12-18';
function setup(staff=[],jobs=[]){
  const app={db:{auftraege:jobs},isoDate:()=>day,loadMitarbeiter:()=>staff,
    loadMechKap:()=>({}),loadMechanikerListe:()=>[]};
  vm.runInNewContext(source,app);
  return app;
}
const absent=(typ,stunden)=>({von:day,bis:pickup,typ,stunden});
const person={id:1,vorname:'Kim',nachname:'Test'};
const job={id:12,kundeId:2,datum:day,abholDatum:pickup,status:'geplant',geplantH:2,ersatzwagen:true};

test('Kapazität zählt den Aufwand einmal am Eingang, auch bei späterer Abholung',()=>{
  const jobs=[job,{...job,id:13,status:'offen',geplantH:0},{...job,id:14,status:'fertig',geplantH:0},
    {...job,id:15,status:'fakturiert',geplantH:'5,25'},{...job,id:16,status:'storniert'},
    {...job,id:17,status:'offerte'},{...job,id:18,geloescht:true}];
  const app=setup([person],jobs);
  assert.deepEqual(structuredClone(app.wpCapacity(day)),
    {capacity:6.8,booked:7.25,free:-0.45,missing:1,absences:[]});
  assert.deepEqual(structuredClone(app.calKapazitaetFuerDatum(day)),{verfuegbar:6.8,gebucht:7.25});
  assert.deepEqual(structuredClone(app.wpCapacity(pickup)),
    {capacity:6,booked:0,free:6,missing:0,absences:[]});
});

test('Teilabsenzen mindern die Präsenz vor Produktivität, nur Ferien und Krankheit erscheinen',()=>{
  const staff=[
    {...person,abwesenheiten:[absent('krank',1),absent('ferien',1.5)]},
    {...person,id:2,vorname:'Alex',abwesenheiten:[absent('unfall')]},
    {...person,id:3,vorname:'Chris',austritt:'2026-12-16',abwesenheiten:[absent('krank')]},
    {...person,id:4,vorname:'Lou',anstellungen:[{austritt:'2026-12-16'},{eintritt:'2026-12-19'}]}
  ];
  const before=structuredClone(staff);
  const app=setup(staff);
  assert.equal(app.wpCapacity(day).capacity,4.8);
  assert.deepEqual(Array.from(app.wpCapacity(day).absences),['Kim Test']);
  assert.equal(app.wpPersonHours(staff[0],day,{tage:{4:2},produktivitaet:80}),0);
  assert.equal(app.wpPersonHours(person,day,{tage:{4:8},produktivitaet:0}),0);
  assert.deepEqual(staff,before);
});

test('Feiertage und Sonntage verlieren keine geplanten Stunden, Samstag folgt dem Profil',()=>{
  for(const date of ['2026-12-25','2026-12-20']){
    const app=setup([person],[{...job,datum:date,abholDatum:date}]);
    assert.equal(app.wpCapacity(date).capacity,0);
    assert.equal(app.wpCapacity(date).free,-2);
  }
  assert.equal(setup().wpPersonHours(person,'2026-12-19',{tage:{6:6},produktivitaet:75}),4.5);
});

const booking={auftragId:job.id,kundeId:job.kundeId,fahrzeugId:3,von:day,bis:pickup};
function fleet(...ausgaben){
  return {fahrzeuge:[{id:3,bezeichnung:'Testwagen',kennzeichen:'BL 1234'},{id:4}],ausgaben};
}
test('Ersatzwagen gehören zum konkreten Auftrag und bleiben bis zum Rückgabetag reserviert',()=>{
  const app=setup(),cars=fleet(booking);
  for(const date of [day,pickup]){
    assert.deepEqual(structuredClone(app.wpFleet(date,cars)),{free:1,total:2});
    assert.deepEqual(structuredClone(app.wpCar(job,date,cars)),{label:'Testwagen',plate:'BL1234',warning:''});
  }
  assert.equal(app.wpFleet('2026-12-19',cars).free,2);
  assert.equal(app.wpCar({...job,id:44},day,cars).warning,'Zuteilung fehlt');
  assert.equal(app.wpCar({...job,id:44,ersatzwagen:false},day,cars),null);
  assert.equal(app.wpCar({...job,kundeId:99},day,cars).plate,'');
  const returned=fleet({...booking,zurueck:true});
  assert.equal(app.wpFleet(day,returned).free,2);
  assert.equal(app.wpCar(job,day,returned).label,'Zurückgegeben');
});

test('Bei Überschneidungen, überfälliger Rückgabe und Synchronisationskonflikt keine Freizusage',()=>{
  const app=setup(),collision=fleet(booking,{...booking,auftragId:44});
  assert.equal(app.wpFleet(day,collision),null);
  assert.equal(app.wpCar(job,day,collision).warning,'Doppelbelegung');
  assert.equal(app.wpCar(job,day,fleet(booking,{...booking,fahrzeugId:4})).warning,'Mehrfach reserviert');
  assert.equal(app.wpFleet(day,fleet({...booking,von:'2026-12-14',bis:'2026-12-16'})),null);
  Object.assign(app,{ahSyncUsesCloud:()=>true,CURRENT_PROFILE:{rolle:'admin'},
    AH_SYNC:{phase:'ready',conflict:true},ahShared:{ready:true}});
  assert.equal(app.wpFleet(day,fleet(booking)),null);
  assert.equal(app.wpCar(job,day,fleet(booking)).warning,'Stand prüfen');
});

test('Schnelltermin bietet einen überfälligen Ersatzwagen erst nach Rückgabe an',()=>{
  const app=setup();
  const old={...booking,id:71,von:'2026-12-14',bis:'2026-12-16'};
  app.loadErsatzwagen=()=>fleet(old);
  assert.equal(app.ewVergeben(3,day,pickup),true);
  assert.equal(app.ewVergeben(3,pickup,pickup),true);
  assert.equal(app.ewVergeben(4,day,pickup),false);
  assert.equal(app.ewVergeben(3,'2026-12-13','2026-12-13'),false);
  old.zurueck=true;
  assert.equal(app.ewVergeben(3,day,pickup),false);
});

test('32 · Wartekunde und Ersatzwagen schliessen sich aus. Vertragsdaten bleiben erhalten',()=>{
  const fields={};
  const input=()=>({checked:false,addEventListener(t,fn){this.change=fn},dispatchEvent(){this.change()}});
  fields['a-wartekunde']=input();fields['a-ersatzwagen']=input();
  const r={...booking,id:1,notiz:'Reservation aus Schnelltermin',zurueck:false};
  const ctx={el:k=>fields[k],Event,MutationObserver:class {},wpFleetReady:()=>true,showToast(){},loadErsatzwagen:()=>fleet(r)};
  const start=html.indexOf('// Wartekunde: Abholung-Feld deaktivieren');
  vm.runInNewContext(html.slice(start,html.indexOf('})();',start)+5),ctx);
  vm.runInNewContext(html.slice(html.indexOf('function aeReleaseLoaner('),html.indexOf('function saveAuftrag(event)')),ctx);
  const w=fields['a-wartekunde'],e=fields['a-ersatzwagen'];
  w.checked=e.checked=true;w.change();assert.equal(e.checked,false);
  e.checked=true;e.change();assert.equal(w.checked,false);
  assert.equal(ctx.aeReleaseLoaner(job,{ersatzwagen:true,wartekunde:true}),false);
  assert.equal(ctx.aeReleaseLoaner(job,{ersatzwagen:false}).ausgaben.length,0);
  r.kmAusgabe=100;
  assert.equal(ctx.aeReleaseLoaner(job,{ersatzwagen:false}),false);
});

test('W-06 · Ein Tag im Büro zählt weiterhin für die Anwesenheit',()=>{
  const app=setup(),ma={...person,rolle:'Büro',abwesenheiten:[{von:day,bis:day,stunden:1}]};
  const cfg={tage:{4:8},produktivitaet:100};
  assert.equal(app.wpPersonHours(ma,day,cfg,4),0);
  assert.equal(app.wpPersonHours(ma,day,cfg,4,true),7);
});
