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
