const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
function section(start,end){
  const a=html.indexOf(start),b=html.indexOf(end,a);
  assert.ok(a>0&&b>a,start);
  return html.slice(a,b);
}
const build=vm.runInNewContext([
  section('function posZwischensumme(','function roundRp('),
  section('function ahKundenauftrag(','function ahAbholbereit('),
  section('function ahJobLines(','function ahBlockRelease('),
  section('function mechIstArbeitsauftrag(','function mechStartklar('),
  section('function mechIstPausiert(','function mechPauseText('),
  section('function mechCalcGesamtzeit(','function mechFormatMs('),
  section('function bmPart(','function bmSet('),
  section('function rlGueltigerTag(','function rlBewertung('),
  section('// AH-FIT-START','// AH-FIT-END'),
  section('function ahPartDeclined(','function ahPartOmitted('),
  section('// DNA-CONTROL-START','// DNA-CONTROL-END'),
  'dnaControl.build'
].join('\n'),{ahSyncNow:()=>Date.parse('2026-12-20T12:00:00Z')});

function fixture(){
  const job={id:3,fahrzeugId:2,kundeId:1,status:'fakturiert',datum:'2025-08-01',beschreibung:'Service',
    zeiterfassung:[{start:'2025-08-01T06:00:00Z',stop:'2025-08-01T07:00:00Z'}],
    positionen:[{typ:'arbeit',menge:1,preis:175,beschreibung:'Service'}],
    material:[{menge:2,preis:15.10,rabatt:20,beschreibung:'Ölfilter'}]};
  const bill={id:4,auftragId:3,kundeId:1,status:'bezahlt',datum:'2025-08-02',subtotal:199.16,total:215.30,
    positionen:[{...job.positionen[0]},{...job.material[0],typ:'material'}],
    snapshot:{auftrag:{id:3,fahrzeugId:2},fahrzeug:{vin:'ABCDE'}}};
  const db={auftraege:[job],rechnungen:[bill],kunden:[{id:1}],fahrzeuge:[{id:2,kundeId:1,vin:'ABCDE'}]};
  const run=(extra={})=>JSON.parse(JSON.stringify(build({
    db,garage:'garage-1',today:'2026-12-20',from:'2026-12-01',to:'2026-12-20',billsReady:true,admin:true,rate:175,approvals:[],...extra
  })));
  const open=()=>{job.status='erledigt';db.rechnungen=[];};
  return {job,bill,db,run,open};
}

test('Kontrolle prüft den gesamten Bestand, bleibt lesend und verlangt Admin, Garage und abgeglichene Belege',()=>{
  const {job,db,run}=fixture();
  for(const extra of [{admin:false},{admin:'true'},{garage:null},{billsReady:false},{today:'2026-02-29'}])assert.equal(run(extra),null);
  const before=structuredClone(db);
  assert.deepEqual(run(),{checked:1,rows:[],open:0,priced:0,potential:0,approvalsReady:true});
  assert.deepEqual(db,before);
  for(const extra of [{geloescht:true},{auftragstyp:'intern'},{typ:'intern'},{status:'storniert'},{status:'offerte'},
    {status:'in_arbeit'},{garage_id:'garage-2'}]){
    db.auftraege=[{...job,...extra}];
    assert.equal(run().checked,0);
  }
  db.garageId='garage-2';
  assert.equal(run(),null);
});

test('Nur eindeutige, abgeschlossene Aufträge mit vollständigen Preisen zählen netto, rabattiert und einmal',()=>{
  const {job,bill,db,run,open}=fixture();open();
  db.auftraege.push({...job,id:4,status:'freigegeben'},{...job,id:5,status:'fertig'},{...job,id:6,status:'fakturiert'});
  db.rechnungen=[{...bill,geloescht:true}];
  const result=run();
  assert.equal(result.checked,4);
  assert.equal(result.open,2);
  assert.equal(result.priced,2);
  assert.equal(result.potential,39832);
  assert.deepEqual(result.rows.map(r=>r.cents),[19916,19916,null,null]);
  assert.match(result.rows.find(r=>r.id===5).notes.join(),/Chefabnahme/);
  assert.match(result.rows.find(r=>r.id===6).notes.join(),/Beleg im CRM fehlt/);
  db.rechnungen.push({...bill,id:51,status:'storniert'});
  const cancelled=run();
  assert.equal(cancelled.potential,19916);
  assert.equal(cancelled.priced,1);
  assert.match(cancelled.rows.find(r=>r.id===3).notes.join(),/storniert/);
  db.rechnungen.push(bill);
  assert.equal(run().potential,19916);
  job.positionen[0].preis=0;
  assert.equal(run().potential,0);
});

test('Zuordnungskonflikte und fremde Garagendaten weder vergleichen noch als offene Einnahmen summieren',()=>{
  for(const extra of [{kundeId:7},{auftragId:'3'},{auftragId:8},{garageId:'garage-2'},{snapshot:{auftrag:{fahrzeugId:8}}},
    {snapshot:{fahrzeug:{vin:'XYZ'}}},{snapshot:{kunde:{id:7}}},{snapshot:{auftrag:{id:7}}}]){
    const {job,bill,run}=fixture();
    job.status='freigegeben';
    Object.assign(bill,extra,{positionen:[{beschreibung:'FREMD'}]});
    const result=run();
    assert.equal(result.potential,0);
    assert.match(result.rows[0].notes.join(),/Zuordnung prüfen/);
    assert.doesNotMatch(JSON.stringify(result),/FREMD|Ölfilter/);
  }
  const {job,bill,db,run,open}=fixture();
  db.rechnungen.push({...bill,id:8});
  assert.match(run().rows[0].notes.join(),/Mehrere aktive Rechnungen/);
  open();db.fahrzeuge[0].kundeId=9;
  assert.equal(run().potential,0);
  db.fahrzeuge[0].kundeId=1;
  db.auftraege.push({...job});
  assert.equal(run().potential,0);
});

test('Ausstehende Freigaben, offene Rückfragen und unvollständige Datensätze sperren das Potenzial',()=>{
  const {job,db,run,open}=fixture();open();
  for(const state of ['expired','declined','changed','open']){
    const d=run({approvals:[{job:3,state}]});
    assert.equal(d.potential,0);
    assert.match(d.rows[0].notes.join(),/Offerte|Kundenfreigabe/);
  }
  assert.equal(run({approvals:[{job:3,state:'approved'}]}).potential,19916);
  assert.equal(run({approvals:null}).approvalsReady,false);
  assert.equal(run({approvals:null}).potential,0);
  for(const extra of [{werkstattFragen:[{id:'abc',status:'offen'}]},{checkliste:[{text:'Reifen prüfen',erledigt:false}]},
    {datum:'2026-11-31'},{datum:'2026-12-30'},{material:[{beschreibung:'Reifen'}]},
    {material:[{...job.material[0],garage_id:'garage-2'}]},{material:[{...job.material[0],preis:Infinity}]},
    {zeiterfassung:[{start:'2026-12-20T11:30:00Z'}]},{zeiterfassung:[{start:'2026-12-20T11:30:00Z',stop:'2026-12-20T11:00:00Z'}]},
    {zeiterfassung:[{start:'2026-12-20T11:30:00Z',stop:'2026-12-20T13:00:00Z'}]},
    {zeiterfassung:[{...job.zeiterfassung[0],garageId:'garage-2'}]}]){
    db.auftraege=[{...job,...extra}];
    assert.equal(run().potential,0,JSON.stringify(extra));
  }
});

test('Zeitvergleich ab 15 Minuten nur bei passenden Arbeitspositionen, keine Pauschalen als Stunden',()=>{
  const {job,bill,run}=fixture();
  const work=bill.positionen[0];
  for(const [qty,expected] of [[1.24,false],[0.76,false],[1.25,true],[0.75,true]]){
    work.menge=qty;
    assert.equal(JSON.stringify(run()).includes('Zeiteinheit prüfen'),expected);
  }
  assert.equal(run().potential,0);
  assert.match(run().rows[0].notes.join(),/1\.00 h erfasst · 0\.75 zum Stundenansatz/);
  for(const label of ['Service pauschal','Paket A','Fixpreis']){
    work.beschreibung=label;
    assert.doesNotMatch(JSON.stringify(run()),/Zeiteinheit/);
  }
  work.beschreibung='Service';
  assert.doesNotMatch(JSON.stringify(run({rate:180})),/Zeiteinheit/);
  job.zeiterfassung[0].stop=null;
  assert.match(JSON.stringify(run()),/Zeiterfassung/);
  assert.doesNotMatch(JSON.stringify(run()),/Zeiteinheit/);
});

test('Zusatzarbeiten, Werkstattmaterial, digitale Freigabe und Nacharbeit nur als Hinweise',()=>{
  const {job,bill,run,open}=fixture();
  job.werkstattFragen=[{id:'a',text:'Wischer wechseln?',status:'zugesagt'},{id:'b',text:'Motor ersetzen?',status:'abgelehnt'}];
  job.mechMaterial=[{bezeichnung:'Dichtring',bestellStatus:'verbaut'}];
  bill.pruefung={hinweise:['Die Rechnung weicht von der Kundenfreigabe über CHF 215.30 ab.','PRIVATE NOTIZ']};
  bill.positionen.pop();
  const notes=run().rows[0].notes.join();
  for(const label of ['Wischer','Ölfilter','Dichtring','Kundenfreigabe über CHF 215.30'])assert.ok(notes.includes(label));
  assert.doesNotMatch(notes,/PRIVATE NOTIZ|Motor ersetzen/);
  assert.equal(run().potential,0);
  bill.positionen[0].menge=0.5;
  delete bill.pruefung;
  assert.match(JSON.stringify(run()),/weicht vom Auftrag ab/);
  assert.doesNotMatch(JSON.stringify(run()),/Kundenfreigabe|Offerte/);
  open();
  for(const word of ['Nacharbeit','Garantie','Kulanz']){
    job.mechNotizen=word;
    assert.equal(run().potential,0);
    assert.match(run().rows[0].notes.join(),/Kostenträger/);
  }
});

test('Materialmarge nur bei passenden, eindeutigen Belegen. Fehlende Kosten bleiben offen',()=>{
  const {job,bill,run}=fixture();
  const margin=cents=>JSON.stringify(run({materialMargin:(a,b)=>{
    assert.equal(a,job);assert.equal(b,bill);return cents;
  }}));
  assert.match(margin(-123),/CHF 1\.23 unter dem Einkauf/);
  assert.match(margin(0),/Material ohne Marge/);
  assert.match(margin(null),/Materialmarge offen/);
  assert.doesNotMatch(margin(60),/Materialmarge|Einkauf/);
  const unexpected=()=>assert.fail('Kein Kostenvergleich ohne gültige Zuordnung und explizite Materialposition.');
  bill.kundeId=4;
  run({materialMargin:unexpected});
  bill.kundeId=1;bill.positionen.pop();
  run({materialMargin:unexpected});
});

test('Hinweis zum Erhalt der Werksgarantie und importierter Nullrabatt schliessen regulären Service nicht aus',()=>{
  const {job,run,open}=fixture();open();
  job.positionen[0].rabatt='0.00';
  job.mechNotizen='Werksgarantie bleibt bei Service bei uns erhalten.';
  assert.equal(run().potential,19916);
  job.mechNotizen+=' Zusätzlich Garantiefall am Getriebe.';
  assert.equal(run().potential,0);
});

test('Abgelehnte Arbeit ist keine Einnahme, auch wenn die Position im Auftrag stehen blieb',()=>{
  const {job,run,open}=fixture();
  open();
  job.werkstattFragen=[{id:'1',status:'abgelehnt',text:'Ölfilter?'}];
  assert.equal(run().potential,0);
  assert.match(run().rows[0].notes.join(),/Abgelehnte/);
  job.material=[];
  assert.equal(run().potential,17500);
});

test('Ein Beleg ohne Fahrzeug bleibt prüfbar bis zur Neuzuordnung eines Fahrzeugs',()=>{
  const {job,bill,run}=fixture();
  job.fahrzeugId=null;
  bill.snapshot.auftrag.fahrzeugId='';
  bill.snapshot.fahrzeug=null;
  assert.equal(run().rows.length,0);
  job.fahrzeugId=2;
  assert.match(run().rows[0].notes.join(),/Zuordnung prüfen/);
});

test('41 · Rechnungskontrolle meldet keine fehlende Position für nicht verbaute Teile',()=>{
  const {job,bill,run}=fixture();
  bill.positionen.pop();bill.subtotal=175;bill.total=189.2;
  job.teileEinbau={'material:0':{status:'nicht_verbaut',ref:[3,1,2,'material',0,null,null,'','Ölfilter','',2]}};
  assert.doesNotMatch(JSON.stringify(run().rows),/Rechnung fehlend|Nettobetrag weicht/);
  job.teileEinbau['material:0'].status='verbaut';
  assert.match(JSON.stringify(run().rows),/Rechnung fehlend|Nettobetrag weicht/);
});
