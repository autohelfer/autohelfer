const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const html = readFileSync(join(__dirname,'..','index.html'),'utf8');
function section(from,to) {
  const start=html.indexOf(from), end=html.indexOf(to,start);
  assert.ok(start>=0 && end>start,from);
  return html.slice(start,end);
}
const api = {isoDate:()=> '2026-12-16', formatDateDE:day=>day.split('-').reverse().join('.')};
vm.runInNewContext(section('function esc(s){','function today(){')+
  section('function rlProfilwert(','function stRlRefresh()')+
  section('function rlMountParts(','function rlNextWorkday('),api);
const {rlBewertung,stRlBoxHTML,stRlTip} = api;
const set = {id:10,kundeId:1,fahrzeugId:2,status:'eingelagert',saison:'winter',umfang:'komplett',
  ptVL:'4,5',ptVR:5,ptHL:'3.0',ptHR:'4',datumEin:'2026-10-12',zustand:'ok',pruefDatum:'2026-10-12'};
const display=(rows,car=2,valid=true)=>stRlBoxHTML(rows,1,car,valid);

test('Nur eine dokumentierte Beurteilung mit vier passenden Messwerten ergibt Grün',()=>{
  assert.equal(rlBewertung(set).state,'ok');
  for(const change of [
    {zustand:undefined},{zustand:'offen'},{pruefDatum:''},{pruefDatum:'2026-12-17'},
    {pruefDatum:'2026-11-31'},{pruefDatum:'2026-10-11'},{datumEin:'fehlt'},
    {kundeId:null},{fahrzeugId:0},{saison:undefined},{umfang:'?'},
    {ptVL:''},{ptVR:null},{ptHL:'4mm'},{ptHR:2.9}
  ])assert.equal(rlBewertung({...set,...change}).state,'check',JSON.stringify(change));
});

test('Handlungsbedarf hat Vorrang und der Grund ist direkt sichtbar',()=>{
  const row={...set,handlungsbedarf:'2 Reifen ersetzen',ptHL:''};
  assert.equal(rlBewertung(row).state,'action');
  assert.match(display([row]),/<summary>[\s\S]*2 Reifen ersetzen[\s\S]*<\/summary>/);
  assert.match(display([{...set,zustand:'nok'}]),/Handlungsbedarf/);
});

test('Nur aktuelle Sätze zum gewählten Fahrzeug und Kunden anzeigen',()=>{
  const rows=[set,{...set,id:11,saison:'sommer',fahrzeugId:3},
    {...set,id:12,status:'ausgelagert'},{...set,id:13,kundeId:4}];
  const first=display(rows);
  assert.match(first,/Winterräder eingelagert/);
  assert.doesNotMatch(first,/Sommerräder|data-id="1[123]"/);
  assert.match(display(rows,3),/Sommerräder eingelagert/);
  assert.doesNotMatch(display(rows,3),/Winterräder/);
  assert.match(display(rows,5),/Keine Einlagerung/);
  assert.match(display([]),/str-none/);
});

test('Unsichere Zuordnung und fehlende Daten ergeben weder Grau noch Grün',()=>{
  for(const result of [display(null),display([set],2,false),display([{...set,kundeId:4}]),
    display([{...set,fahrzeugId:null}]),display([set],null)]){
    assert.match(result,/str-check/);
    assert.doesNotMatch(result,/Montagebereit|Keine Einlagerung|data-id=/);
  }
});

test('Mehrere Sätze und die Details sind getrennt und Freitext bleibt Text',()=>{
  const content=display([
    {...set,dotVL:'2325',regal:'B-01',breite:205,quer:55,rad:'R16',bemerkung:'<img src=x>'},
    {...set,id:11,saison:'allwetter',umfang:'reifen',zustand:'offen'}
  ]);
  assert.equal((content.match(/<details /g)||[]).length,2);
  for(const text of ['Winterräder','Ganzjahresreifen ohne Felgen','4.5 mm','2325','205/55 R16',
    'B-01','12.10.2026','Montagebereit','Prüfen','&lt;img src=x&gt;'])assert.ok(content.includes(text),text);
  assert.doesNotMatch(content,/<img/);
});

test('Hinweise zur Saison und zur Montagezeit nur bei passender Arbeit anzeigen',()=>{
  const tip=(work,month,saison='sommer',umfang='komplett')=>stRlTip(saison,umfang,work,'2026-'+month+'-14');
  for(const work of ['Räder mont.','Radwechsel mit Einlagerung','Sommerreifen wechseln','Pneus aufziehen'])
    assert.match(tip(work,'10'),/Oktober/);
  for(const work of ['Service','Radlager wechseln','Radio montieren','Räder demontieren','Räder einlagern'])
    assert.equal(tip(work,'10'),'');
  assert.match(tip('Radwechsel','03'),/stimmt das/);
  assert.equal(tip('Radwechsel','04'),'');
  assert.match(tip('Radwechsel','09','winter'),/September/);
  assert.equal(tip('Radwechsel','10','winter'),'');
  assert.equal(tip('Radwechsel','10','allwetter'),'');
  assert.match(tip('Radwechsel','11','winter','reifen'),/zusätzliche Montagezeit/);
});
