const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
const start=html.indexOf('// R3-STOCK-START'),end=html.indexOf('// R3-STOCK-END',start);
assert.ok(start>0&&end>start);
const {build,prepare,match,identity,phone}=vm.runInNewContext(html.slice(start,end)+'\nr3Stock');
const today='2026-12-20',until='2027-01-31',garage='garage-a';
const dealer='a:radar.stock.fd5f16aa-a6f0-40dc-bf11-94938e12630a',customer='a:radar.virtual.5';
const input={status:'active',marke:'Toyota',modell:'Yaris Hybrid',typ:'Kleinwagen',km:'12’000',year:'2021',gear:'auto',price:'15’900'};
function fixture(){
  const owner={id:2,vorname:'Test',nachname:'Verkäufer',mobile:'+41 79 000 00 06',email:'test@example.invalid'};
  const car={id:5,kundeId:2,marke:'VW',modell:'Golf',kennzeichen:'BL 12345',vin:'ABCDE',besitzHistory:[{kundeId:2,von:'2020-05-06'}]};
  const db={kunden:[{id:1},owner,{id:3,mobile:'079 000 00 06'},{id:4,email:'Test@example.invalid'}],fahrzeuge:[car]};
  const ctx={db,admin:true,garage,today};
  const values={...input,vehicleId:car.id,ownerId:owner.id,identity:identity(car),confirmed:true,confirmedOn:today,until,source:'Am Empfang'};
  const store={};
  for(const [key,v] of [[dealer,input],[customer,values]]){
    const {data,error}=prepare({...ctx,key,values:v});
    assert.ok(data,error);
    store[key]={data,rev:1};
  }
  const list=(extra={})=>structuredClone(build({...ctx,store,...extra}));
  const submit=(patch={},extra={})=>structuredClone(prepare({...ctx,key:customer,values:{...values,...patch},...extra}));
  return {owner,car,db,ctx,values,store,list,submit};
}
const buyer=(model='Toyota Yaris',p={},id=1)=>({key:'a:'+id,k:{id},p:{wish:true,model,budget:16000,gear:'auto',...p}});

test('Angebote aus dem getrennten Verkaufsbestand validieren, ohne CRM, Kontakte oder Wunsch zu kopieren',()=>{
  const {ctx,store,list}=fixture();
  const before=structuredClone({ctx,store});
  store.filaks={rev:1,data:{rows:[input]}};
  store['a:5']={rev:2,data:{wish:true,model:'Golf',...input}};
  store[dealer].data.notes='INTERN';
  const snapshot=structuredClone({ctx,store});
  const offers=list();
  assert.equal(offers.length,2);
  assert.deepEqual(offers[0],{key:dealer,rev:1,kind:'stock',garageId:garage,...input,price:15900,year:2021,km:12000,excluded:[]});
  assert.equal(offers[1].marke,'VW');
  assert.equal(offers[1].modell,'Golf');
  assert.doesNotMatch(JSON.stringify(offers),/Verkäufer|example\.invalid|079 000|INTERN/);
  assert.deepEqual(structuredClone({ctx,store}),snapshot);
  assert.deepEqual(ctx,before.ctx);
});

test('Nur Geschäftsleitung und aktuelle Garage, nie bei unklaren Schlüsseln oder fehlender Revision',()=>{
  const {ctx,list,submit,store}=fixture();
  for(const extra of [{admin:false},{admin:'true'},{garage:''},{garage:'garage-b'},{today:'2026-02-29'},{db:{...ctx.db,garageId:'garage-b'}}]){
    assert.deepEqual(list(extra),[]);
    if(extra.garage!=='garage-b')assert.ok(submit({},extra).error);
  }
  for(const key of ['filaks','a:1','a:radar.stock.','a:radar.virtual.05','a:radar.virtual.7','f:radar.stock.5']){
    assert.ok(submit({},{key}).error);
  }
  store[dealer].rev=0;
  store[customer].garage_id='garage-b';
  assert.deepEqual(list(),[]);
  const {list:foreign,owner}=fixture();
  owner.garage_id='garage-b';
  assert.deepEqual(foreign().map(a=>a.key),[dealer]);
});

test('Keine virtuelle Vermittlung ohne aktuelle ausdrückliche Zustimmung und Nachweis',()=>{
  const {list,submit,store}=fixture();
  for(const patch of [{confirmed:false},{confirmed:'true'},{confirmedOn:'2026-12-21'},{confirmedOn:'2026-11-31'},
      {until:''},{until:'2026-12-19'},{until:'2027-02-29'},{source:' '},{source:'a'.repeat(161)},{identity:''},{ownerId:1}]){
    assert.ok(submit(patch).error);
    assert.equal(list({store:{[customer]:{rev:2,data:{...store[customer].data,...patch}}}}).length,0);
  }
  assert.equal(list({today:until}).length,2);
  assert.equal(list({today:'2027-02-01'}).length,1);
  const {data}=submit({status:'withdrawn',confirmed:false,source:''},{today:'2027-02-01'});
  assert.deepEqual(data,{kind:'virtual',status:'withdrawn',garageId:garage});
  store[customer]={rev:2,data};
  assert.equal(list().length,1);
});

test('Halterwechsel, Rückwechsel, Dubletten, neues Kennzeichen und geändertes Fahrzeug heben den Treffer auf',()=>{
  for(const change of [
    f=>{f.car.kundeId=1;},f=>{f.car.kennzeichen='BL 789';},f=>{f.car.vin='XXX';},f=>{f.car.marke='Audi';},
    f=>{f.car.besitzHistory.push({kundeId:1,bis:today},{kundeId:2,von:today});},
    f=>{f.car.status='inaktiv';},f=>{f.owner.geloescht=true;},f=>{f.car.garage_id='other';},
    f=>{f.db.kunden.push({...f.owner});},f=>{f.db.fahrzeuge.push({...f.car,id:6});},f=>{f.db.fahrzeuge.push({...f.car,vin:'YYY'});}
  ]){
    const f=fixture();change(f);
    assert.deepEqual(f.list().map(r=>r.key),[dealer]);
    assert.ok(f.submit().error);
  }
  const {car,db,submit}=fixture();
  car.vin='';
  assert.ok(submit({identity:identity(car)}).data);
  db.fahrzeuge.push({...car,id:6,kennzeichen:'BL12345'});
  assert.ok(submit({identity:identity(car)}).error);
});

test('Schweizer Beträge, Eckwerte und unvollständige Angebote',()=>{
  const {submit}=fixture();
  for(const patch of [{year:1885},{year:2028},{year:2020.1},{km:-1},{km:2.2},{km:1e7},{gear:'?'},
    {status:'offen'},{price:0},{price:1.001},{price:false},{price:NaN},{price:'1e4'},{price:'-999'},{price:'10’00'},{price:''}]){
    assert.ok(submit(patch).error,JSON.stringify(patch));
  }
  const {data}=submit({km:'0',year:'',price:"19'999,50",gear:''});
  assert.equal(data.km,0);
  assert.equal(data.year,null);
  assert.equal(data.price,19999.5);
});

test('Modell, Budget und Getriebe müssen passen. Unsichere Merkmale bleiben als Prüfung gekennzeichnet',()=>{
  const {list}=fixture();
  const [offer]=list();
  for(const model of ['Toyota Yaris','Yaris Hybrid','Toyota Yaris Automatik','VW Golf oder Yaris','Yaris / Aygo']){
    const hit=match(buyer(model,{budget:'15’900'}),offer,today);
    assert.equal(hit.exact,true,model);
    assert.doesNotMatch(JSON.stringify(hit),/owner|@|BL 12345|Am Empfang/i);
  }
  for(const row of [buyer('Toyota'),buyer('Kleinwagen'),buyer('Yaris',{budget:''}),buyer('Yaris',{by:'2026-12-01'})]){
    const hit=match(row,offer,today);
    assert.equal(hit.exact,false);
    assert.match(hit.reason,/Prüfen/);
    assert.ok(hit.score<match(buyer(),offer,today).score);
  }
  assert.equal(match(buyer(),{...offer,gear:''},today).exact,false);
  for(const row of [buyer('Yaris',{wish:false}),buyer('Yaris',{wish:'true'}),buyer('Yaris',{budget:15899}),buyer('Yaris',{gear:'manual'}),
    buyer('Yaris',{budget:'???'}),buyer('Yaris Cross'),buyer('Kein Yaris'),buyer('Honda Yaris'),buyer('Yaris Handschalter'),buyer(''),
    {...buyer(),key:'f:1'},{...buyer(),conflict:true},{...buyer(),k:{id:2}},{...buyer(),k:{id:1,garage_id:'other'}}]){
    assert.equal(match(row,offer,today),null,JSON.stringify(row));
  }
  for(const status of ['sold','reserved','withdrawn'])assert.equal(match(buyer(),{...offer,status},today),null);
});

test('Beide Richtungen liefern dieselben Paare ohne Eigenvermittlung oder doppelt erfasste Verkäufer',()=>{
  const {list}=fixture();
  const offers=list(),rows=[buyer(),buyer('Volkswagen Golf'),buyer('Golf',{},2),buyer('VW Golf',{},3),buyer('Golf',{},4)];
  const pairs=[];
  rows.forEach((r,i)=>offers.forEach((o,j)=>{if(match(r,o,today))pairs.push([i,j]);}));
  assert.deepEqual(pairs,[[0,0],[1,1]]);
  const reverse=[];
  offers.forEach((o,j)=>rows.forEach((r,i)=>{if(match(r,o,today))reverse.push([i,j]);}));
  assert.deepEqual(reverse,pairs);
  assert.equal(match(rows[1],offers[1],'2027-02-01'),null);
  assert.equal(match(rows[1],{...offers[1],confirmed:false},today),null);
});

test('Modellvarianten und Umlaute ohne Teilzeichen-Treffer',()=>{
  const [offer]=fixture().list();
  for(const [marke,modell,yes,no] of [['Audi','A3','Audi A 3','Audi A30'],['Škoda','Kodiaq','Skoda Kodiaq','Skoda Karoq'],
    ['Toyota','C-HR','Toyota CHR','Toyota Corolla'],['VW','ID.3','Volkswagen ID3','Volkswagen ID4']]){
    const o={...offer,marke,modell};
    assert.equal(match(buyer(yes),o,today).exact,true);
    assert.equal(match(buyer(no),o,today),null);
  }
});

test('Widersprüchliche Halterhistorie und veraltete Zustimmung sperren Vermittlung, Widerruf bleibt möglich',()=>{
  const {car,submit}=fixture();
  assert.ok(submit({confirmedOn:'2019-01-01'}).error);
  car.besitzHistory[0].kundeId=3;
  assert.ok(submit({identity:identity(car)}).error);
  assert.equal(submit({identity:identity(car),status:'withdrawn'}).data.status,'withdrawn');
});

test('Konkret benannte Wünsche, Zusätze und Modellvarianten werden berücksichtigt',()=>{
  const [offer]=fixture().list();
  assert.equal(match(buyer('Toyota Yaris, Handschalter',{gear:''}),offer,today),null);
  assert.equal(match(buyer('Toyota Yaris, Diesel'),offer,today),null);
  assert.equal(match(buyer(),{...offer,modell:'Yaris Cross'},today).exact,false);
  const tesla={...offer,marke:'Tesla',modell:'Model 3'};
  assert.equal(match(buyer('Model 3'),tesla,today).exact,true);
  assert.equal(match(buyer('Model Y'),tesla,today),null);
  assert.equal(match(buyer('3'),tesla,today).exact,false);
});

test('Fehlende Garagenkennung sperrt Angebote, identische Schweizer Mobilnummern sperren die Eigenvermittlung',()=>{
  const {db,list,store}=fixture();
  db.kunden.push({id:6,mobile:790000006},{id:7,mobile:'+41 (0)79 000 00 06'});
  const [,offer]=list();
  for(const id of [6,7])assert.equal(match(buyer('Golf',{},id),offer,today),null);
  delete store[dealer].data.garageId;
  delete store[customer].data.garageId;
  assert.deepEqual(list(),[]);
});

test('Getrennte Anforderungen sind keine weiteren Modellalternativen',()=>{
  const offer={kind:'stock',marke:'Toyota',modell:'Yaris Hybrid',gear:'auto',price:19000,status:'active',garageId:'g'};
  const find=(wish,attrs={})=>match(buyer(wish,{budget:20000,gear:''}),{...offer,...attrs},today);
  for(const wish of ['Toyota Yaris, nur Handschalter','Yaris; Handschalter','Yaris / 4x4','Yaris, nur Diesel',
      'Toyota Yaris / nur 4 × 4','Yaris / Aygo, nur Handschalter','Yaris; bitte mit Schaltgetriebe',
      'Yaris; nur Allrad','Yaris, mit Diesel','Yaris, nur Automatik; nur Diesel']){
    assert.equal(find(wish),null,wish);
  }
  assert.equal(find('Toyota Yaris, nur Handschalter',{gear:'manual'}).exact,true);
  assert.equal(find('Toyota Yaris, nur Handschalter',{gear:''}).exact,false);
  assert.equal(find('Yaris / Aygo, nur Automatik').exact,true);
  assert.equal(find('Yaris oder Aygo; nur Hybrid').exact,true);
  assert.equal(find('Yaris / 4x4',{modell:'Yaris Hybrid 4x4'}).exact,true);
});

test('Zusätzliche Anforderungen an Alter oder Laufleistung lösen keine direkten Vorschläge aus',()=>{
  const [offer]=fixture().list();
  for(const model of ['Yaris, ab 2023','Yaris / Baujahr 2025','Yaris; Jahrgang 2024','Yaris, max. 10’000 km',
      'Yaris / 8000km','Yaris, 2025','Yaris; Erstzulassung ab 2020','Yaris, nur bis 5’000 km']){
    const hit=match(buyer(model),offer,today);
    assert.equal(hit?.exact,false,model);
    assert.match(hit.reason,/Prüfen/);
  }
});

test('Telefonvergleich vereinheitlicht nur Mobilnummern und verwendet keine E-Mail-Adressen',()=>{
  for(const mobile of ['079 000 00 06','+41 (0)79 000 00 06','0041 79 000 00 06',790000006])
    assert.equal(phone({mobile}),'41790000006');
  assert.equal(phone({email:'test@example.invalid'}),'');
  assert.equal(phone({mobile:'079 123'}),'');
});
