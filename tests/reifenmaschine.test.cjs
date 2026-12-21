const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const env={};
vm.runInNewContext(['tmMounting','tmWindow','tmConflict','mechIstArbeitsauftrag','timeToMin','rlArrival','wpPositiveHours'].map(name=>{
  const start=html.indexOf('function '+name+'('),end=html.indexOf('\n}',start);
  assert.ok(start>=0&&end>start,name);
  return html.slice(start,end+2);
}).join('\n'),env);
const {tmMounting,tmConflict}=env;
const reserved=Object.freeze({id:12,status:'geplant',datum:'2026-12-23',ankunft:'08:00',abholung:'16:00',
  geplantH:1,beschreibung:'Reifenwechsel',mechanikerName:'Alex'});
const draft=Object.freeze({...reserved,id:13,ankunft:'08:30',mechanikerName:'Kim'});
const conflict=(a={},b={})=>tmConflict({...draft,...a},[{...reserved,...b}]);

test('Arbeitsaufträge, Schweizer Schreibweisen, Mischaufträge und Katalogpositionen',()=>{
  for(const text of ['Reifenwechsel','Reifen wechseln','Reifen-Wechsel','Sommerreifenwechsel','Pneuwechsel',
    'Pneus wechseln','Winterpneus aufziehen','Reifenmontage','PNEU-MONTAGE','Reifen ersetzen',
    'Montage von 4 neuen Reifen','Service + Reifenwechsel','Service und Reifenwechsel ohne Auswuchten',
    'Reifen de- und montieren bis 18" (inkl. Auswuchtung + Material)','Winterreifen montieren (Satz)',
    'Pneuersatz','Reifenersatz','Reifen vorne und hinten wechseln','Reifen HA ersetzen','Hinterreifen erneuern',
    'Reifen auf Felgen montieren','Lose Reifen aufziehen','Radwechsel und zusätzlich zwei Pneus ersetzen','Service\nPneuwechsel']){
    assert.equal(tmMounting(text),true,text);
  }
});

test('Radwechsel, Material, Absagen und andere Arbeiten belegen nie die Maschine',()=>{
  for(const text of ['Radwechsel','Räder wechseln','Radwechsel mit Auswuchten','Radwechsel und Reifen bestellen',
    'Kompletträder montieren bis 18" (inkl. Auswuchtung + Material)','Winterräder umstecken','Reifenhotel Einlagerung',
    'Auswuchten','Reifenprofil prüfen','Neue Reifen bestellen','Aufschlag Montage Runflat-Reifen',
    'Reifenreparatur (Panne)','Reifen prüfen und Öl wechseln','Reifenwechsel abgesagt','Kein Reifenwechsel',
    'Reifen nicht wechseln','Radwechsel ohne Reifenmontage','Reifenwechsel entfällt','Pneuwechsel storniert',
    'Nur Radwechsel statt Reifenwechsel','Kein Wechsel der Reifen','Reifenwechsel nicht ausführen','Service','MFK',null]){
    assert.equal(tmMounting(text),false,String(text));
    assert.equal(conflict({beschreibung:text}),'',String(text));
    assert.equal(conflict({},{beschreibung:text}),'',String(text));
  }
});

test('Reifenarbeit in den Positionen zählt, Material und Planungsnotizen zählen nicht',()=>{
  const job={beschreibung:'Service',positionen:[{typ:'arbeit',beschreibung:'Reifenmontage'}]};
  assert.ok(conflict(job));
  assert.ok(conflict({},job));
  assert.ok(conflict({beschreibung:'Service',diverses:[{typ:'diverses',beschreibung:'Reifen de- und montieren'}]}));
  const wheels={beschreibung:'Radwechsel',notizen:'Reifenplanung · Lose Reifen · Neue Reifen bestellen',
    material:[{beschreibung:'Reifenwechsel'}],positionen:[{typ:'material',beschreibung:'Reifenmontage'}]};
  assert.equal(conflict(wheels),'');
  assert.equal(conflict({},wheels),'');
});

test('Eine Maschine für alle Mechaniker und Gäste, ohne Buchungs- oder Kundendaten im Hinweis',()=>{
  const message='Achtung, um diese Zeit ist die Reifenmontiermaschine besetzt.\n08:00–09:00 Uhr';
  assert.equal(tmConflict(draft,[reserved]),message);
  assert.equal(conflict({mechanikerName:'Alex'}),message);
  assert.equal(conflict({mechanikerName:''},{mechanikerName:'',schnellinfo:'Meier 079 000 00 00 BMW Reifenwechsel'}),message);
  assert.equal(conflict({id:undefined},{ankunft:'8.00'}),message);
  assert.equal(tmConflict(draft,[{...reserved,id:7,ankunft:'08:20'},reserved]),message);
  assert.equal(conflict({id:'12'}),'');
  assert.equal(conflict({datum:'2026-12-24'},{abholDatum:'2026-12-24'}),'');
  assert.equal(conflict({datum:''}),'');
});

test('Überschneidung in beiden Richtungen, exakte Grenzen und freie Anschlusszeit',()=>{
  for(const [ankunft,geplantH,hit] of [['07:00',1,false],['07:00','1,25',true],['07:30',2,true],
      ['08:00',1,true],['08:15',.25,true],['08:59',.5,true],['09:00',1,false],['11:00',1,false]]){
    assert.equal(!!conflict({ankunft,geplantH}),hit,ankunft);
    assert.equal(!!tmConflict(reserved,[{...draft,ankunft,geplantH}]),hit,ankunft);
  }
});

test('Die Mittagspause verlängert nur Termine, die über 12 Uhr hinausreichen',()=>{
  const morning={ankunft:'11:30',geplantH:1};
  assert.match(conflict({ankunft:'13:00'},morning),/11:30–13:30 Uhr/);
  assert.equal(conflict({ankunft:'13:30'},morning),'');
  assert.equal(conflict({ankunft:'13:00'},{...morning,geplantH:0.5}),'');
  assert.match(conflict({ankunft:'11:45'},{...morning,geplantH:0.5}),/11:30–12:00 Uhr/);
});

test('Offene Dauer prüft nur den bekannten Beginn, ohne Ankunft keine Zeit erfinden',()=>{
  for(const ankunft of [null,'','unbekannt','08:61','24:00']){
    assert.equal(conflict({ankunft}),'');
    assert.equal(conflict({},{ankunft}),'');
  }
  assert.ok(conflict({geplantH:0}));
  assert.equal(conflict({ankunft:'07:59',geplantH:''}),'');
  assert.equal(conflict({},{geplantH:null}),'');
  assert.match(conflict({ankunft:'07:45'},{geplantH:0}),/08:00 Uhr · Dauer offen/);
  assert.ok(conflict({ankunft:'08:00',geplantH:0},{geplantH:0}));
});

test('Nur aktive Werkstatttermine, kein erledigter digitaler Wechsel und kein Selbstkonflikt',()=>{
  for(const status of ['offen','geplant','in_arbeit'])assert.ok(conflict({status},{status}),status);
  for(const fields of [{geloescht:true},{abgeholtAm:'2026-12-23'},{reifenwechsel:{mounted:'winter'}},
      ...['offerte','storniert','fertig','freigegeben','erledigt','fakturiert'].map(status=>({status}))]){
    assert.equal(conflict(fields),'');
    assert.equal(conflict({},fields),'');
  }
  assert.equal(tmConflict(draft,[draft]),'');
});
