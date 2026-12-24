const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const html=readFileSync(require.resolve('../index.html'),'utf8');
function section(from,to){
  const start=html.indexOf(from),end=html.indexOf(to,start);
  assert.ok(start>=0&&end>start,from);
  return html.slice(start,end);
}
const source=['mechIstArbeitsauftrag','getSchweizFeiertage','wpWeekday','ahQuestions','ahQuestionPending','ahPendingQuestions'].map(name=>{
  const start=html.indexOf('function '+name+'(');
  assert.ok(start>=0,name);
  const line=html.slice(start,html.indexOf('\n',start));
  return line.trim().endsWith('}')?line:html.slice(start,html.indexOf('\n}',start)+2);
}).concat(section('function bmPart(','function bmCheck('),section('const ahMPCore=','// Ende ahMPCore'),'ahMPCore').join('\n');
const env={};
const {summary,due,linkedLine}=vm.runInNewContext(source,env);
const today='2027-01-07',job={id:1,status:'geplant',kundeId:2,fahrzeugId:3,datum:'2027-01-12',beschreibung:'Service'};
const filter={name:'Ölfilter',qty:1,days:3};
const part={beschreibung:'BOSCH Ölfilter',menge:1,artNr:'F 026 407 233',lieferant:'Lorch',bestellStatus:'offen'};
const plan=(items=[filter],opts={})=>({...job,materialPlan:{mode:'plan',items,...opts}});
function bound(days=3){
  const a={...plan([{...filter,days,link:{key:'material:0',ref:env.bmRef(job,part)}}]),material:[{...part}]};
  return a;
}
test('Arbeitstage rückwärts mit Garagekalender, Feiertagen und Schaltjahr',()=>{
  assert.equal(due(job.datum,3),today);
  assert.equal(due(job.datum,0),job.datum);
  assert.equal(due('2027-01-04',1),'2026-12-31');
  assert.equal(due('2026-12-28',1),'2026-12-24');
  assert.equal(due('2028-03-01',1),'2028-02-29');
  assert.equal(due('2027-01-10',0),'2027-01-08');
  for(const days of [-1,31,1.2,Infinity,'3',null])assert.equal(due(job.datum,days),'');
  for(const day of ['','2027-02-29','2027-01-51'])assert.equal(due(day,3),'');
});
test('Aktive Aufträge ohne erfassten Bedarf werden nie als bereit behandelt',()=>{
  for(const status of ['offerte','fertig','freigegeben','fakturiert','storniert','erledigt'])assert.equal(summary({...job,status},today),null);
  assert.equal(summary({...job,geloescht:true},today),null);
  for(const a of [job,plan([]),plan([],{mode:'check'}),plan([],{mode:'none'}),plan([],{mode:'diagnosis'})]){
    const r=summary(a,today);
    assert.ok(!r.now&&!r.late&&!r.ready&&!r.waiting);
    assert.equal(r.deadline,'');
  }
  assert.equal(summary(job,today).label,'Bedarf prüfen');
  assert.equal(summary(plan([],{mode:'none'}),today).label,'Kein Bedarf');
  assert.equal(summary(plan([],{mode:'diagnosis'}),today).label,'Nach Diagnose');
});
test('Frühester offener Termin, Vorlauf pro Artikel, Verschiebung und keine Preiswirkung',()=>{
  const a=plan([filter,{name:'Zahnriemen-Kit',qty:1,days:5}]);
  const before=JSON.stringify(a);
  const r=summary(a,today);
  assert.equal(r.deadline,'2027-01-05');
  assert.ok(r.now&&r.late&&!r.waiting&&!r.ready);
  assert.equal(r.tone,'late');
  assert.match(r.search,/Zahnriemen/);
  assert.equal(JSON.stringify(a),before);
  assert.equal(summary({...a,datum:'2027-01-14'},today).tone,'due');
  assert.equal(summary({...a,datum:'2027-01-15'},today).tone,'future');
  assert.equal(summary({...job,material:[part]},today).deadline,today);
  assert.equal(summary(plan(),today,null).tone,'due');
});
test('Nur reservierte oder eingetroffene Positionen zählen als bereit',()=>{
  const stock={...filter,stock:true};
  assert.ok(summary(plan([stock]),today).ready);
  assert.ok(!summary(plan([stock],{diagnosis:true}),today).ready);
  assert.ok(!summary(plan([stock,{name:'Luftfilter',qty:1,days:0}]),today).ready);
  const a=bound(5);
  assert.equal(summary(a,today).deadline,'2027-01-05');
  env.bmSet(a,'material',0,'bestellt','Lorch','2027-01-11');
  const r=summary(a,today);
  assert.ok(!r.now&&!r.ready&&r.waiting);
  assert.equal(r.tone,'sent');
  assert.match(r.label,/11\.01\./);
  assert.match(r.detail,/1\/1 bestellt/);
  env.bmSet(a,'material',0,'eingetroffen');
  assert.ok(summary(a,today).ready);
  assert.equal(summary(a,today).waiting,false);
});
test('Zeitkritische Lieferung heisst prüfen, nicht nochmals bestellen',()=>{
  for(const eta of ['','2027-01-06','2027-01-12','2027-01-13']){
    const a=bound();
    env.bmSet(a,'material',0,'bestellt','Lorch',eta);
    const r=summary(a,today);
    assert.ok(r.waiting&&r.review&&!r.ready&&!r.now&&!r.late);
  }
  const a=bound();
  env.bmSet(a,'material',0,'bestellt','Lorch','2027-01-11');
  a.materialPlan.items.push({name:'Dichtring',qty:1,days:3});
  const r=summary(a,today);
  assert.ok(r.waiting&&r.now&&!r.ready);
  assert.match(r.detail,/1\/2 bestellt/);
});
test('Verknüpfung auf Auftrag, Fahrzeug, Menge und unveränderte eindeutige Zeile begrenzt',()=>{
  const a=bound();
  assert.equal(linkedLine(a,a.materialPlan.items[0],env.bmLines(a,today)).key,'material:0');
  for(const change of [
    a=>a.kundeId++,a=>a.fahrzeugId++,a=>a.id++,a=>a.material[0].artNr='andere',
    a=>a.material[0].menge++,a=>a.materialPlan.items[0].qty++,a=>a.materialPlan.items[0].stock=true,
    a=>a.material.push({...part}),a=>a.materialPlan.items.push({...a.materialPlan.items[0]}),
    a=>a.material=[],a=>delete a.materialPlan.items[0].link,
    a=>a.materialPlan.items[0].link.key='positionen:0'
  ]){
    const x=bound();
    change(x);
    const r=summary(x,today);
    assert.equal(r.label,'Zuordnung prüfen',String(change));
    assert.ok(r.review&&!r.now&&!r.late&&!r.ready);
  }
});
test('Keine Aufforderung bei fehlendem Termin, fehlender Freigabe oder unsicherer Zuordnung',()=>{
  for(const fields of [{datum:''},{fahrzeugId:null},{kundeId:null},{schnellinfo:{name:'Gast'}},
    {zeitPause:{grund:'Warten auf Kundenfreigabe'}},{werkstattFragen:[{id:'f',status:'offen'}]}]){
    const r=summary({...plan(),...fields},today);
    assert.ok(!r.now&&r.review);
  }
  for(const state of ['declined','expired','open','changed']){
    const r=summary(plan(),today,[{job:job.id,state}]);
    assert.ok(!r.now&&r.review);
  }
  assert.ok(summary(plan(),today,[{job:job.id,state:'approved'},{job:42,state:'open'}]).now);
});
test('Importierte Teile bei ungeprüftem Bedarf warten auf Bestätigung',()=>{
  const a={...plan([],{mode:'check'}),material:[part]};
  const r=summary(a,today);
  assert.equal(r.label,'Bedarf prüfen');
  assert.ok(r.review&&!r.now&&!r.late&&!r.ready);
  assert.match(r.search,/BOSCH Ölfilter/);
  assert.equal(summary({...a,materialPlan:{mode:'plan',items:[]}},today).deadline,today);
});
test('Zusatzdiagnose verdeckt keinen bekannten Bedarf und ersetzt nie die Fahrzeugzuordnung',()=>{
  const unknown={...plan([],{mode:'diagnosis'}),fahrzeugId:null};
  const r=summary(unknown,today);
  assert.equal(r.label,'Nach Diagnose');
  assert.ok(!r.now&&!r.late&&!r.ready);
  const a=plan([filter],{diagnosis:true});
  const known=summary(a,today);
  assert.equal(known.deadline,today);
  assert.match(known.label,/07\.01\./);
  assert.match(known.detail,/Diagnose offen/);
  assert.ok(known.now&&!known.ready);
  assert.equal(summary({...a,fahrzeugId:null},today).now,false);
});

const manualRef=JSON.stringify([job.id,job.kundeId,job.fahrzeugId,filter.name,filter.qty]);
const external=(eta='2027-01-11')=>({...filter,order:{ref:manualRef,supplier:'Lorch',eta}});
const arrived=()=>({...filter,stock:true,stockRef:manualRef});

test('Manuell bestätigte Bestellung ohne Rechnungszeile wartet bis zum Wareneingang',()=>{
  const a=plan([external()]);
  const before=JSON.stringify(a);
  const r=summary(a,today);
  assert.ok(r.waiting&&!r.ready&&!r.review&&!r.now&&!r.late);
  assert.equal(r.deadline,'');
  assert.equal(r.tone,'sent');
  assert.match(r.label,/11\.01\./);
  assert.equal(JSON.stringify(a),before);
  assert.equal(a.material,undefined);
  const done=summary(plan([arrived()]),today);
  assert.ok(done.ready&&!done.waiting&&!done.now&&!done.late);
  assert.equal(done.tone,'ready');
  assert.equal(summary({...a,status:'storniert'},today),null);
  assert.equal(summary({...a,status:'in_arbeit'},today).waiting,true);
});
test('Teilbestellung behält nur die Frist des noch fehlenden Artikels',()=>{
  const missing={name:'Luftfilter',days:2,qty:1};
  const a=plan([external(),missing]);
  const r=summary(a,today);
  assert.equal(r.deadline,'2027-01-08');
  assert.ok(r.waiting&&!r.now&&!r.late&&!r.ready);
  assert.match(r.detail,/1\/2 bestellt/);
  const next=summary(a,'2027-01-08');
  assert.ok(next.waiting&&next.now&&!next.late);
  const later=summary(a,'2027-01-11');
  assert.ok(later.waiting&&later.now&&later.late);
});
test('Externe Bestellung bei unbekannter, überfälliger oder zu später Lieferung prüfen statt erneut bestellen',()=>{
  for(const eta of ['','2027-01-06','2027-01-12','2027-01-13']){
    const r=summary(plan([external(eta)]),today);
    assert.ok(r.review&&r.waiting&&!r.now&&!r.late&&!r.ready,eta);
  }
  const earlier=summary({...plan([external()]),datum:'2027-01-08'},today);
  assert.ok(earlier.waiting&&earlier.review&&!earlier.now&&!earlier.late);
  const later=summary({...plan([external()]),datum:'2027-01-20'},today);
  assert.ok(later.waiting&&!later.review&&!later.now&&!later.ready);
});
test('Externe Bestellung und reservierter Wareneingang bleiben an Auftrag, Kunde, Fahrzeug, Artikel und Menge gebunden',()=>{
  for(const create of [external,arrived]){
    for(const change of [
      a=>a.fahrzeugId++,a=>a.id++,a=>a.kundeId++,
      a=>a.materialPlan.items[0].name='Zahnriemen',a=>a.materialPlan.items[0].qty++
    ]){
      const a=plan([create()]);
      change(a);
      const r=summary(a,today);
      assert.equal(r.label,'Zuordnung prüfen',String(change));
      assert.ok(r.review&&!r.now&&!r.late&&!r.ready);
    }
  }
});
test('Offene Zusatzdiagnose bleibt trotz Bestellung und Wareneingang erkennbar',()=>{
  const sent=summary(plan([external()],{diagnosis:true}),today);
  assert.ok(sent.waiting&&!sent.now&&!sent.ready);
  const present=summary(plan([arrived()],{diagnosis:true}),today);
  assert.ok(!present.waiting&&!present.now&&!present.ready);
  assert.equal(present.label,'Nach Diagnose');
  const mixed=summary(plan([external(),{name:'Pollenfilter',qty:1,days:3}],{diagnosis:true}),today);
  assert.ok(mixed.waiting&&mixed.now&&!mixed.ready);
  assert.equal(mixed.deadline,today);
});
test('Unverknüpfter echter Artikel und manuelle Bestellung oder Reservierung können dasselbe Teil sein',()=>{
  for(const p of [external(),arrived()]){
    for(const bestellStatus of ['offen','bestellt','eingetroffen']){
      const a={...plan([p]),material:[{...part,bestellStatus}]};
      const r=summary(a,today);
      assert.equal(r.label,'Zuordnung prüfen');
      assert.ok(r.review&&!r.now&&!r.late&&!r.ready);
    }
  }
});

test('R05 · Einbau erfüllt verknüpften oder direkten Bedarf, ohne wieder bestellbar zu werden',()=>{
 const a=bound();
 try{
   env.ahPartOmitted=()=>true;
   env.ahFitState=()=> 'verbaut';
   assert.equal(env.bmLines(a,today).length,0);
   assert.equal(summary(a,today).ready,true);
   const raw={...a,materialPlan:undefined};
   assert.equal(summary(raw,today).ready,true);
   env.ahFitState=()=> 'nicht_verbaut';
   assert.equal(summary(a,today).ready,false);
   assert.equal(env.bmLines(a,today).length,0);
 }finally{delete env.ahPartOmitted;delete env.ahFitState;}
});

test('03 · Lieferdaten alter verbauter Teile bleiben änderbar, ein neuer Einbauentscheid bleibt gesperrt',()=>{
  for(const arrival of ['2026-12-22T10:00:00Z',null])for(const legacy of [false,true]){
    const a={...job,material:[{...part,bestellStatus:legacy?'verbaut':'offen',wareneingang:arrival}]};
    if(!legacy)a.teileLogistik={'material:0':{ref:env.bmRef(a,a.material[0]),bestellStatus:'verbaut',lieferant:'Alt',wareneingang:arrival}};
    const l=env.bmLines(a,today)[0];
    assert.equal(l.status,'verbaut');
    env.bmSet(a,l.src,l.index,l.status,'Neu','2026-12-22');
    const updated=env.bmLines(a,today)[0];
    assert.equal(updated.supplier,'Neu');
    assert.equal(updated.eta,'2026-12-22');
    assert.equal(updated.status,'verbaut');
    assert.equal(updated.arrival,arrival);
  }
  const a=bound();
  env.bmSet(a,'material',0,'verbaut','Neu');
  assert.equal(a.teileLogistik,undefined);
  assert.equal(env.bmPart(a,'material',0).bestellStatus,'offen');
});

test('03 · Nur ein bestätigter Wareneingang setzt ein bisher unbekanntes Datum',()=>{
  const a=bound();
  env.bmSet(a,'material',0,'eingetroffen');
  const entry=env.bmPart(a,'material',0);
  assert.ok(Number.isFinite(Date.parse(entry.wareneingang)));
  delete a.teileLogistik['material:0'].wareneingang;
  env.bmSet(a,'material',0,'eingetroffen','Neu');
  assert.equal(env.bmPart(a,'material',0).wareneingang,null);
});
