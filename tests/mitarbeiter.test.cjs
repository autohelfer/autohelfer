const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const html = readFileSync(join(__dirname,'..','index.html'),'utf8');
function section(from,to) {
  const start=html.indexOf(from), end=html.indexOf(to,start);
  assert.ok(start>=0 && end>start,from);
  return html.slice(start,end);
}
const old={id:7,vorname:'Kim',nachname:'Test',eintritt:'2020-01-01',austritt:'2021-01-01',geburtsdatum:'1996-02-29'};
const next={eintritt:'2024-02-29',austritt:'2024-12-31'};
const last={eintritt:'2026-01-05',austritt:''};
const person={...old,...last,anstellungen:[{eintritt:old.eintritt,austritt:old.austritt},next,last],
  abwesenheiten:[{von:'2026-01-06',bis:'2026-01-06'}]};
const app=vm.createContext({
  db:{auftraege:[]}, loadMitarbeiter:()=>[person], esc:s=>s,
  // Hier nur die Anstellungsgrenzen prüfen, auch wenn sie auf Neujahr fallen.
  calJobsAmTag:()=>[], getSchweizFeiertage:()=>({}),
  loadMechKap:()=>({'Kim Test':{tage:{1:8,2:8,3:8,4:8,5:8},produktivitaet:75}})
});
vm.runInContext([
  section('function formatDateDE(', 'function formatDateLong('),
  section('function maAnstellungen(', 'function maZeile('),
  section('function calKapazitaetFuerDatum(', '// ============================================================'),
  section('function ahSyncStable(', 'function ahSyncCapture('),
  section('function ahSyncDiff(', 'function ahSyncReplaceRows('),
  'const AH_SYNC_KINDS=["mitarbeiter"], ahSyncCopy=x=>JSON.parse(JSON.stringify(x));'
].join('\n'),app);

test('Altdaten mit offenen Datumsgrenzen bleiben lesbar und unverändert',()=>{
  const copy=structuredClone(old);
  assert.equal(app.maAktivAm({},'2026-01-02'),true);
  assert.equal(app.maAktivAm({austritt:'2026-01-01'},'2026-01-02'),false);
  assert.equal(app.maAktivAm(old,old.austritt),true);
  assert.equal(app.maAktivAm(old,'2021-01-02'),false);
  app.maAnstellungen(old)[0].austritt='';
  assert.deepEqual(old,copy);
});
test('Eintritt und Austritt zählen, Unterbrüche und Abwesenheiten liefern keine Stunden',()=>{
  for (const [day,hours] of Object.entries({
    '2019-12-31':0,'2020-01-01':6,'2021-01-01':6,'2021-01-04':0,
    '2024-02-28':0,'2024-02-29':6,'2024-12-31':6,'2025-01-01':0,
    '2026-01-05':6,'2026-01-06':0,'2026-01-07':6
  })) assert.equal(app.calKapazitaetFuerDatum(day).verfuegbar,hours,day);
  assert.equal(app.maAngestellt(person,'2025-10-01','2026-01-04'),false);
  assert.equal(app.maAngestellt(person,'2025-10-01','2026-01-05'),true);
  assert.equal(app.maAktivAm({...person,aktiv:false},'2026-02-02'),false);
});
test('Wiedereintritt erfordert abgeschlossene, chronologische Zeiträume',()=>{
  const check=app.maZeitenPruefen;
  assert.equal(check(person.anstellungen),'');
  assert.equal(check([{eintritt:'',austritt:old.austritt},next]),'');
  assert.match(check([old,{eintritt:old.austritt}]),/nach dem letzten Austritt/);
  assert.match(check([old,{eintritt:''}]),/Wiedereintritt/);
  assert.match(check([last,next]),/Austrittsdatum/);
  assert.match(check([{eintritt:'2026-02-29'}]),/gültiges Datum/);
  assert.match(check([{eintritt:'2025-05-02',austritt:'2025-05-01'}]),/vor dem Eintritt/);
});
test('Geburtstagshinweis nur am richtigen Tag und bei laufender Anstellung',()=>{
  assert.match(app.maGeburtstagHeute('2024-02-29'),/Kim Test/);
  assert.equal(app.maGeburtstagHeute('2024-02-28'),'');
  assert.equal(app.maGeburtstagHeute('2026-03-01'),'');
  assert.equal(app.maHatGeburtstag({...person,geburtsdatum:'1990-05-01'},'2025-05-01'),false);
  assert.equal(app.maHatGeburtstag({},'2026-03-01'),false);
  assert.equal(app.maHatGeburtstag({geburtsdatum:'2030-01-01'},'2026-01-01'),false);
});
test('Tagesabsenzen zeigen nur Ferien und Krankheit während einer Anstellung',()=>{
  const von='2026-01-04',bis='2026-01-07';
  const fehlt=(typ)=>({typ,von,bis});
  const personal=[
    {...old,abwesenheiten:[fehlt('krank')]},
    {...person,abwesenheiten:[fehlt('militaer'),fehlt('ferien')]},
    {id:8,abwesenheiten:[fehlt('sonstiges'),fehlt('unfall')]},
    {id:9,eintritt:'2026-01-06',abwesenheiten:[fehlt('krank')]},
    {id:10,aktiv:false,abwesenheiten:[fehlt('ferien')]},
    {id:11}
  ];
  const vorher=structuredClone(personal);
  const ids=tag=>Array.from(app.maAbsenzenAm(personal,tag),x=>x.ma.id);
  assert.deepEqual(ids(von),[]); // Lücke vor dem Wiedereintritt
  assert.deepEqual(ids(last.eintritt),[7]);
  assert.deepEqual(ids(bis),[7,9]);
  assert.deepEqual(ids('2026-01-08'),[]);
  assert.deepEqual(personal,vorher);
});
test('Teilabsenzen zählen pro Person nur einmal und behalten beide Gründe',()=>{
  const tag='2026-01-05';
  const ma={...person,abwesenheiten:['unfall','ferien','krank'].map(typ=>({typ,von:tag,bis:tag,stunden:2}))};
  const liste=app.maAbsenzenAm([ma],tag);
  assert.equal(liste.length,1);
  assert.deepEqual(liste[0].eintraege.map(a=>a.typ),['ferien','krank']);
});
test('Synchronisation erhält ID, frühere Perioden und parallele Änderungen',()=>{
  const ops=app.ahSyncDiff({mitarbeiter:[old]},{mitarbeiter:[person]});
  assert.equal(ops.length,1);
  assert.equal(ops[0].id,old.id);
  const copy=app.ahSyncOverlay({mitarbeiter:[{...old,rolle:'Testrolle'}]},[{operations:ops}]);
  assert.deepEqual(JSON.parse(JSON.stringify(copy.mitarbeiter)),[{...person,rolle:'Testrolle'}]);
});
