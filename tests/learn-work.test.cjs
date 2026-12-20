const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
const source=html.split('// L5-WORK-START')[1]?.split('// L5-WORK-END')[0];
assert.ok(source?.includes('const l5Work='));
const build=vm.runInNewContext(source+'\nl5Work.build');

function fixture(count=6){
  const db={garageId:'bl',kunden:[{id:1}],fahrzeuge:[{id:1,kundeId:1,marke:'Skoda',modell:'Octavia',vin:'FRAME'}],auftraege:[],rechnungen:[]};
  const line={typ:'arbeit',beschreibung:'Zahnriemenwechsel',menge:3,preis:175};
  const option={typ:'arbeit',beschreibung:'Wasserpumpe ersetzen',menge:1,preis:175};
  const template={kundeId:1,fahrzeugId:1,beschreibung:line.beschreibung,geplantH:3};
  const day=i=>new Date(Date.parse('2026-01-01')+(i-1)*86400000).toISOString().slice(0,10);
  for(let i=1;i<=count;i++){
    const datum=day(i);
    db.auftraege.push({...template,id:i,datum,status:'fakturiert',positionen:[{...line}],
      zeiterfassung:[{mechanikerName:'Lernteam',start:datum+'T07:00:00Z',stop:datum+'T11:00:00Z'}]});
    db.rechnungen.push({id:i,auftragId:i,kundeId:1,datum,status:'bezahlt',
      positionen:[{...line},...i%3?[{...option}]:[]],
      snapshot:{auftrag:{id:i,fahrzeugId:1},fahrzeug:{vin:'FRAME',marke:'Skoda',modell:'Octavia'}}});
  }
  const open={...template,id:100,datum:'2026-12-21',status:'geplant',positionen:[{...line}]};
  db.auftraege.push(open);
  const run=extra=>JSON.parse(JSON.stringify(build({db,garage:'bl',admin:true,today:'2026-12-20',
    now:Date.parse('2026-12-20T22:30:00Z'),billsReady:true,...extra})));
  return {db,open,run,option};
}
const work=r=>r.cards.find(x=>x.area==='work');
const extra=r=>r.cards.find(x=>x.option);
const deviation=r=>r.cards.find(x=>x.id.startsWith('quote:plan:'));

test('Aus eindeutigen Aufträgen lernen, ohne den CRM-Bestand zu ändern',()=>{
  const {db,run}=fixture(),backup=structuredClone(db);
  const r=run();
  assert.deepEqual(db,backup);
  assert.equal(work(r).value,240);
  assert.equal(work(r).n,6);
  assert.equal(work(r).sources.length,5);
  assert.equal(work(r).jobId,100);
  assert.match(work(r).text,/180 Min/);
  assert.match(deviation(r).text,/6 von 6/);
  assert.equal(extra(r).option,'Wasserpumpe ersetzen');
  assert.match(extra(r).text,/4 von 6/);
  assert.equal(r.forecasts.length,1);
  assert.equal(r.actuals.length,6);
  assert.equal(r.forecasts[0].group,work(r).id);
  assert.equal(r.forecasts[0].due,'2026-12-21');
  assert.equal(new Set(r.cards.map(x=>x.id)).size,3);
  assert.ok(r.cards.every(x=>!x.id.includes('Skoda')&&!x.id.includes('FRAME')));
  db.auftraege.reverse();db.rechnungen.reverse();
  assert.deepEqual(run(),r);
});

test('Rechte und Garagengrenzen, eindeutige Kunden, VIN und Belegzuordnung',()=>{
  const {run}=fixture();
  for(const delta of [{admin:1},{admin:false},{garage:'fremd'},{today:'2026-02-29'}])assert.equal(run(delta).cards.length,0);
  for(const mutate of [
    db=>db.fahrzeuge.push({...db.fahrzeuge[0],id:9}),
    db=>db.kunden.push({id:1}),
    db=>db.fahrzeuge[0].kundeId=2,
    db=>db.fahrzeuge[0].besitzHistory=[{kundeId:2,bis:'2026-08-01'}],
    db=>db.fahrzeuge[0].garageId='fremd',
    db=>db.auftraege.push({...db.auftraege[0]}),
    db=>db.auftraege[0].auftragstyp='intern',
    db=>db.auftraege[0].positionen[0].garage_id='fremd',
    db=>db.auftraege[0].zeiterfassung[0].garage_id='fremd',
    db=>db.rechnungen[0].snapshot.fahrzeug.vin='FALSCH',
    db=>db.rechnungen[0].positionen[0].auftragId=7,
    db=>db.auftraege[0].zeiterfassung[0].fahrzeugId=8,
    db=>db.auftraege[0].positionen[0].kundeId=8,
    db=>db.fahrzeuge[0].modell='Unbekannt',
    db=>db.rechnungen[0].snapshot.auftrag.id=4,
    db=>db.rechnungen[0].status='storniert',
    db=>db.rechnungen.push({...db.rechnungen[0],id:200}),
    db=>db.rechnungen[0].positionen[0].garageId='fremd',
    db=>db.auftraege[0].status='in_arbeit',
    db=>db.auftraege[0].datum='2022-01-01'
  ]){
    const f=fixture(5); mutate(f.db);
    assert.equal(f.run().cards.length,0,String(mutate));
  }
});

test('Unter fünf Fällen oder bei schwankender Dauer keine Zeitschätzung',()=>{
  assert.equal(fixture(4).run().cards.length,0);
  const {db,run}=fixture(5);
  const stamp=db.auftraege[0].zeiterfassung[0];
  for(const stop of [null,'','2026-01-01T05:00:00Z','2026-01-01T12:00:00','2027-01-01T12:00:00Z']){
    stamp.stop=stop;assert.equal(work(run()),undefined);
  }
  stamp.stop='2026-01-01T19:00:00Z';
  assert.equal(work(run()),undefined);
  stamp.stop='2026-01-01T11:00:00Z';
  db.auftraege[0].zeiterfassung.push({...stamp});
  assert.equal(work(run()),undefined);
});

test('Zusatzpositionen nur bei abgeglichenen Belegen, je Rechnung einmal und nie doppelt vorschlagen',()=>{
  const {db,run,open,option}=fixture();
  assert.equal(extra(run({billsReady:false})),undefined);
  db.rechnungen[0].positionen.push({...option});
  assert.match(extra(run()).text,/4 von 6/);
  open.positionen.push(option);
  assert.equal(extra(run()),undefined);
  assert.equal(run().forecasts.length,0);
  open.positionen.pop();
  db.rechnungen.forEach(b=>b.positionen=b.positionen.slice(0,1));
  assert.equal(extra(run()),undefined);
  assert.equal(work(run()).value,240);
});

test('Passender gespeicherter Auftrag, neue Offerte und Entwurf ohne Datum',()=>{
  const {run,open}=fixture();
  assert.match(work(run()).text,/Auftrag 100 mit/);
  open.status='offerte';
  assert.match(work(run()).text,/Offerte 100 mit/);
  assert.equal(run().forecasts.length,0);
  assert.ok(run().cards.every(c=>c.jobId===open.id));
  const draft={...open,id:0,datum:''};
  const r=run({draft});
  assert.equal(r.cards.length,3);
  assert.ok(r.cards.every(c=>c.draft&&c.jobId===0));
  assert.equal(r.forecasts.length+r.actuals.length,0);
  for(const fields of [{status:'fertig'},{id:9999},{fahrzeugId:5},{kundeId:2},{positionen:[{typ:'arbeit',beschreibung:'Anderer Auftrag'}]}])
    assert.equal(run({draft:{...draft,...fields}}).cards.length,0);
});

test('Nur der ursprüngliche Arbeitsumfang kann dieselbe Prognose abschliessen',()=>{
  const {run,open}=fixture();
  const [forecast]=run().forecasts;
  open.status='erledigt';
  open.zeiterfassung=[{start:'2026-12-21T10:00:00Z',stop:'2026-12-21T13:30:00Z'}];
  assert.equal(run().actuals.length,6);
  const after=()=>run({today:'2026-12-22',now:Date.parse('2026-12-22T00:00:00Z')}).actuals.find(x=>x.target===forecast.target);
  assert.deepEqual(after(),{kind:'work',target:forecast.target,value:210,date:open.datum});
  open.positionen[0].beschreibung='Ölwechsel';
  assert.equal(after(),undefined);
});

test('Nur die letzten 30 gültigen Fälle und keine Schätzung aus einem fremden Motor',()=>{
  const {db,run,open}=fixture(40);
  const first=work(run());
  assert.equal(first.n,30);
  db.fahrzeuge.push({...db.fahrzeuge[0],id:2,vin:'OTHER',motor:'2.0 TDI'});
  open.fahrzeugId=2;
  assert.equal(work(run()).jobId,undefined);
  assert.equal(run().forecasts.length,0);
});

test('Zürcher Tagesgrenze und konfliktfreie Übernahme von Zeitstempeln',()=>{
  const {db,run}=fixture(6);
  const job=db.auftraege[0];
  job.zeiterfassung=[{start:'2025-12-31T23:00:00Z',stop:'2026-01-01T03:00:00Z',mechanikerId:88,mechanikerName:'Lernteam'}];
  assert.equal(work(run()).n,6);
  db.auftraege[1].zeiterfassung=[{start:'2025-12-31T23:30:00Z',stop:'2026-01-01T03:00:00Z',mechanikerName:'Lernteam'}];
  db.auftraege[1].datum=job.datum;
  assert.equal(work(run()),undefined);
  assert.equal(extra(run()),undefined);
});

const quoted=result=>result.cards.find(c=>c.id.startsWith('quote:saved:'));
function quoteCycle(n=5){
  const f=fixture(0),{db,open,run}=f;
  const offers=Array.from({length:n},(_,i)=>({...structuredClone(open),status:'offerte',id:200+i,datum:''}));
  db.auftraege.push(...offers);
  const quoteRecord=run().quoteBody;
  function complete(){
    offers.forEach((a,i)=>{
      const datum='2027-01-'+String(i+1).padStart(2,'0');
      Object.assign(a,{status:'erledigt',datum,geplantH:4,
        zeiterfassung:[{start:datum+'T07:00:00Z',stop:datum+'T11:00:00Z'}]});
    });
  }
  const after=delta=>run({today:'2027-01-24',now:Date.parse('2027-01-24T08:00:00Z'),quoteRecord,...delta});
  return {...f,offers,quoteRecord,complete,after};
}

test('Erste Planzeit der gespeicherten Offerte bleibt nach Termin- und Planänderung erhalten',()=>{
  const {run,offers,quoteRecord,complete,after,open}=quoteCycle();
  assert.equal(quoteRecord.rows.length,5);
  assert.ok(!/Octavia|Zahnriemen|FRAME/.test(JSON.stringify(quoteRecord)));
  offers[0].geplantH=5;
  assert.equal(run({quoteRecord}).quoteBody,undefined);
  complete();
  const result=after();
  assert.equal(result.quoteBody,undefined);
  assert.equal(deviation(result),undefined);
  const card=quoted(result);
  assert.equal(card.n,5);
  assert.match(card.text,/5 von 5.*länger.*Offerte/);
  assert.ok(card.sources.every(t=>t.includes('180 Min.')&&t.includes('240 Min.')));
  const draft={...open,id:0,status:'offerte',datum:''};
  assert.ok(quoted(after({draft})).draft);
  assert.equal(after({draft}).quoteBody,undefined);
  assert.equal(quoted(after({quoteRecord:undefined})),undefined);
});

test('Offertvergleich stoppt bei anderem Umfang, Identitätswechsel, unpassender Zeit oder weniger als fünf Fällen',()=>{
  const small=quoteCycle(4);small.complete();assert.equal(quoted(small.after()),undefined);
  for(const change of [
    a=>a.positionen[0].menge=2,
    a=>a.beschreibung='Weitere Arbeit',
    a=>a.positionen.push({...a.positionen[0],beschreibung:'Zusatzarbeit'}),
    (a,db)=>{db.fahrzeuge.push({...db.fahrzeuge[0],id:2,vin:'NEW'});a.fahrzeugId=2;},
    (a,db)=>{db.fahrzeuge[0].vin='CHANGED';},
    (a,db)=>db.auftraege.push({...a}),
    a=>a.zeiterfassung[0].stop=null,
    (a,db)=>db.rechnungen.push({id:1,datum:a.datum,auftragId:a.id,kundeId:1,status:'bezahlt',
      positionen:[...a.positionen,{typ:'arbeit',beschreibung:'Zusatzarbeit',menge:1,preis:170}]}),
    (a,db,record)=>record.rows[0][3]='2027-01-03'
  ]){
    const f=quoteCycle();f.complete();change(f.offers[0],f.db,f.quoteRecord);
    assert.equal(quoted(f.after()),undefined,String(change));
  }
});

test('Fehlerhafte oder fremde Offertdaten weder verwerten noch überschreiben, Entwürfe nie protokollieren',()=>{
  const {quoteRecord:q,complete,after,db,open,run}=quoteCycle();
  assert.equal(run({draft:{...open,id:0,status:'offerte'}}).quoteBody,undefined);
  complete();
  db.auftraege.push({...open,id:66,status:'offerte'});
  for(const quoteRecord of [null,{},false,{...q,garageId:'andere'},{...q,unknown:1},
    {...q,rows:[...q.rows,q.rows[0]]},{...q,rows:[...q.rows,[10,'x',10,'2027-01-01']]},
    {...q,rows:[...q.rows,[999,'abcdef0123456789',0,'2027-01-01']]}]){
    const r=after({quoteRecord});
    assert.equal(r.quoteBody,undefined);
    assert.equal(quoted(r),undefined);
  }
  assert.equal(after({admin:false}).quoteBody,undefined);
  assert.equal(after({garage:'andere'}).quoteBody,undefined);
  assert.equal(after().quoteBody.rows.length,6);
});

test('Offertprotokoll bleibt begrenzt und schreibt bei vollem Speicher keine Endlosschleife',()=>{
  const {quoteRecord,run}=quoteCycle(850);
  assert.equal(quoteRecord.rows.length,800);
  const size=Buffer.byteLength(JSON.stringify(quoteRecord).replace(/([,:])/g,'$1 '));
  assert.ok(size<65000);
  assert.equal(run({quoteRecord}).quoteBody,undefined);
});

test('Offene Offerten behalten den ersten Ansatz, abgelaufene Fremdzuordnungen werden entfernt',()=>{
  const {quoteRecord,run,offers}=quoteCycle(2);
  const later={quoteRecord,today:'2030-12-21'};
  offers[0].geplantH=6;
  assert.equal(run(later).quoteBody,undefined);
  offers[1].status='storniert';
  const reduced=run(later).quoteBody;
  assert.equal(reduced.rows.length,1);
  assert.deepEqual(reduced.rows[0],quoteRecord.rows[0]);
});
