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
const build=vm.runInNewContext([
  section('function posZwischensumme(','function roundRp('),
  section('function ahJobLines(','// Werkstattfragen'),
  section('function bmPart(','function bmSet('),
  section('function rlGueltigerTag(','function rlBewertung('),
  section('// IX-DATA-START','// IX-DATA-END'),
  section('// R3-CHANCES-START','// R3-CHANCES-END'),
  'r3Chances.build'
].join('\n'));
function salesRow(k,f={},p={}){
  return {k,f,p,key:'a:'+k.id,vkey:'v:'+(f.id||0),name:k.nachname,car:f.modell||'',
    ez:f.erstzulassung||'',km:f.km||null,ok:{wa:false,mail:false}};
}
function fixture(){
  const k={id:1,nachname:'Beispiel'},f={id:23,kundeId:1,modell:'Tiguan',km:165000,naechsteMfk:'2026-12-28',vin:'VIN-1',erstzulassung:'2010-04-02'};
  const p={};
  const row=salesRow(k,{...f,mfk:'2026-12-28'},p);
  const job={id:10,kundeId:1,fahrzeugId:23,status:'fakturiert',datum:'2026-11-10',
    kmAusgang:'185’020',beschreibung:'Bremsen vorne',maengel:[{text:'Ölverlust'}]};
  const bill={id:32,kundeId:1,auftragId:10,status:'bezahlt',datum:'2026-11-11',
    total:1248.10,subtotal:1154.6,bezahlt:20,snapshot:{auftrag:{id:10,fahrzeugId:23},fahrzeug:{vin:'VIN-1'}}};
  const quote={id:11,kundeId:1,fahrzeugId:23,status:'offerte',datum:'2026-12-18',beschreibung:'Reparatur',
    positionen:[{beschreibung:'Arbeit',preis:175,menge:4}],
    material:[{beschreibung:'Material',preis:1100,menge:1,rabatt:20}]};
  const db={kunden:[k],fahrzeuge:[f],auftraege:[job,quote],rechnungen:[bill]};
  const values={admin:true,garage:'g',today:'2026-12-20',rows:[row],billsReady:true,db};
  const run=(opts={})=>structuredClone(build({...values,...opts}));
  return {run,k,f,p,row,job,bill,quote,db,values};
}

test('Verkaufsradar ordnet aktuelle Messungen, Reparaturen und offene Investitionen rein lesend zu',()=>{
  const {run,db,job,values}=fixture();
  db.auftraege.push({...job,id:12,status:'erledigt',datum:'2024-12-20',kmAusgang:'160000'});
  for(const [i,a] of [{datum:'2024-12-19',status:'erledigt',kmAusgang:'159999'},{status:'storniert'},{typ:'intern'},{geloescht:true},{datum:'2027-01-01'}].entries())
    db.auftraege.push({...job,id:30+i,...a});
  const before=structuredClone(values);
  const [row]=run();
  assert.equal(row.repairCount,2);
  assert.equal(row.km,185020);
  assert.equal(row.spend,1248.10);
  assert.equal(row.nextNet,1580);
  assert.equal(row.conflict,false);
  assert.equal(row.p.wish,undefined);
  assert.equal(row.ok.wa,false);
  for(const word of ['Reparaturen','Reparatur','MFK','km','Mängelvermerk','12 Jahre'])assert.match(row.reasons.join(),new RegExp(word));
  assert.deepEqual(values,before);
});

test('Ausdrücklicher Kaufwunsch vor Indizien, auch ohne aktuelles Fahrzeug. Keine FILAKS-Vermischung',()=>{
  const {run,db,row}=fixture();
  const k={id:2,nachname:'Zweite'};
  db.kunden.push(k);
  const wish=salesRow(k,{}, {wish:true,model:'Kodiaq'});
  const rows=run({rows:[row,{...row,key:'f:1'},wish]});
  assert.deepEqual(rows.map(x=>x.key),['a:2','a:1']);
  assert.equal(rows[0].km,null);
  assert.equal(rows[0].nextNet,null);
  assert.equal(rows[0].spend,null);
  assert.match(rows[0].reasons[0],/Kaufwunsch/);
  assert.equal(rows[0].ok.wa,false);
  wish.p.by='2026-12-19';
  assert.match(run({rows:[wish]})[0].reasons[0],/prüfen/);
});

test('Kontaktpause umfasst alle Fahrzeuge des Kunden und berücksichtigt Zürcher Datum, Gerätehinweise und Wiedervorlage',()=>{
  const {k,db,row,p,run}=fixture();
  const other={id:42,kundeId:1,modell:'City'};
  db.fahrzeuge.push(other);
  const rows=[row,salesRow(k,other,p)];
  p.log=[{at:'2025-12-01'},{at:'2026-11-19T23:30:00Z'}];
  p.radarFollow={date:'2026-12-19',note:'Nachfragen'};
  for(const lead of run({rows})){
    assert.equal(lead.lastDate,'2026-11-20');
    assert.match(lead.pause,/30 Tagen/);
  }
  p.log=[];
  const details={42:{kontaktLog:[{datum:'2026-12-16'}]}};
  assert.ok(run({rows,details}).every(x=>x.lastDate==='2026-12-16'&&x.pause));
  details[42].kundeId=5;
  assert.ok(run({rows,details}).every(x=>!x.lastDate&&!x.pause));
  other.recentContact=true;
  assert.ok(run({rows}).every(x=>x.pause));
  other.recentContact=false;
  p.recallAfter='2027-01-07';
  assert.ok(run({rows}).every(x=>x.pause.includes('07.01.2027')));
  p.recallAfter='2026-12-20';
  assert.ok(run({rows}).every(x=>!x.pause));
  p.log=[{at:'2027-01-01'}];
  assert.match(run()[0].pause,/prüfen/);
});

test('Unsichere Messungen und fehlende Rechnungen oder Preise liefern keine falschen Beträge',()=>{
  const {run,row,bill,db,job,quote}=fixture();
  row.f.cost=99999;row.f.next=88888;
  assert.equal(run({billsReady:false})[0].spend,null);
  delete bill.total;
  quote.material[0].preis=0;
  db.auftraege.push({...job,id:55,datum:'2026-08-24',kmAusgang:'200000'});
  const [r]=run();
  assert.equal(r.km,null);
  assert.equal(r.nextNet,null);
  assert.equal(r.spend,null);
  assert.doesNotMatch(r.reasons.join(),/km|Offene Reparatur/);
});

test('Garagen, Zugriffsrechte und eindeutige Zuordnung begrenzen alle Auswertungen',()=>{
  const {run}=fixture();
  for(const change of [{admin:false},{admin:1},{today:'2026-02-30'},{garage:null}])assert.deepEqual(run(change),[]);
  for(const f of [x=>x.k.geloescht=true,x=>x.k.status='inaktiv',x=>x.f.garage_id='andere',x=>x.f.kundeId=2,
      x=>x.db.garage='andere',x=>x.row.p.garageId='andere',x=>x.row.vkey='v:33',x=>x.db.kunden.push({...x.k})]){
    const data=fixture();f(data);assert.deepEqual(data.run(),[]);
  }
  for(const f of [x=>x.bill.kundeId=5,x=>x.job.kundeId=3,x=>x.job.garage_id='fremd',x=>x.job.fahrzeugannahme={job:1,kid:1,fid:23},
      x=>x.db.rechnungen.push({...x.bill,id:87}),x=>x.bill.snapshot.fahrzeug.vin='FREMD',x=>x.bill.snapshot.auftrag.id=4,
      x=>x.quote.material[0].garageId='andere',x=>x.db.fahrzeuge.push({...x.f,id:64}),x=>x.db.auftraege.push({...x.quote,fahrzeugId:9})]){
    const data=fixture();f(data);const [r]=data.run();
    assert.equal(r.conflict,true);
    assert.equal(r.score,0);
    assert.equal(r.spend,null);
    assert.equal(r.nextNet,null);
    assert.equal(r.km,null);
    assert.equal(r.pause,'Zuordnung prüfen');
  }
});

test('Manuelle Korrekturen bleiben erhalten. Veraltete Hinweise und erledigte MFK unterdrücken',()=>{
  const {run,f,job,row,p,db}=fixture();
  f.km=180000;f.naechsteMfk='2026-10-31';row.ez='2014-12-20';
  job.beschreibung='MFK';job.kmAusgang=180000;
  job.datum='2026-09-20';
  db.auftraege.push({...job,id:15,status:'erledigt',maengel:[],datum:'2026-12-02'});
  p.cars={'v:23':{major:false,repeated:false}};
  assert.equal(run()[0].score,0);
  p.cars['v:23'].major=true;
  assert.ok(run()[0].score>0);
});

test('Kontaktdatenwechsel, frühere Halter und gemischte IDs erzeugen keine Zuordnung',()=>{
  const {run,k,db,row,f}=fixture();
  assert.deepEqual(run({rows:[{...row,k:{...k,mobile:'079 999 88 77'}}]}),[]);
  delete f.naechsteMfk;
  const details={23:{kontaktLog:[{datum:'2026-12-01'}],naechsteMfk:'2027-01-05'}};
  assert.match(run({details})[0].reasons.join(),/MFK/);
  assert.equal(run({details})[0].lastDate,'2026-12-01');
  f.besitzHistory=[{kundeId:5,bis:'2023-07-16'}];
  assert.equal(run({details})[0].lastDate,'');
  assert.doesNotMatch(run({details})[0].reasons.join(),/MFK/);
  details[23].kundeId=1;
  assert.equal(run({details})[0].lastDate,'2026-12-01');
  db.auftraege.push({...db.auftraege[0],id:'10',fahrzeugId:72});
  assert.equal(run()[0].conflict,true);
});

test('Laufzeit wächst nicht mit einer wiederholten Suche über die gesamte Auftragsliste pro Fahrzeug',()=>{
  let reads=0;
  const values={admin:true,garage:'g',today:'2026-12-20',billsReady:true,rows:[],db:{kunden:[],fahrzeuge:[],auftraege:[],rechnungen:[]}};
  for(let i=1;i<=200;i++){
    const k={id:i,nachname:'Beispiel '+i},f={id:i,kundeId:i,modell:'Test',km:182000};
    values.rows.push(salesRow(k,f));
    values.db.kunden.push(k);
    values.db.fahrzeuge.push(f);
    values.db.auftraege.push({id:i,kundeId:i,get fahrzeugId(){reads++;return i;},status:'erledigt',datum:'2026-06-01'});
  }
  const result=build(values);
  assert.equal(result.length,200);
  assert.ok(result.every(r=>!r.conflict&&r.km===182000));
  assert.ok(reads<200*20);
});
