const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
function section(start,end){
  const a=html.indexOf(start),b=html.indexOf(end,a);
  assert.ok(a>=0&&b>a,start);
  return html.slice(a,b);
}
const {build,chances,stock}=vm.runInNewContext([
  section('function posZwischensumme(','function roundRp('),
  section('function ahJobLines(','// Werkstattfragen'),
  section('function bmPart(','function bmSet('),
  section('function rlGueltigerTag(','function rlBewertung('),
  section('// IX-DATA-START','// IX-DATA-END'),
  section('// R3-CHANCES-START','// R3-CHANCES-END'),
  section('// R3-STOCK-START','// R3-STOCK-END'),
  section('// G4-SALES-START','// G4-SALES-END'),
  '({build:g4Sales.build,chances:r3Chances,stock:r3Stock})'
].join('\n'));

function fixture(){
  const garage='g1',today='2026-12-20',db={kunden:[],fahrzeuge:[],auftraege:[],rechnungen:[]};
  const ctx={garage,today,db,admin:true},store={},details={},key='a:radar.stock.test';
  const phones=new Map(),sources=[];
  function customer(n,name,p={},car={}){
    const k={id:n,vorname:name,nachname:'Test',mobile:'+41 79 000 00 0'+n,email:n+'@demo.invalid'};
    db.kunden.push(k);
    store['a:'+n]={data:p,rev:1};
    phones.set(stock.phone(k),'a:'+n);
    function add(info){
      const f=info?{id:db.fahrzeuge.length+1,kundeId:n,marke:'VW',modell:'Golf',kennzeichen:'TEST'+n,...info}:{};
      if(f.id)db.fahrzeuge.push(f);
      const row={k,p,f:{...f},name,car:f.modell||'',key:'a:'+n,vkey:'v:'+(f.id||0),ok:{wa:p.wa?.state==='ok',mail:p.mail?.state==='ok'}};
      sources.push(row);
      return row;
    }
    return {k,p,row:add(car),add};
  }
  const wish={model:'Škoda Kodiaq',budget:'32000',gear:'auto',wish:true};
  const a=customer(1,'Sandra',{...wish,trade:'VERTRAULICH'});
  const b=customer(2,'Luca',{...wish,radarFollow:{date:'2026-12-19',note:'INTERN'}},null);
  const c=customer(3,'Paola',{...wish,budget:'15000'});
  const o={marke:'Skoda',modell:'Kodiaq',price:30000,gear:'auto',status:'active'};
  const offer=(key,values)=>{
    const saved=stock.prepare({...ctx,key,values});
    assert.ok(saved.data,saved.error);
    store[key]={data:structuredClone(saved.data),rev:1};
  };
  offer(key,o);
  const snapshot=()=>({garage,today,details,store,phones,offers:stock.build({...ctx,store}),
    rows:chances.build({...ctx,details,rows:sources,billsReady:true})});
  const run=(overrides={})=>Object.fromEntries(structuredClone(build({...ctx,radar:snapshot(),...overrides})).map(x=>[x.kind,x]));
  return {run,ctx,db,store,snapshot,a,b,c,customer,details,offer,o,key};
}

test('Fälligkeit vor Eintausch, je Person nur ein Eintrag pro passendem Fahrzeug, keine Notizen oder Kontaktdaten',()=>{
  const {run,db,store,a,b,c,key}=fixture();
  a.add({modell:'Polo',kennzeichen:'X'});
  const before=structuredClone({db,store});
  const data=run();
  assert.equal(data.calls.level,'attention');
  assert.deepEqual(data.calls.items.map(x=>x.kid),[2,1,3]);
  assert.equal(data.calls.items[0].fid,0);
  assert.match(data.calls.text,/Luca.*19\.12\.2026.*Telefonfreigabe/);
  assert.match(data.calls.detail,/1 überfällig/);
  assert.match(data.calls.items[1].detail,/Eintausch/);
  assert.doesNotMatch(data.calls.items[2].detail,/passt/);
  assert.equal(data.matches.items[0].offer,key);
  assert.match(data.matches.text,/2 passende Kaufwünsche/);
  assert.doesNotMatch(JSON.stringify(data),/INTERN|VERTRAULICH|4179|@demo/);
  assert.deepEqual({db,store},before);
  b.p.radarFollow.date='2026-12-21';
  c.p.by='2026-12-19';
  assert.deepEqual(run().calls.items.map(x=>x.kid),[1]);
});

test('Abmeldungen im Import, Pause, Mehrdeutigkeit, falsche Garage und veraltete Daten blockieren Empfehlungen',()=>{
  for(const state of ['import','stop','pause','number','holder','conflict','inactive','log']){
    const {run,a,b,c,store,db,snapshot}=fixture();
    if(state==='import')store['f:999']={data:{wa:{state:'stop',dest:'0041 (0)79 000 00 01'}}};
    if(state==='stop')a.p.mail={state:'stop',dest:a.k.email};
    if(state==='pause')a.p.recallAfter='2026-12-21';
    if(state==='number')snapshot().phones.set('41790000001',null);
    if(state==='holder')db.fahrzeuge[0].kundeId=3;
    if(state==='conflict')a.row.f.garageId='g2';
    if(state==='inactive')a.k.status='inaktiv';
    if(state==='log')a.p.log=[{at:'2026-12-13T21:00:00Z'}];
    b.p.wish=false;delete b.p.radarFollow;c.p.wish=false;
    const data=run();
    assert.equal(data.calls,undefined,state);
    assert.equal(data.matches,undefined,state);
  }
  const {run,db}=fixture();
  assert.deepEqual(run({admin:false}),{});
  assert.match(run({radar:null}).sales.text,/offen/);
  assert.match(run({today:'2026-12-21'}).sales.text,/offen/);
  assert.match(run({garage:'g2'}).sales.text,/offen/);
  db.garage_id='g2';
  assert.deepEqual(run(),{});
});

test('Nur aktuell verfügbare exakte Treffer, keine eigene Vermittlung und kein Halter im Fahrzeughinweis',()=>{
  const {run,db,a,b,c,offer,key,store,snapshot}=fixture();
  store[key].data.status='sold';
  const car=db.fahrzeuge[0],virtual='a:radar.virtual.'+car.id;
  for(const x of [a,b,c])x.p.model='Golf';
  offer(virtual,{status:'active',vehicleId:car.id,ownerId:1,identity:stock.identity(car),confirmed:true,confirmedOn:'2026-12-18',
    source:'INTERN',until:'2026-12-21',price:20000,gear:'auto'});
  const hit=run();
  assert.match(hit.matches.text,/1 passender Kaufwunsch/);
  assert.doesNotMatch(JSON.stringify(hit.matches),/Sandra|INTERN|TEST1/);
  assert.equal(hit.matches.items[0].offer,virtual);
  assert.doesNotMatch(hit.calls.items.find(x=>x.kid===1).detail,/passt/);
  b.p.model='VW';
  assert.equal(run().matches,undefined);
  b.p.model='Golf';
  const radar=snapshot();
  car.kundeId=3;
  assert.equal(run({radar}).matches,undefined);
  car.kundeId=1;
  store[virtual].data={status:'withdrawn'};
  store[virtual].rev++;
  assert.equal(run({radar}).matches,undefined);
});

test('Terminvorschläge nur bei belegtem Kontaktweg, geprüftem Datum und ohne Reservierung',()=>{
  const {customer,details,run,db}=fixture();
  const wa={state:'ok',dest:'41790000004',source:'Empfang'};
  const d=customer(4,'Anna',{wa});
  const f=d.row.f,car=db.fahrzeuge.at(-1);
  details[f.id]={naechsterService:'2026-12-27'};
  d.row.recall={kind:'Service',when:'2026-12-27'};
  assert.match(run().service.items[0].detail,/Service · 27.12.2026/);
  wa.source='';
  assert.equal(run().service,undefined);
  wa.source='Empfang';wa.dest='41790000003';
  assert.equal(run().service,undefined);
  wa.dest='41790000004';f.booked=true;
  assert.equal(run().service,undefined);
  f.booked=false;
  f.besitzHistory=car.besitzHistory=[{kundeId:9,bis:'2026-12-01'},{kundeId:4,von:'2026-12-02'}];
  assert.equal(run().service,undefined);
  details[f.id].kundeId=4;
  assert.equal(run().service.items[0].kid,4);
  d.p.wa.state='stop';
  assert.equal(run().service,undefined);
});
