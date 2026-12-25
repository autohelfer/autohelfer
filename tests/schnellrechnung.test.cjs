const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync(require.resolve('../index.html'),'utf8');
const app = {posZwischensumme:(qty,price,rebate)=>qty*price*(1-rebate/100)};
const functions = ['rlMountParts','tmMounting','stTireIntent','stTireCalc','stDefaults','stInches',
  'stService','rlTirePlan','ahJobLines','qiService','qiRate','ahCanInvoice','ahInvoiceKey'];
const source = functions.map(name=>{
  const i=html.indexOf('function '+name+'(');
  assert.ok(i>=0,name);
  return html.slice(i,html.indexOf('\n}',i)+2);
});
source.push(html.slice(html.indexOf('const APOS_SUGGESTIONS_ARBEIT ='),html.indexOf('const APOS_SUGGESTIONS_MATERIAL =')));
vm.runInNewContext(source.join('\n'),app);
const job=(work='Reifenwechsel',inch=18,choice={},stock={})=>{
  const a={id:7,kundeId:1,fahrzeugId:4,beschreibung:work,status:'freigegeben'};
  const intent=app.stTireIntent(work);
  let plan=null;
  if(intent){
    plan={...app.stTireCalc(intent,choice,stock),inch};
    a.notizen=plan.note;
    if(plan.source==='stock'&&stock.row)plan.set=[stock.row.id];
    a.reifenwechsel={mounted:'winter',at:'2026-12-20T12:00:00Z',setId:plan.set?.[0]??null,issuedUmfang:stock.row?.umfang};
  }
  a.quickService=app.stService(a,work,plan);
  return a;
};

test('Schnelltermin unterscheidet Zeit, Auswuchten, Maschine und Lager',()=>{
  for(const [work,hours,machine] of [
    ['Reifenwechsel','1.00',true],['Reifenwechsel ohne Auswuchten','0.75',true],
    ['Radwechsel','0.50',false],['Radwechsel mit Auswuchten','0.75',false],
    ['Kleiner Service','1.00',false],['Ölwechsel','0.50',false],['Ölwechsel und Radwechsel','',false]]){
    assert.equal(app.stDefaults(work).hours,hours,work);
    assert.equal(app.tmMounting(work),machine,work);
  }
  const req=app.stDefaults('Reifenwechsel 18 Zoll wartet');
  assert.ok(req.waits);
  assert.equal(app.stTireCalc(req.tires,{},{row:{umfang:'reifen'}}).minutes,75);
  assert.equal(app.stTireCalc(req.tires,{source:'brought'},{row:{umfang:'reifen'}}).minutes,60);
});
test('Zoll aus Text und passendem Satz, bei Widerspruch keine Übernahme',()=>{
  for(const text of ['18 Zoll','18″','18"','R18'])assert.equal(app.stInches(text),18);
  assert.equal(app.stInches('',{rad:18,radH:'R18'}),18);
  assert.equal(app.stInches('R18',{rad:19}),-1);
  assert.equal(app.stInches('',{rad:'18',radH:'19'}),-1);
  assert.equal(app.stInches('',{rad:'offen'}),-1);
  assert.equal(app.stInches('Reifenwechsel'),0);
});
test('Pauschalen pro Satz, klare Grössenbereiche, Garagenpreis vor Katalog',()=>{
  for(const [inch,key,price] of [[13,'t16',130],[16,'t16',130],[17,'t18',150],[18,'t18',150],[19,'t19',180],[21,'t19',180]]){
    const q=app.qiService(job('Reifenwechsel',inch));
    assert.equal(q.key,key);
    assert.equal(app.qiRate(q.key,{}).price,price);
    assert.equal(app.qiRate(q.key,{[key]:187.95}).price,187.95);
  }
  assert.equal(app.qiService(job('Reifenwechsel',22)),null);
  assert.deepEqual(Array.from(app.qiService(job('Reifenwechsel',0)).options,x=>x.key),['t16','t18','t19']);
});
test('Radwechsel inklusive Auswuchten nur für exakt passende Garage und Grösse',()=>{
  const garage={r18:95,r19:110};
  for(const inch of [18,19]){
    const a=job('Radwechsel',inch,{balance:true});
    const q=app.qiService(a);
    assert.equal(q.key,'r'+inch);
    assert.equal(app.qiRate(q.key,garage).price,inch===18?95:110);
    assert.equal(app.qiRate(q.key,{}),null);
    assert.ok(!/preis|CHF|95|110/.test(JSON.stringify(a.quickService)));
  }
  for(const inch of [16,17,20,21])assert.equal(app.qiService(job('Radwechsel',inch,{balance:true})),null);
  assert.deepEqual(Array.from(app.qiService(job('Radwechsel',0,{balance:true})).options,x=>x.key),['r18','r19']);
  for(const [work,key] of [['Radwechsel','wheel'],['Reifenwechsel ohne Auswuchten','tyre']]){
    assert.equal(app.qiService(job(work)).key,key);
    assert.equal(app.qiRate(key,garage),null);
  }
});
test('Service und Ölwechsel nur bei eindeutiger Arbeit und Freigabe',()=>{
  for(const [text,key,price] of [['Ölwechsel','oil',60],['Kleiner Service','small',175]]){
    const a=job(text);
    assert.equal(app.qiService(a).key,key);
    assert.equal(app.qiRate(key,{}).price,price);
    assert.equal(app.qiService({...a,reifenwechsel:{}}),null);
    assert.equal(app.qiService({...a,status:'fertig'}),null);
  }
  assert.equal(job('Kleiner Service + Ölwechsel').quickService,null);
});
test('Keine Pauschale bei Teilmenge, Zusatzarbeiten, Bestellungen oder unsicherer Zuordnung',()=>{
  for(const work of ['2 Reifen wechseln','Reifenwechsel 2 Stück','Radwechsel mit Klimaservice',
                     'Reifenwechsel und Radwechsel','kein Reifenwechsel','Ölwechsel + Filter']){
    assert.equal(job(work).quickService,null,work);
  }
  for(const choice of [{extra:30},{order:true},{kind:'komplett'}])assert.equal(job('Reifenwechsel',18,choice).quickService,null);
  assert.equal(job('Reifenwechsel',-1).quickService,null);
  assert.equal(job('Reifenwechsel',18,{},{review:true}).quickService,null);
  assert.equal(job('Reifenwechsel',18,{},{row:{umfang:'komplett'}}).quickService,null);
});
test('Nur der ursprünglich zugeordnete und tatsächlich montierte Satz ist abrechenbar',()=>{
  const a=job('Reifenwechsel',18,{},{row:{id:4,umfang:'reifen'}});
  assert.equal(app.qiService(a).key,'t18');
  for(const change of [{mounted:'none'},{setId:5},{at:null},{setId:null},{issuedUmfang:'komplett'}]){
    assert.equal(app.qiService({...a,reifenwechsel:{...a.reifenwechsel,...change}}),null);
  }
});

test('Typisierte Planung verwendet tatsächlichen Satz und Arbeit statt einer veränderbaren Notiz',()=>{
  const a=job('Reifenwechsel',18,{},{row:{id:4,umfang:'reifen'}});
  a.reifenPlan={version:1,source:'stock',setId:4,season:'winter',kind:'reifen',balance:true};
  a.notizen='Interne Notiz nachgeführt';assert.equal(app.qiService(a).key,'t18');
  for(const p of [{...a.reifenPlan,setId:5},{...a.reifenPlan,balance:false},{...a.reifenPlan,season:'sommer'},null])
    assert.equal(app.qiService({...a,reifenPlan:p}),null);
  assert.equal(app.qiService({...a,reifenwechsel:{...a.reifenwechsel,setId:5}}),null);
});
test('Kein zweiter Vorschlag bei vorhandenen Positionen, falschem Auftrag oder unvollständigem Abschluss',()=>{
  const a=job();
  for(const edit of [{id:8},{notizen:'Reifenplanung · Ohne Auswuchten'},{kundeId:2},{fahrzeugId:3},{beschreibung:'Radwechsel'},{geloescht:true},
    {auftragstyp:'intern'},{schnellinfo:'Gast'},{status:'fertig'},{reifenwechsel:null},{quickService:null}]){
    assert.equal(app.qiService({...a,...edit}),null);
  }
  for(const field of ['positionen','material','diverses']){
    for(const p of [{preis:10},{beschreibung:'Reifen'},{beschreibung:'Montage',menge:1,preis:150}]){
      assert.equal(app.qiService({...a,[field]:[p]}),null);
    }
  }
});
test('Eine neue Preisversion, ein geänderter Rabatt oder ein bestehender Beleg verhindern versehentliche Übernahme',()=>{
  const a=job(),preise={t18:150};
  app.ahSyncStable=x=>x;
  app.ahSettings={prices:()=>preise};
  app.db={rechnungen:[],kunden:[{id:1,rabatt:0}],fahrzeuge:[{id:4,kundeId:1}]};
  const before=app.ahInvoiceKey(a);
  assert.ok(app.ahCanInvoice(a));
  preise.t18=145;
  assert.notEqual(app.ahInvoiceKey(a),before);
  preise.t18=150;
  app.db.kunden[0].rabatt=5;
  assert.notEqual(app.ahInvoiceKey(a),before);
  app.db.rechnungen.push({auftragId:a.id,status:'ausstehend'});
  assert.ok(!app.ahCanInvoice(a));
});

test('Die eigene Herkunftsangabe mit Mittelpunkt ist keine zusätzliche Werkstattarbeit',()=>{
  const a=job('Reifenwechsel',18,{source:'brought'});
  a.beschreibung+=' · Reifen mitgebracht';a.quickService.text=a.beschreibung;
  a.reifenPlan={version:1,source:'brought',setId:null,season:null,kind:'reifen',balance:true};
  assert.equal(app.stTireIntent(a.beschreibung).mixed,false);assert.equal(app.qiService(a).key,'t18');
  a.beschreibung='Reifenwechsel · Service';a.quickService.text=a.beschreibung;
  assert.equal(app.stTireIntent(a.beschreibung).mixed,true);assert.equal(app.qiService(a),null);
});

test('Interne Altaufträge mit typ intern bleiben von der Kundenrechnung ausgeschlossen',()=>{
  app.db={rechnungen:[]};const a={id:18,status:'erledigt',typ:'intern'};
  assert.equal(app.ahCanInvoice(a),false);
  assert.equal(app.ahCanInvoice({...a,typ:'kunde',auftragstyp:'intern'}),false);
  assert.equal(app.ahCanInvoice({...a,typ:'kunde'}),true);
});
