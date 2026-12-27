const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');

const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
function section(name,end){
  const start=html.indexOf('function '+name+'('),stop=html.indexOf(end,start);
  assert.ok(start>=0&&stop>start,name);
  return html.slice(start,stop);
}
const day='2026-12-18',env={isoDate:()=>day};
vm.runInNewContext([
  section('rlProfilwert','function stRlTip('),
  section('rlTodayMatches','function renderReifenlager('),
  section('rwIsChange','function rwSummary('),
  section('rvCandidates','// Ende der Reifenauswahl')
].join('\n'),env);

const customers=[{id:10,vorname:'Lina',nachname:'Test'},{id:11,nachname:'Probe'}];
const cars=[20,21].map(id=>({id,kundeId:10,marke:'Test',modell:'Auto',kennzeichen:'BL '+id}));
const row={ersatzAchse:'all',groesseSyncHinten:true,id:1,kundeId:10,fahrzeugId:20,status:'eingelagert',saison:'winter',umfang:'komplett',
  regal:'A-11',einlagerungsNr:'1001',ptVL:'2,5',ptVR:5,ptHL:5,ptHR:5,datumEin:'2026-10-20',zustand:'ok'};
const good={...row,id:2,einlagerungsNr:'1002',saison:'sommer',ptVL:3};
const job={id:101,kundeId:10,fahrzeugId:20,datum:day,status:'geplant',beschreibung:'Radwechsel',ankunft:'08:15'};
const cases=(rows=[row],orders=[],details={},vehicles=cars,clients=customers)=>
  env.rvCandidates(rows,orders,vehicles,clients,details,day);

test('Grenzwert 3 mm, Nullwert und Dezimalkomma bleiben unterscheidbar',()=>{
  assert.equal(cases()[0].min,2.5);
  assert.equal(cases([{...row,ptHR:0}])[0].min,0);
  for(const ptVL of [3,'3.0','3,5',null,undefined,' ','—','2x','-1']){
    assert.equal(cases([{...row,ptVL}]).length,0,String(ptVL));
  }
  assert.equal(cases([{...row,status:'ausgegeben'}]).length,0);
});

test('Digital gemeldeter Ersatzbedarf zählt auch ohne Messwerte oder bei gutem Profil',()=>{
  const noDepth={...good,ptVL:null,ptVR:'',ptHL:'',ptHR:null,zustand:'nok',handlungsbedarf:'Ersatz notwendig'};
  const [c]=cases([noDepth]);
  assert.equal(c.min,null);
  assert.ok(c.reasons.length);
  assert.equal(cases([{...good,zustand:'nok'}]).length,1);
  assert.equal(cases([{...good,handlungsbedarf:'Seitenwand prüfen'}]).length,1);
});

test('Alte DOT und Empfehlungen am Fahrzeug bleiben als Prüfhinweis sichtbar',()=>{
  assert.equal(cases([{...good,dotHR:'1121'}]).length,1);
  for(const dotHR of ['1122','1128','0020','5420','112','defekt','']){
    assert.equal(cases([{...good,dotHR}]).length,0,dotHR);
  }
  for(const reifen of [{baujahr:2021},{bemerkungen:'Profil prüfen'},{profilHL:'1,5'}]){
    const [c]=cases([],[],{20:{reifen}});
    assert.ok(c.safe&&!c.stock&&c.reasons.length);
  }
  assert.equal(cases([],[],{20:{reifen:{baujahr:'2022',bemerkungen:' ',profilHL:'3'}}}).length,0);
});

test('Pro Radsatz ein eigener Kontaktstatus, stabil bei Lageränderungen und getrennt bei anderem Satz oder Halter',()=>{
  const summer={...good,ptHL:1};
  const list=cases([row,summer],[],{20:{reifen:{saison:'allwetter',profilHL:2}}});
  assert.equal(list.length,3);
  assert.equal(new Set(list.map(c=>c.key)).size,3);
  const key=cases()[0].key;
  assert.equal(cases([{...row,regal:'B-22'}])[0].key,key);
  for(const change of [{einlagerungsNr:'1003'},{datumEin:'2026-12-17'},{saison:'sommer'}])assert.equal(cases([{...row,...change}])[0].key,key);
  for(const change of [{id:3},{fahrzeugId:21}]){
    assert.notEqual(cases([{...row,...change}])[0].key,key,JSON.stringify(change));
  }
  assert.notEqual(cases([{...row,kundeId:11}],[],{},[{...cars[0],kundeId:11}])[0].key,key);
});

test('Bei falscher Halterzuordnung, inaktivem Kunden oder fehlendem Fahrzeug keine sichere Verkaufsaktion',()=>{
  for(const list of [
    cases([{...row,kundeId:11}],[job]),
    cases([row,{...good,id:row.id}],[job]),
    cases([{...row,id:null}],[job]),
    cases([row],[job],{},cars,[{...customers[0],status:'inaktiv'}]),
    cases([row],[job],{},[{...cars[0],geloescht:true}]),
    cases([row],[job],{},[])
  ]){
    assert.ok(list.every(c=>!c.safe&&!c.appointment&&!c.offer));
  }
  assert.equal(cases([],[],{20:{reifen:{profilHL:1}}},[{...cars[0],status:'inaktiv'}]).length,0);
});

test('Auch ein mängelfreier zweiter Satz verhindert eine automatische Terminzuteilung',()=>{
  const [ambiguous]=cases([row,good],[job]);
  assert.ok(ambiguous.uncertain&&!ambiguous.appointment);
  const [winter]=cases([row,good],[{...job,beschreibung:'Winterräder montieren'}]);
  assert.equal(winter.appointment?.id,job.id);
  assert.ok(!winter.uncertain);
  const [summer]=cases([row,good],[{...job,beschreibung:'Sommerräder montieren'}]);
  assert.ok(!summer.appointment);
  const [duplicate]=cases([row],[job,{...job,id:102,ankunft:'15:00'}]);
  assert.ok(duplicate.uncertain&&!duplicate.appointment);
  const later={...job,id:103,datum:'2026-12-22'};
  const [reserved]=cases([{...row,bereitstellung:env.rlPrepKey(later,row)}],[job,later]);
  assert.ok(reserved.uncertain&&!reserved.appointment);
});

test('Nur echte bevorstehende Radwechsel zählen, auch bei blockierter Bereitstellung',()=>{
  const later={...job,id:102,datum:'2026-12-21',beschreibung:'Service',positionen:[{typ:'arbeit',beschreibung:'Radwechsel'}]};
  const excluded=[{status:'offerte'},{status:'storniert'},{status:'fertig'},{geloescht:true},{auftragstyp:'intern'},
    {reifenwechsel:{mounted:'winter'}},{datum:'2026-12-33'},
    {datum:'2026-12-17'},{fahrzeugId:21},{beschreibung:'Service'},{beschreibung:'Räder nur einlagern',reifenhotel:true},
    {beschreibung:'Service',positionen:[{typ:'material',beschreibung:'Radwechsel'}]}];
  const jobs=excluded.map((change,i)=>({...job,id:110+i,...change}));
  const marked={...row,zustand:'nok',handlungsbedarf:'Ersatz notwendig'};
  const before=JSON.stringify([marked,jobs]);
  assert.ok(!cases([marked],jobs)[0].appointment);
  assert.equal(cases([marked],[later,...jobs])[0].appointment?.id,later.id);
  assert.equal(cases([marked],[later,job])[0].appointment?.id,job.id);
  assert.equal(JSON.stringify([marked,jobs]),before);
});

test('Termine zuerst nach Ankunft, dann die restlichen Sätze nach Profiltiefe',()=>{
  const earlier={...job,id:102,fahrzeugId:21,ankunft:'7:05'};
  const second={...row,id:2,fahrzeugId:21,einlagerungsNr:'1002'};
  const extra=[22,23].map(id=>({...cars[0],id}));
  const rest=extra.map(({id},i)=>({...row,id:i+3,fahrzeugId:id,ptVL:1-i}));
  const result=cases([...rest,row,second],[job,earlier],{},[...cars,...extra]);
  assert.deepEqual(Array.from(result,c=>c.r.id),[2,1,4,3]);
});

test('Gemischte Reifendimensionen ergeben getrennte, unbepreiste Materialpositionen',()=>{
  const mixed={...row,breite:'225',quer:'45',rad:'R18',groesseSyncHinten:false,
    breiteH:'255',querH:'40',radH:'R18',ptVL:1,ptVR:1,ptHL:1,ptHR:1};
  const [{lines}]=cases([mixed]);
  assert.equal(lines.length,2);
  assert.match(lines[0].beschreibung,/225.*45.*18/);
  assert.match(lines[1].beschreibung,/255.*40.*18/);
  assert.ok(lines.every(p=>p.menge===2&&!p.preis));
});

test('Scan verwendet den Index der angebotenen Achse und erfindet keine fehlende Markierung',()=>{
  const mixed={...row,scanVersion:1,breite:'225',quer:'45',rad:'R18',groesseSyncHinten:false,
    lastindex:'95',speedindex:'Y',xl:true,lastindexH:'101',speedindexH:'W',xlH:false,
    breiteH:'255',querH:'40',radH:'R18',ptVL:1,ptVR:1,ptHL:1,ptHR:1};
  const [{lines}]=cases([mixed]);
  assert.match(lines[0].beschreibung,/95Y XL/);
  assert.match(lines[1].beschreibung,/101W/);
  assert.doesNotMatch(lines[1].beschreibung,/95Y|XL/);
  const [partial]=cases([{...mixed,lastindexH:'',speedindexH:''}]);
  assert.doesNotMatch(partial.lines[1].beschreibung,/95Y|XL/);
});

test('Vorhandene Offerte nur für denselben Satz, Kunden und Wagen öffnen',()=>{
  const offer={...job,status:'offerte',reifenOfferte:cases()[0].key};
  assert.equal(cases([row],[offer])[0].offer?.id,offer.id);
  for(const change of [{geloescht:true},{status:'storniert'},{kundeId:11},{fahrzeugId:21},{reifenOfferte:'fremd'}]){
    assert.ok(!cases([row],[{...offer,...change}])[0].offer,JSON.stringify(change));
  }
});

test('Alte Reifendaten am Fahrzeug bleiben nach einem Halterwechsel gesperrt',()=>{
  const changed=[{...cars[0],besitzHistory:[
    {kundeId:11,bis:'2026-11-01'},{kundeId:10,von:'2026-11-01',bis:null}
  ]}];
  const fromVehicle=values=>cases([],[],{20:{reifen:{profilVL:2,...values}}},changed)[0];
  for(const values of [{},{erfasstAm:'2026-10-30'},{erfasstAm:'2026-11-01'},{kundeId:11,erfasstAm:day}]){
    const c=fromVehicle(values);
    assert.ok(!c.safe&&c.uncertain);
  }
  assert.ok(fromVehicle({erfasstAm:'2026-11-02'}).safe);
  assert.ok(fromVehicle({kundeId:10,erfasstAm:'2026-11-01'}).safe);
});

test('Umgewandelte Offerte wird am richtigen Satz als Auftrag erkannt, Storno nicht',()=>{
  const booked={...job,reifenOfferte:cases()[0].key};
  const [c]=cases([row],[booked]);
  assert.equal(c.order.id,booked.id);
  assert.ok(!c.offer);
  for(const change of [{geloescht:true},{status:'storniert'},{typ:'intern'},{kundeId:11},{fahrzeugId:21},{reifenOfferte:'fremd'}]){
    assert.ok(!cases([row],[{...booked,...change}])[0].order);
  }
});

test('Ein Radwechsel am Fahrzeug ist keine Bestätigung für die Montage des erfassten Satzes',()=>{
  const d={20:{reifen:{saison:'sommer',profilVL:1}}};
  const [c]=cases([], [job],d);
  assert.equal(c.vehicleDay,day);
  assert.ok(c.uncertain&&!c.appointment);
  for(const change of [{kundeId:11},{fahrzeugId:21},{status:'storniert'},{beschreibung:'Kein Radwechsel'},{datum:'2026-12-16'}]){
    assert.ok(!cases([], [{...job,...change}],d)[0].vehicleDay);
  }
});

test('Persönliche Entwürfe verwenden nur geprüfte Daten und die Sprache des Kunden',()=>{
  vm.runInNewContext(section('rvMessage','function closeRlVerkauf('),env);
  env.GARAGE={name:'Testgarage'};
  env.CURRENT_GARAGE={name:'Testgarage Nord'};
  env.formatDateDE=()=> '18.12.2026';
  const [c]=cases([{...row,zustand:'nok',ersatzbedarf:true,pruefDatum:day,handlungsbedarf:'interner Text'}],[job]);
  for(const [messageLang,greeting] of [['de','Hallo Lina'],['it','Ciao Lina'],['fr','Salut Lina']]){
    const text=env.rvMessage(c,{messageLang,tone:'du'});
    for(const part of [greeting,'18.12.2026','Testgarage Nord','2.5 mm','STOP'])assert.ok(text.includes(part),text);
    assert.doesNotMatch(text,/interner Text|undefined/);
    const ambiguous=cases([row,good],[job])[0];
    assert.doesNotMatch(env.rvMessage(ambiguous,{messageLang}),/18\.12\.2026/);
  }
  assert.match(env.rvMessage({...c,state:'sent'},{}),/Haben Sie noch Fragen/);
  assert.match(env.rvMessage({...c,offer:job},{}),/Offerte für neue Reifen schicken/);
});

test('Satz ohne Lagernummer behält die offene Offerte bei der ersten Lagerbuchung',()=>{
  const mounted={...row,status:'ausgegeben',amFahrzeug:true,einlagerungsNr:undefined,datumEin:'',regal:''};
  const [c]=cases([mounted]);
  assert.ok(c.safe&&c.linked&&!c.stock);
  const offer={...job,status:'offerte',reifenOfferte:c.key};
  assert.equal(cases([{...mounted,datumAus:day}],[offer])[0].offer?.id,offer.id);
  assert.equal(cases([row],[offer])[0].offer?.id,offer.id);
  assert.equal(cases([{...row,id:3}],[offer])[0].offer,null);
  assert.equal(cases([row],[{...offer,fahrzeugId:21}])[0].offer,null);
  assert.equal(cases([row],[{...offer,status:'fertig'}])[0].order.id,offer.id);
  assert.equal(cases([row],[{...offer,status:'storniert'}])[0].offer,null);
});
