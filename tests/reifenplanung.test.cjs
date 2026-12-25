const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');

const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
function section(name,end){
  const start=html.indexOf('function '+name+'('),stop=html.indexOf('function '+end+'(',start);
  assert.ok(start>=0&&stop>start,name);
  return html.slice(start,stop);
}
const day='2026-12-18';
const env={isoDate:()=>day};
vm.runInNewContext([
  section('rlProfilwert','stRlTip'),
  section('rlTodayMatches','renderReifenlager'),
  section('tmMounting','tmWindow'),
  section('stTireIntent','stDefaults'),
  section('stDefaults','stTireHTML')
].join('\n'),env);

const customers=[{id:11},{id:12}],cars=[{id:21,kundeId:11}];
const winter={id:1,kundeId:11,fahrzeugId:21,status:'eingelagert',saison:'winter',
  umfang:'komplett',einlagerungsNr:'1001',regal:'A12',ptVL:5,ptVR:5,ptHL:5,ptHR:5,
  datumEin:'2026-10-01',zustand:'ok',pruefDatum:'2026-10-01'};
const loose={...winter,umfang:'reifen'};
const summer={...loose,id:2,saison:'sommer',einlagerungsNr:'1002',regal:'B12'};
const appointment={id:45,kundeId:11,fahrzeugId:21,status:'geplant',datum:day,beschreibung:'Radwechsel'};
const stock=(rows,work='Radwechsel',date=day,jobs=[])=>env.stTireStock(rows,jobs,cars,customers,11,21,date,work);
function plan(work,choice={},rows=[],date=day,jobs=[]){
  const intent=env.stTireIntent(work);
  assert.ok(intent,work);
  return env.stTireCalc(intent,choice,stock(rows,work,date,jobs));
}

test('Nur tatsächliche Montagearbeiten erhalten einen Reifenvorschlag',()=>{
  for(const work of ['','Service','Ölwechsel','Reifenprofil prüfen','Räder einlagern','Reifen demontieren',
    'Radwechsel abgesagt','Radwechsel entfällt','Radwechsel storniert',
    'Radlager wechseln','Kein Radwechsel','Reifen nicht wechseln','Neue Reifen bestellen','Aufschlag Montage Runflat-Reifen']){
    assert.equal(env.stTireIntent(work),null,work);
  }
  for(const work of ['Radwechsel','Räder wechseln','Winterräder montieren','Raeder mont.']){
    assert.equal(plan(work).hours,'0.50',work);
  }
});

test('Arbeitskatalog, mitgebrachte Räder und lose Reifen mit und ohne Auswuchten',()=>{
  const cases=[
    ['Kompletträder montieren bis 18" (inkl. Auswuchtung + Material)',45],
    ['Reifen de- und montieren ab 19"',60],
    ['Radwechsel und Auswuchten',45],
    ['Radwechsel ohne Auswuchten',30],
    ['Lose Reifen aufziehen',60],
    ['Reifenmontage ohne Auswuchten',45],
    ['4 neue Reifen montieren',60],
    ['Pneumontage',60],
    ['Radwechsel mit mitgebrachten Rädern',30],
    ['Pneus aufziehen und auswuchten',60]
  ];
  for(const [work,minutes] of cases){
    const c=plan(work);
    assert.equal(c.minutes,minutes,work);
    assert.equal(c.hours,(minutes/60).toFixed(2),work);
  }
  assert.equal(plan('Reifen aus dem Lager aufziehen',{},[loose]).minutes,75);
  const brought=plan('Radwechsel, Kunde bringt Räder mit',{},[loose]);
  assert.equal(brought.source,'brought');
  assert.equal(brought.hours,'0.50');
  assert.doesNotMatch(brought.note,/Eingelagert/);
});

test('Lagerzeit nur bei passender Herkunft und Auswuchten maximal einmal einplanen',()=>{
  assert.equal(plan('Radwechsel',{},[winter]).minutes,45);
  assert.equal(plan('Radwechsel',{balance:true},[winter]).minutes,60);
  assert.equal(plan('Radwechsel',{},[loose]).minutes,75);
  assert.equal(plan('Radwechsel',{order:true,balance:true},[loose]).minutes,75);
  assert.equal(plan('Radwechsel',{order:true},[winter]).minutes,75);
  assert.equal(plan('Radwechsel',{source:'brought',kind:'komplett'},[loose]).minutes,30);
  assert.equal(plan('Radwechsel',{source:'brought',kind:'reifen'},[winter]).minutes,60);
  assert.equal(plan('Radwechsel',{source:'stock',kind:'reifen'}).minutes,75);
  assert.ok(plan('Radwechsel',{source:'stock'}).review);
});

test('Reifenbestellung ist ein Arbeitshinweis und keine automatische Folge eines mangelhaften Satzes',()=>{
  for(const row of [{...winter,zustand:'nok',handlungsbedarf:'Ersatz notwendig'},{...winter,ptVL:'2,5'},{...winter,ptHR:0}]){
    const before=JSON.stringify(row);
    const p=plan('Radwechsel',{},[row]);
    assert.ok(!p.order);
    assert.match(p.hint,/prüfen/);
    assert.doesNotMatch(p.note,/Reifen bestellen/);
    const withOrder=plan('Radwechsel',{order:true},[row]);
    assert.match(withOrder.note,/Reifen bestellen/);
    assert.match(withOrder.note,/Liefertermin/);
    assert.equal(JSON.stringify(row),before);
  }
  assert.ok(plan('Radwechsel und neue Reifen bestellen').order);
  assert.ok(plan('Neue Winterreifen bestellen und montieren').order);
});

test('Verneinte oder fremde Bestellungen erzeugen keinen Hinweis auf Reifenbeschaffung',()=>{
  for(const work of ['Radwechsel und Bremsbeläge bestellen','Radwechsel und Ersatzwagen bestellen',
    'Radwechsel, keine Reifen bestellen','Radwechsel, keine neuen Winterreifen bestellen',
    'Radwechsel, keine neuen Reifen bestellen','Radwechsel ohne neue Reifen']){
    const p=plan(work);
    assert.ok(!p.order,work);
    assert.doesNotMatch(p.note,/Reifen bestellen/);
    assert.equal(p.minutes,30,work);
  }
});

test('Zusatzzeit im Viertelstundenraster bleibt auch über zwei Stunden exakt',()=>{
  for(const extra of [15,30,45,60,90]){
    const p=plan('Radwechsel',{extra},[loose]);
    assert.equal(p.minutes,75+extra);
    assert.equal(p.hours,((75+extra)/60).toFixed(2));
    assert.match(p.note,new RegExp(String(extra)));
  }
  for(const extra of [-15,Infinity,0.1,NaN,9999]){
    assert.equal(plan('Radwechsel',{extra}).minutes,30);
  }
});

test('Explizite Saison bestimmt den Satz, Monatswechsel verwirft unpassende Vorschläge',()=>{
  const rows=[winter,summer];
  const generic=plan('Radwechsel',{},rows);
  assert.ok(generic.review);
  assert.match(generic.hint,/Zuordnung prüfen/);
  assert.equal(generic.source,'auto');
  assert.equal(plan('Winterräder montieren',{},rows).hours,'0.75');
  assert.equal(plan('Sommerreifen montieren',{},rows).hours,'1.25');
  assert.ok(plan('Radwechsel',{},[winter],'2027-04-01').review);
  assert.ok(plan('Radwechsel',{},[summer],'2027-03-31').review);
  assert.equal(plan('Radwechsel',{},[summer],'2027-04-01').hours,'1.25');
  assert.equal(plan('Radwechsel',{},[winter],'2027-10-01').hours,'0.75');
});

test('Unklare Identität, fehlendes Lager oder konkurrierende Termine ergeben keine automatische Lagerauswahl',()=>{
  for(const rows of [null,[{...winter,id:null}],[{...winter,saison:''}],
      [winter,{...summer,kundeId:12}],[winter,{...summer,fahrzeugId:null}],[winter,{...summer,id:winter.id}]]){
    const p=plan('Radwechsel',{},rows);
    assert.ok(p.review);
    assert.notEqual(p.source,'stock');
  }
  const second={...appointment,id:46,datum:'2026-12-21'};
  const prepared={...winter,bereitstellung:env.rlPrepKey(second,winter)};
  assert.ok(stock([prepared],'Radwechsel',day,[second]).review);
  assert.ok(stock([winter],'Radwechsel',day,[appointment]).review);
  for(const other of [{...appointment,status:'storniert'},{...appointment,geloescht:true},second]){
    assert.equal(stock([winter],'Radwechsel',day,[other]).row?.id,winter.id);
  }
  assert.ok(!env.stTireStock([winter],[],cars,customers,11,null,day,'Radwechsel').row);
  assert.ok(!env.stTireStock([winter],[],cars,[{id:11,status:'inaktiv'}],11,21,day,'Radwechsel').row);
});

test('Zusätzliche Arbeiten bleiben ausserhalb der vorgeschlagenen Reifenzeit',()=>{
  for(const work of ['Service und Radwechsel','Radwechsel + Ölwechsel','Radwechsel, Bremsen prüfen','Winterräder montieren\nMFK-Vorbereitung']){
    const p=plan(work,{extra:15},[winter]);
    assert.equal(p.hours,'',work);
    assert.equal(p.minutes,60,work);
  }
});

test('Widersprüche zwischen Auftragstext und manueller Auswahl werden erkannt',()=>{
  for(const [work,choice] of [
    ['Radwechsel, mitgebracht',{source:'stock'}],
    ['Radwechsel aus dem Lager',{source:'brought'}],
    ['Radwechsel ohne Auswuchten',{balance:true}],
    ['Lose Reifen montieren',{kind:'komplett'}],
    ['Radwechsel und Reifen bestellen',{order:false}]
  ]){
    const p=plan(work,choice);
    assert.ok(p.conflict&&p.hint,work);
  }
});

test('Gastnotizen berücksichtigen den Wartekunden und dieselben Montagezeiten',()=>{
  for(const [work,hours] of [['Radwechsel','0.50'],['Radwechsel und Auswuchten','0.75'],
    ['Lose Reifen aufziehen','1.00'],['Ölwechsel und Radwechsel','']]){
    const draft=env.stDefaults(work+', Kunde wartet.');
    assert.equal(draft.hours,hours,work);
    assert.equal(draft.waits,true,work);
    assert.equal(draft.description,work);
  }
});

test('Vom Kunden mitgebrachte Räder lösen keine Bereitstellung des eingelagerten Satzes aus',()=>{
  const work={...appointment,beschreibung:'Radwechsel · Räder mitgebracht'};
  const result=env.rlWorkPlan([winter],[work],cars,customers,day);
  assert.equal(result.items.length,0);
  assert.equal(result.matches.size,0);
});

test('Mitgebrachtes Material und unpassende Lagerart werden nicht als bestätigter Radsatz geplant',()=>{
  assert.equal(plan('Radwechsel, Motoröl mitgebracht').source,'auto');
  assert.equal(plan('Radwechsel, Kunde bringt Bremsbeläge mit').source,'auto');
  assert.equal(plan('Service und Radwechsel, Kunde bringt Räder mit').source,'brought');
  assert.ok(plan('Radwechsel',{kind:'komplett'},[loose]).conflict);
  assert.ok(plan('Radwechsel',{kind:'reifen'},[winter]).conflict);
  assert.ok(!plan('Radwechsel',{source:'brought',kind:'reifen'},[winter]).conflict);
});

test('Explizite Herkunft im Schnelltermin unterscheidet lose Reifen und Kompletträder',()=>{
  for(const beschreibung of ['Radwechsel · Reifen mitgebracht','Radwechsel, Räder mitgebracht']){
    const job={...appointment,beschreibung,notizen:'Reifenplanung · Mitgebracht · Auswuchten'};
    assert.equal(env.rlWorkPlan([winter],[job],cars,customers,day).items.length,0);
    const hotel=env.rlWorkPlan([winter],[{...job,reifenhotel:true}],cars,customers,day);
    assert.ok(hotel.items.length&&hotel.items[0].reason);
  }
});

test('Geltende Minuten bleiben bei 20, 40 und 50 Minuten bis zum Kalender exakt',()=>{
  const times={wheel:20,tyre:40,stock:10,balance:10,source:'settings',valid:true};
  for(const [work,choice,minutes] of [['Radwechsel',{source:'brought'},20],
    ['Lose Reifen aufziehen',{source:'brought',balance:false},40],['Lose Reifen aufziehen',{source:'brought'},50]]){
    const p=env.stTireCalc(env.stTireIntent(work),choice,{},times);
    assert.equal(p.minutes,minutes);assert.equal(Math.ceil(Number(p.hours)*60),minutes);
    assert.equal(Number(p.hours),Math.floor(minutes/60*1e6)/1e6);
    assert.match(p.steps.join(' '),/Geltende Garagenzeiten/);
  }
  assert.equal(env.stTireCalc(env.stTireIntent('Reifenwechsel mit Auswuchten'),{}, {row:loose},times).minutes,60);
  for(const change of [{valid:false},{wheel:0},{balance:-1},{tyre:241},{stock:1.5},{wheel:'20'}]){
    const invalid=env.stTireCalc(env.stTireIntent('Radwechsel'),{}, {},{...times,...change});
    assert.equal(invalid.hours,'');assert.equal(invalid.minutes,null);assert.match(invalid.hint,/ungültig/);
  }
});

test('Zwei passende Sätze verlangen eine ID-Wahl, auch bei derselben Saison und Kombiarbeit',()=>{
  const rows=[winter,{...winter,id:3,einlagerungsNr:'1003',regal:'C2'}];
  assert.equal(stock(rows).row,undefined);assert.equal(stock(rows).candidates.length,2);
  const picked=env.stTireStock(rows,[],cars,customers,11,21,day,'Service und Radwechsel',{source:'stock',setId:3});
  assert.equal(picked.row.id,3);assert.equal(picked.review,undefined);
  const p={version:1,source:'stock',setId:3,season:'winter',kind:'komplett',balance:true};
  const a={...appointment,beschreibung:'Service und Radwechsel',reifenPlan:p,notizen:'Freie Notiz'};
  const first=env.rlWorkPlan(rows,[a],cars,customers,day).items[0];
  assert.deepEqual(Array.from(first.sets,r=>r.id),[3]);assert.equal(first.reason,'');
  const moved=rows.map(r=>r.id===3?{...r,regal:'D4'}:r);
  const after=env.rlWorkPlan(moved,[a],cars,customers,day).items[0];
  assert.equal(after.sets[0].id,3);assert.notEqual(after.key,first.key);
  assert.ok(env.stTireStock(rows,[],cars,customers,11,21,day,'Radwechsel',{setId:99}).review);
  assert.ok(env.rlWorkPlan(rows,[{...a,reifenPlan:{...p,setId:99}}],cars,customers,day).items[0].reason);
  assert.equal(env.rlWorkPlan(rows,[{...a,reifenPlan:{...p,source:'brought',setId:null,season:null}}],cars,customers,day).items.length,0);
});

test('Aktueller Halter und VIN gelten auch für bewusst mitgebrachte Räder',()=>{
  assert.equal(env.stTireOwner(cars,customers,11,21),true);
  for(const vehicles of [[{...cars[0],kundeId:12}],[{...cars[0],besitzHistory:[{kundeId:12,von:'2026-01-01'}]}],
    [{...cars[0],vin:'TEST123'},{id:22,kundeId:12,vin:'test123'}]]){
    assert.equal(env.stTireOwner(vehicles,customers,11,21),false);
    assert.ok(!env.stTireStock([winter],[],vehicles,customers,11,21,day,'Radwechsel',{setId:1}).row);
  }
  assert.ok(!stock([{...winter,vin:'FREMD'}]).row);
});
