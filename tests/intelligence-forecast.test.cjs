const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
const rules=html.slice(html.indexOf('function rlProfilwert('),html.indexOf('function rlBewertung('));
const forecast=html.split('// IX-FORECAST-START')[1]?.split('// IX-FORECAST-END')[0];
assert.ok(forecast?.includes('const ixForecast='),'Prognoselogik im CRM fehlt');
const calc=vm.runInNewContext(rules+'\n'+forecast+'\nixForecast.build');
const vehicle={id:71,kundeId:2,vin:'WV123'};
const input={db:{auftraege:[]},vehicle,today:'2026-12-20',garage:'a',admin:true};
const row={id:26,kundeId:2,fahrzeugId:71,status:'eingelagert',saison:'winter',umfang:'komplett',einlagerungsNr:'7001',
  ptVL:'5,5',ptVR:5,ptHL:6,ptHR:6,pruefDatum:'2026-12-01',datumEin:'2026-11-28',zustand:'ok'};
const job={id:9,kundeId:2,fahrzeugId:71,status:'geplant',beschreibung:'Service',datum:'2027-01-08',mfkDatum:'2027-01-12'};
const years=[{year:2025,count:1,cost:1400.15},{year:2024,count:2,cost:900.05}];
const model=(patch={},data={})=>calc({...input,...patch},{ok:true,years:[],history:[],...data});
const part=(r,id)=>r.parts.find(p=>p.id===id);
const previous={id:9,title:'Jahresservice',done:true,date:'2025-12-21'};

test('Die Sichtkontrolle bei Annahme ist datiert und ein abgehakter Prüfpunkt keine pauschale Freigabe',()=>{
  const h={...previous,clearAt:input.today,checks:['Bremsen prüfen']};
  const p=model({},{history:[h]});
  assert.equal(part(p,'body').state,'ok');
  assert.equal(part(p,'brakes').state,'unknown');
  assert.match(part(p,'brakes').text,/Bremsen prüfen/);
  assert.equal(part(model({},{history:[{...h,clearAt:previous.date}]}),'body').state,'unknown');
  assert.equal(part(model({},{history:[{...h,damage:'Kratzer'}]}),'body').state,'watch');
});

test('Der leere Zwilling bleibt neutral. Ungültige Zuordnung verhindert sämtliche Ableitungen',()=>{
  const result=model();
  assert.equal(result.parts.length,8);
  assert.ok(result.parts.every(x=>x.state==='unknown'&&x.text&&x.source));
  assert.equal(result.budget.m12,null);
  assert.equal(model({tires:[row]},{ok:false,years}).parts.length,0);
  assert.equal(model({today:'2026-02-30'}).parts.length,0);
});
test('Nächster Service unterscheidet Werkstatttermin, lokalen Eintrag und vorsichtige Schätzung',()=>{
  const pending=part(model({db:{auftraege:[job]},detail:{naechsterService:'2026-12-19'}}),'service');
  assert.equal(pending.date,job.datum);
  assert.match(pending.source,/Abweichenden/);
  assert.equal(part(model({detail:{naechsterService:'2026-12-19'}}),'service').state,'due');
  const estimate=part(model({}, {history:[previous]}),'service');
  assert.match(estimate.text,/Schätzung/);
  assert.equal(estimate.state,'watch');
  assert.equal(estimate.date,'2026-12-21');
  assert.equal(part(model({}, {history:[{...previous,date:'2024-02-29'}]}),'service').date,'2025-02-28');
  for(const title of ['Service und Reifenwechsel','Reifenwechsel & Service','Service + Reifenwechsel']){
    assert.equal(part(model({}, {history:[{...previous,title}]}),'service').date,'2026-12-21');
  }
  for(const title of ['Klimaservice','Service nicht durchgeführt','Getriebeölwechsel','Service abgelehnt','Service zurücksetzen']){
    assert.equal(part(model({}, {history:[{...previous,title}]}),'service').date,'');
  }
  assert.equal(part(model({detail:{naechsterService:previous.date}},{history:[previous]}),'service').date,'');
});
test('MFK wird nie erfunden. Interne, fremde und mehrdeutige Termine werden ausgeblendet',()=>{
  assert.equal(part(model({db:{auftraege:[job]}}),'mfk').date,'2027-01-12');
  for(const fields of [{kundeId:9},{fahrzeugId:99},{vin:'XYZ'},{garage_id:'b'},{status:'offerte'},{auftragstyp:'intern'},
    {geloescht:true},{status:'storniert'},{fahrzeugannahme:{fid:8,job:9,kid:2}}]){
    const result=model({db:{auftraege:[{...job,...fields}]}});
    assert.equal(part(result,'service').date,'');
    assert.equal(part(result,'mfk').date,'');
  }
  assert.equal(part(model({db:{auftraege:[job,job]}}),'mfk').date,'');
  assert.equal(part(model({vehicle:{...vehicle,naechsteMfk:'2026-12-20'}}),'mfk').state,'due');
  assert.equal(part(model({detail:{naechsteMfk:'2026-02-31'}}),'mfk').date,'');
});
test('Offene Empfehlungen, abgeschlossene Arbeiten und Vorschäden haben getrennte Belege',()=>{
  const history=[{...previous,work:['Batterie ersetzen','Getriebe prüfen'],damage:'Kratzer rechts',defects:['Bremsen beobachten']}];
  const r=model({points:[{prio:'dringend',text:'Motorölverlust'},{erledigt:true,text:'Getriebe defekt',prio:'dringend'}]},{history});
  assert.equal(part(r,'engine').state,'due');
  assert.equal(part(r,'brakes').state,'watch');
  assert.equal(part(r,'battery').state,'unknown');
  assert.match(part(r,'battery').source,/Auftrag 9/);
  assert.equal(part(r,'gear').state,'unknown');
  assert.match(part(r,'body').text,/Kratzer/);
});
test('Reifenzustand verlangt gültige Prüfung und vier Messwerte. Null ist keine Leerstelle',()=>{
  const tire=fields=>part(model({tires:[{...row,...fields}]}),'tyres');
  assert.equal(tire({}).state,'ok');
  assert.equal(tire({ptVR:3}).state,'ok');
  for(const fields of [{ptVL:''},{ptHR:'3mm'},{ptVR:'21'},{ptHL:'2,9'},{ptVL:0},{dotHR:'1120'},{pruefDatum:'2027-01-01'},
    {pruefDatum:'2026-02-30'},{datumEin:'2026-12-02'},{zustand:'offen'},{saison:'unbekannt'}])assert.equal(tire(fields).state,'watch');
  assert.match(tire({ptVL:0}).text,/VL 0/);
  assert.equal(tire({zustand:'nok'}).state,'due');
  assert.equal(tire({handlungsbedarf:'Flanke beschädigt'}).state,'due');
  assert.equal(tire({status:'ausgegeben'}).state,'unknown');
});
test('Radsätze bleiben bei Mehrdeutigkeit verborgen. Eindeutige Sommer- und Winterräder separat',()=>{
  const other={...row,id:27,einlagerungsNr:'7002',handlungsbedarf:'Geheim'};
  for(const candidate of [other,{...other,kundeId:5},{...other,fahrzeugId:null},{...other,saison:'sommer',id:26}]){
    const r=model({tires:[row,candidate]});
    assert.match(part(r,'tyres').text,/Zuordnung prüfen/);
    assert.doesNotMatch(JSON.stringify(r),/Geheim|7001/);
  }
  const r=model({tires:[row,{...other,saison:'sommer'}]});
  assert.equal(r.tyres.length,2);
  assert.equal(part(r,'tyres').state,'due');
  assert.equal(model({tires:[{...row,garage_id:'b'}]}).tyres.length,0);
});
test('Archivierte Profiltiefen ändern die aktuelle Beurteilung nie. Keine Extrapolation über Sätze hinweg',()=>{
  const old={...job,status:'fertig',datum:previous.date,reifenwechsel:{store:'winter',profiles:['2.5','3','4','4'],replace:true}};
  const r=model({db:{auftraege:[old]},tires:[row]},{history:[previous]});
  assert.equal(r.tyres.length,2);
  assert.match(r.tyres[1].text,/VL 2.5/);
  assert.match(r.tyres[1].source,/Auftrag 9/);
  assert.equal(part(r,'tyres').state,'ok');
  assert.equal(model({db:{auftraege:[old]}}).tyres.length,0);
  const midnight={...old,reifenwechsel:{...old.reifenwechsel,at:'2025-12-21T23:45:00Z'}};
  assert.match(model({db:{auftraege:[midnight]}},{history:[previous]}).tyres[0].title,/22\.12\.2025/);
});
test('Halterwechsel schützt lokale Notizen. Werkstatt bekommt weder private Empfehlungen noch das Budget',()=>{
  const detail={naechsteMfk:'2024-12-12',reifen:{bemerkungen:'Geheim'}},points=[{text:'Batterie Geheim'}];
  const changed=model({vehicle:{...vehicle,besitzHistory:[{kundeId:7,bis:'2025-03-03'}]},detail,points});
  assert.doesNotMatch(JSON.stringify(changed),/Geheim|12.12.2024/);
  const limited=model({detail,points,admin:false,tires:[row]},{years});
  assert.doesNotMatch(JSON.stringify(limited),/Geheim|12.12.2024|7001|2300|1150/);
  assert.equal(limited.budget.m12,null);
  assert.equal(limited.budget.m24,null);
});
test('Zwei vollständige Rechnungsjahre ergeben einen Richtwert. Aktuelles Jahr, Lücken und Konflikte werden nicht hochgerechnet',()=>{
  const r=model({}, {years:[{year:2026,count:3,cost:3800},...years]});
  assert.equal(r.budget.m12,1150);
  assert.equal(r.budget.m24,2300);
  assert.match(r.budget.source,/2024 und 2025/);
  for(const d of [{years:[years[0]]},{years,conflict:true},{years:[years[0],{...years[1],missing:1}]},
    {years:[years[0],{...years[1],cost:null}]}]){
    assert.equal(model({},d).budget.m12,null);
  }
});
test('Abfragen verändern weder Quelldaten noch Reihenfolgen',()=>{
  const args={...input,tires:[row],points:[{text:'Motor prüfen'},{text:'Bremsen',prio:'dringend'}],db:{auftraege:[job]}};
  const data={ok:true,years,history:[previous]};
  const before=JSON.stringify([args,data]);
  calc(args,data);
  assert.equal(JSON.stringify([args,data]),before);
});

test('29 · Montierter Satz hat Vorrang vor einer alten Karteinotiz',()=>{
 const mounted={...row,status:'ausgegeben',amFahrzeug:true,ptHR:2.5,einlagerungsNr:null};
 const p=model({tires:[mounted],detail:{reifen:{profilHR:8}}});
 assert.equal(p.tyres.length,1);assert.match(p.tyres[0].title,/Am Fahrzeug/);
 assert.equal(part(p,'tyres').state,'watch');assert.match(part(p,'tyres').text,/Unter 3 mm/);
 assert.doesNotMatch(model({tires:[{...mounted,kundeId:77}]}).tyres[0].text,/Unter 3 mm/);
});
