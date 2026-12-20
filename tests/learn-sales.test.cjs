const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
function part(key){
  const a=html.indexOf('// '+key+'-START'),b=html.indexOf('// '+key+'-END',a);
  assert.ok(a>0&&b>a,key);
  return html.slice(a,b);
}
const src=[part('R3-STOCK'),part('L5-SALES'),'({stock:r3Stock,sales:l5Sales})'].join('\n');
const {stock,sales}=vm.runInNewContext(src);
const garage='garage-a',today='2026-12-20';
function setup(n=5){
  const db={garageId:garage,kunden:[],fahrzeuge:[]};
  const store={},ctx={garage,today,admin:true,db};
  const index=i=>'a:radar.stock.'+i;
  function add(i,data={},values={}){
    const key=index(i);
    const offer=stock.prepare({...ctx,key,values:{marke:'Toyota',modell:'Yaris',gear:'auto',status:'sold',price:29999,year:2021,km:75000,...data}}).data;
    const input={boughtOn:'2026-11-01',soldOn:'2026-11-24',receipt:'RE-'+i,saleNet:"14'850,25",purchaseNet:'12’000.25',dealVerified:'on',...values};
    const result=sales.prepare({...ctx,key,offer,input,store});
    assert.ok(!result.error,result.error);
    store[key]={rev:(store[key]?.rev||0)+1,data:{...offer,deal:result.deal}};
    return {key,offer,input,deal:result.deal};
  }
  for(let i=0;i<n;i++)add(i);
  const active=add(99,{status:'active'},{boughtOn:'2026-12-15',soldOn:'',receipt:'',saleNet:'',purchaseNet:'',dealVerified:''});
  const radar={garage,today,store,offers:stock.build({...ctx,store})};
  const build=more=>structuredClone(sales.build({...ctx,radar,...more}));
  function refresh(){radar.offers=stock.build({...ctx,store});}
  return {ctx,add,build,store,radar,active,index,refresh};
}

test('Fünf belegte Eigenverkäufe ergeben Dauer und Bruttomarge. Inseratpreise und Verkaufsbelege bleiben getrennt',()=>{
  const {build,radar,active}=setup();
  const before=structuredClone(radar),r=build(),c=r.cards[0];
  assert.equal(r.cards.length,1);
  assert.equal(c.n,5);
  assert.match(c.title,/Toyota Yaris · Automatik/);
  assert.match(c.text,/23 Tage.+2.850\.00 Bruttomarge/);
  assert.equal(c.offer,active.key);
  assert.equal(c.sources.length,5);
  assert.equal(r.forecasts.length,1);
  assert.equal(r.forecasts[0].value,23);
  assert.equal(r.forecasts[0].due,'2027-01-07');
  assert.equal(r.actuals.length,5);
  assert.doesNotMatch(JSON.stringify([r,radar.offers]),/RE-\d|purchase|receipt|1485025/);
  assert.deepEqual(structuredClone(radar),before);
});

test('Keine Kaufempfehlung aus zu wenigen Fällen, Fremdgaragen, nicht eindeutigen Angeboten oder virtuellen Verkäufen',()=>{
  assert.equal(setup(4).build().cards.length,0);
  const unknown=setup(0);
  for(let i=0;i<5;i++)unknown.add(i,{modell:'Unbekannt'});
  unknown.refresh();
  assert.equal(unknown.build().cards.length,0);
  for(const extra of [{admin:false},{admin:'true'},{today:'2026-02-29'},{garage:'b'},{db:{garageId:'b'}}]){
    const r=setup().build(extra);
    assert.deepEqual([r.cards,r.forecasts,r.actuals],[[],[],[]]);
  }
  for(const mutate of [
    (o,d,r)=>{r.rev++;},(o,d,r)=>{r.garageId='b';},(o,d)=>{d.garageId='b';},o=>{o.kind='virtual';},
    o=>{o.status='reserved';},o=>{o.modell='Yaris Cross';},o=>{o.gear='manual';},
    (o,d)=>{d.deal.verified='true';},(o,d)=>{d.deal.receipt='RE-1';},
    (o,d)=>{d.deal.garageId='b';},(o,d)=>{delete d.deal;},(o,d)=>{d.deal.soldOn='2026-12-21';},
    (o,d)=>{d.deal.soldOn='2026-01-01';},(o,d)=>{d.deal.identity='';},
    (o,d,r,a)=>{a.offers.push({...o});}
  ]){
    const f=setup(),o=f.radar.offers[0],r=f.store[o.key];
    mutate(o,r.data,r,f.radar);
    assert.equal(f.build().cards.length,0,String(mutate));
    assert.equal(f.build().forecasts.length,0,String(mutate));
  }
});

test('Modellvarianten, Handschalter und alte Abschlüsse bleiben getrennt. Fehlende Kosten werden nie als null Franken gezählt',()=>{
  const f=setup(4);
  f.add(10,{modell:'Yaris Cross'});
  f.add(11,{gear:'manual'});
  f.add(12,{year:2016},{boughtOn:'2020-04-02',soldOn:'2020-04-18'});
  f.refresh();
  assert.equal(f.build().cards.length,0);
  f.add(13,{marke:'TOYOTA',modell:'yaris'},{purchaseNet:'',saleNet:''});
  f.refresh();
  const {cards,actuals}=f.build();
  assert.equal(cards[0].n,5);
  assert.equal(actuals.length,8);
  assert.doesNotMatch(JSON.stringify(cards),/CHF/);
  assert.match(cards[0].detail,/fünf vollständige/);
});

test('Nur ein bestätigter späterer Abschluss derselben Occasion löst die ursprüngliche Prognose auf',()=>{
  const f=setup(),prediction=f.build().forecasts[0];
  f.add(99,{},{boughtOn:'2026-12-15',soldOn:'2026-12-20',saleNet:'8500'});
  f.refresh();
  const r=f.build();
  assert.equal(r.forecasts.length,0);
  assert.equal(r.actuals.find(a=>a.target===prediction.target).value,5);
  assert.equal(r.cards[0].n,6);
  assert.match(r.cards[0].text,/1.791\.63/);
  f.add(99,{},{boughtOn:'2026-12-16',soldOn:'2026-12-20'});
  f.refresh();
  assert.equal(f.build().actuals.some(a=>a.target===prediction.target),false);
});

test('Bestandsformular bleibt optional. Falsche oder doppelte Angaben liefern keine bestätigten Verkäufe',()=>{
  const f=setup(),{key,offer,input}=f.add(15);
  function submit(patch,change={}){
    return sales.prepare({...f.ctx,key,offer,store:f.store,input:{...input,...patch},...change});
  }
  for(const patch of [{receipt:'RE/1'},{receipt:'  '},{receipt:'<img>'},{boughtOn:'2026-02-29'},{soldOn:'2027-01-01'},
    {soldOn:'2026-10-01'},{purchaseNet:'1e4'},{purchaseNet:'1.111'},{saleNet:0},{saleNet:''},{dealVerified:false}])
    assert.ok(submit(patch).error,JSON.stringify(patch));
  for(const patch of [{offer:{...offer,status:'active'}},{offer:{...offer,gear:''}},{key:'a:radar.virtual.42'},{admin:false}])
    assert.ok(submit({},patch).error);
  assert.equal(submit({}, {input:{}}).deal,undefined);
  assert.equal(submit({dealRemove:'on'}).deal,undefined);
  assert.ok(submit({}).deal.verified);
});

test('Die ursprüngliche Bestätigung ist an das Fahrzeug und die unveränderten Belegdaten gebunden',()=>{
  const f=setup(),{key,offer,input,deal}=f.add(22),base={...f.ctx,key,offer,store:f.store};
  const review={...input};
  delete review.dealVerified;
  const saved=sales.prepare({...base,offer:{...offer,price:15900},input:review});
  assert.deepEqual(saved.deal,deal);
  for(const edit of [{marke:'Opel'},{modell:'Yaris Cross'},{gear:'manual'},{year:2020},{km:102000},{typ:'Kombi'}])
    assert.ok(sales.prepare({...base,offer:{...offer,...edit},input}).error);
  assert.ok(sales.prepare({...base,input:{...review,saleNet:'12999'}}).error);
  assert.ok(sales.prepare({...base,input:{...input,saleNet:'12999'}}).deal.verified);
  assert.ok(sales.prepare({...base,input:{}}).error);
  assert.ok(sales.prepare({...base,input:{boughtOn:input.boughtOn}}).error);
});

test('Unleserliche Lerndaten bleiben bei Preisänderungen geschützt. Korrigieren oder Entfernen wird bewusst bestätigt',()=>{
  const f=setup(),{key,offer,input}=f.add(23),base={...f.ctx,key,offer,store:f.store};
  const r=f.store[key],legacy={...r.data.deal,receipt:'Alt <intern>',extra:'legacy'};
  r.data.deal=legacy;
  const model=sales.initial(f.ctx,{key,rev:r.rev,...offer},r);
  assert.equal(model.conflict,true);
  assert.doesNotMatch(JSON.stringify(model),/intern|legacy/);
  assert.deepEqual(sales.prepare({...base,input:{},offer:{...offer,price:19900}}).deal,legacy);
  assert.ok(sales.prepare({...base,input:{boughtOn:input.boughtOn}}).error);
  assert.ok(sales.prepare({...base,input:{...input,dealVerified:undefined}}).error);
  assert.ok(sales.prepare({...base,input}).deal.verified);
  assert.equal(sales.prepare({...base,input:{dealRemove:'on'}}).deal,undefined);
});
