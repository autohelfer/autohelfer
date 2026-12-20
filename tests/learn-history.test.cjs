const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
const first=html.indexOf('// L5-HISTORY-START'),last=html.indexOf('// L5-HISTORY-END',first);
assert.ok(first>=0&&last>first);
const src=html.slice(first,last);
const {evaluate,adjust}=vm.runInNewContext(src+'\nl5History');
const ctx={today:'2027-01-01',garage:'muttenz',admin:true,forecasts:[],actuals:[]};
const check=opts=>evaluate({...ctx,...opts});
function work(i=1,patch={}){
  return {kind:'work',target:'auftrag:'+i,group:'bremsen:vorn',value:100,n:8,due:'2027-01-02',label:'Bremsen vorne',...patch};
}
function done(i=1,patch={}){
  return {kind:'work',target:'auftrag:'+i,value:120,date:'2027-01-03',...patch};
}
const rows=(n,fn)=>Array.from({length:n},(_,i)=>fn(i+1));
function train(n,observed,patch={}){
  const record=check({forecasts:rows(n,work)}).body;
  return check({record,forecasts:[work(n+1,{due:'2027-01-20'})],actuals:rows(n,i=>done(i,{value:observed[i-1]??120})),today:'2027-01-05',...patch});
}

test('Eine vorab erstellte Prognose behält ihren Wert und wird nie rückwirkend angelegt',()=>{
  const result=check({forecasts:[work()]});
  assert.equal(result.changed,true);
  const record=result.body;
  const same=check({record,forecasts:[work(1,{value:450})]});
  assert.equal(same.changed,false);
  assert.equal(same.rows[0].value,100);
  assert.equal(same.rows[0].actual,null);
  const actuals=[done(1,{date:'2027-01-01'})];
  const later=check({record,actuals});
  assert.equal(later.changed,false);
  assert.equal(later.rows[0].actual,120);
  assert.equal(later.stats[0].bias,20);
  assert.ok(!Object.hasOwn(record.rows[0],'actual'));
  assert.equal(check({record}).rows[0].actual,null);
  assert.equal(check({forecasts:[work()],actuals}).rows.length,0);
  assert.equal(check({forecasts:[work(1,{due:'2026-12-31'})]}).rows.length,0);
});

test('Zu wenig Daten, Fremdgaragen, Dubletten, ungültige Werte und abweichende Rollen liefern keinen Vergleich',()=>{
  for(const patch of [{admin:1},{admin:false},{garage:''},{today:'2027-02-29'},{forecasts:null},{actuals:{}}])assert.equal(check(patch),null);
  for(const patch of [{kind:'__proto__'},{kind:'sales',value:-1},{target:' '},{n:4},{n:'13'},{garage:'andere'},{value:0},{value:Infinity},{group:'z'.repeat(181)}])
    assert.equal(check({forecasts:[work(1,patch)]}).rows.length,0);
  assert.equal(check({forecasts:[work(),work()]}).rows.length,0);
  const record=check({forecasts:[work()]}).body;
  for(const actuals of [[done(),done()],[done(2)],[done(1,{value:0})],[done(1,{garageId:'fremd'})],[done(1,{date:'2026-12-15'})],
      [done(1,{date:'2027-02-29'})],[done(1,{date:'2027-02-01'})],[done(1,{kind:'sales'})]]){
    const result=check({record,actuals,today:'2027-01-06'});
    assert.equal(result.rows[0].actual,null);
    assert.equal(result.stats.length,0);
  }
  assert.equal(check({record,actuals:[done()],forecasts:[work()],today:'2027-01-03'}).rows[0].actual,null);
});

test('Ein beschädigter, fremder oder zukünftiger Speicher wird vollständig gesperrt',()=>{
  const record=check({forecasts:[work()]}).body,row=record.rows[0];
  for(const patch of [{garageId:'x'},{garage_id:'x'},{version:2},{rows:null},{rows:[row,row]},{rows:['x']},
      ...[{value:110},{adjustedBy:'8'},{value:120,adjustedBy:7},{at:'2027-01-02'},{n:4},{actual:99}].map(x=>({rows:[{...row,...x}]}))]){
    assert.equal(check({record:{...record,...patch}}),null);
  }
});

test('Kalibrierung verlangt mindestens fünf gleiche Fälle und vier Fünftel mit derselben Fehlerrichtung',()=>{
  const result=train(5,[120,120,120,5000,90]);
  const next=result.rows[0];
  assert.equal(next.adjustedBy,5);
  assert.equal(next.base,100);
  assert.equal(next.value,110);
  assert.equal(train(4,[]).rows[0].value,100);
  assert.equal(train(5,[80,80]).rows[0].value,100);
  assert.equal(train(5,[10,10,10,10,10]).rows[0].value,85);
  assert.equal(train(5,[800,800,800,800]).rows[0].value,115);
  assert.equal(train(5,[],{forecasts:[work(6,{group:'andere',due:'2027-01-20'})]}).rows[0].value,100);
  const args={kind:'work',rows:result.rows,group:'bremsen:vorn',today:'2027-01-05',value:100};
  assert.equal(adjust(args).value,110);
  assert.equal(adjust({...args,today:'2028-01-06'}).value,100);
  assert.equal(adjust({...args,rows:[...args.rows,args.rows.at(-1)]}).value,100);
  assert.equal(adjust({...args,group:'bremsen:hinten'}).value,100);
  assert.equal(adjust({...args,kind:'sales'}).value,100);
});

test('Getrennte Istwerte für Stunden, Standtage und Auslastung, ausschliesslich abgeschlossene Kalendertage',()=>{
  const forecasts=[work(),work(2),work(1,{kind:'sales',value:15}),work(1,{kind:'plan',value:105})];
  const record=check({forecasts}).body;
  const actuals=[done(1),done(2,{value:80}),done(1,{kind:'sales',value:0}),done(1,{kind:'plan',date:'2027-01-02',value:117})];
  assert.equal(check({today:'2027-01-02',record,actuals}).stats.length,0);
  assert.equal(check({today:'2027-01-02',forecasts:[forecasts[3]]}).rows.length,0);
  assert.equal(check({today:'2027-01-04',record,actuals:[done(1,{kind:'plan',date:'2027-01-03'})]}).stats.length,0);
  const stats=check({record,actuals,today:'2027-01-03'}).stats;
  assert.deepEqual(structuredClone(stats),[
    {kind:'work',n:2,mae:20,bias:0},{kind:'sales',n:1,mae:15,bias:-15},{kind:'plan',n:1,mae:12,bias:12}
  ]);
});

test('Der begrenzte Speicher schützt offene Prognosen auch bei langen Unicode-Bezeichnungen',()=>{
  const forecasts=rows(540,i=>work(i,{label:'Grösse 🚗 '.repeat(20)}));
  const result=check({forecasts});
  assert.ok(result.rows.length>0&&result.rows.length<forecasts.length);
  assert.ok(result.notes.length);
  assert.ok(Buffer.byteLength(JSON.stringify(result.body))<=62000);
  const next=check({record:result.body,forecasts});
  assert.equal(next.changed,false);
  const actuals=rows(20,done);
  const later=check({record:next.body,actuals,today:'2027-01-05',forecasts:[work(550,{due:'2027-01-08'})]});
  assert.equal(later.changed,true);
  assert.equal(later.rows[0].target,'auftrag:550');
  assert.equal(later.rows[0].value,110);
  assert.ok(later.rows.some(x=>x.target==='auftrag:21'));
  assert.ok(check({record:later.body,today:'2027-01-05'}));
});

test('Spätere Vergleiche messen die veröffentlichte Korrektur und addieren diese nicht mehrfach',()=>{
  const first=train(5,[]);
  assert.equal(first.rows[0].value,110);
  const record=first.body,actuals=rows(6,i=>done(i,{date:i===6?'2027-01-20':'2027-01-03'}));
  const second=check({record,actuals,forecasts:[work(7,{due:'2027-01-22'})],today:'2027-01-21'});
  assert.equal(second.rows[0].value,110);
  assert.equal(second.rows[0].adjustedBy,6);
  assert.equal(second.stats[0].mae,110/6);
  const third=check({record:second.body,actuals,today:'2027-01-21'});
  assert.equal(third.changed,false);
  assert.deepEqual(structuredClone(third.body),structuredClone(second.body));
  assert.equal(third.rows.find(r=>r.target==='auftrag:6').actual,120);
});

test('Die Standdauer verschiebt das geschätzte Verkaufsdatum, keine Werkstatttermine',()=>{
  const sale=i=>work(i,{kind:'sales',value:20});
  const record=check({forecasts:rows(5,sale)}).body;
  const actuals=rows(5,i=>done(i,{kind:'sales',value:27}));
  const opts={record,actuals,today:'2027-01-07',forecasts:[{...sale(6),due:'2027-01-28'}]};
  const next=check(opts);
  assert.equal(next.rows[0].value,23);
  assert.equal(next.rows[0].due,'2027-01-31');
  const late=check({...opts,actuals:rows(5,i=>done(i,{kind:'sales',value:10})),forecasts:[{...sale(6),due:opts.today}]});
  assert.equal(late.changed,false);
  assert.equal(train(5,[]).rows[0].due,'2027-01-20');
});
