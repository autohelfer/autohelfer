const test = require('node:test');
const assert = require('node:assert/strict');
const {vehicleFilter,jobText,invoiceText,checklist} = require('../lib/assist-local.js');
const {message} = require('../lib/quote-followup-core.js');
const vehicle = Object.freeze({marke:'Testmarke',modell:'Tour',kennzeichen:'BL 1234',farbe:'Blau',
  versicherung:'Beispielversicherung',erstzulassung:'2019-04-27',treibstoff:'diesel',getriebe:'automat',km:100001});
const customer = Object.freeze({vorname:'Test',nachname:'Muster',notizen:'PRIVAT'});
const matches = (q,changes={}) => vehicleFilter(q).matches({...vehicle,...changes},customer);

test('Filtern kombiniert Antrieb, Getriebe, Farbe, Datum und Schweizer Zahlformate',()=>{
  for(const q of ['Zeige mir alle blauen Diesel mit Automatik ab 2019 und über 100’000 km',
    'Muster Testmarke Tour vor 2020 unter 100 002 km', "Kilometerstand > 100'000", 'BL 1234 ab 100.001 km',
    'Erstzulassung 2019', 'Diesel bis 100001 km', 'Beispielversicherung mit Automat']) assert.equal(matches(q),true,q);
  assert.ok(matches('Welche Dieselfahrzeuge haben über 100’000 km?'));
  assert.ok(matches('BL 123 456 mit Getriebe Automatik',{kennzeichen:'BL123456'}));
  assert.ok(matches('ab 2019',{erstzulassung:'27.04.2019'}));
  assert.ok(matches('vor 2020',{erstzulassung:'2019'}));
  assert.ok(matches('Muster Diesel bis 0 km',{km:0}));
  assert.ok(!matches('über 100001 km'));
  assert.ok(!matches('vor 2019'));
  assert.ok(!matches('Testmarke manuell'));
  assert.ok(!matches('Muster rot'));
  assert.ok(!matches('Diesel PRIVAT'));
});
test('Fehlende Messungen sind keine Nullwerte, unklare Filter verlangen eine Auswahl',()=>{
  for(const km of [null,undefined,'','   ','nicht erfasst','12A'])assert.ok(!matches('unter 500 km',{km}));
  assert.ok(!matches('bis 2025',{erstzulassung:''}));
  for(const text of ['ohne Diesel','Diesel oder Benzin','nicht blau','alle Autos',''])assert.ok(vehicleFilter(text).error);
});
test('Auftragsentwürfe übernehmen nur vorhandene Angaben, ohne Garantie oder Abschlussbehauptung',()=>{
  const args = {vehicle,customer,work:[{beschreibung:'Reifen prüfen',preis:250}],parts:[{beschreibung:'Ventil'}],
    description:'Interne Rückfrage',garage:'Testbetrieb'};
  for(const style of ['beschreibung','whatsapp']){
    const text=jobText({...args,style});
    assert.match(text,/Testmarke Tour/);
    assert.match(text,/Reifen prüfen/);
    assert.match(text,/Ventil/);
    assert.doesNotMatch(text,/Garantie|CHF|250|PRIVAT|Interne|ausgeführt|erledigt|BL 1234/);
  }
  assert.equal(jobText({customer,vehicle}),'');
});
test('Alle vier Belegtexte respektieren den gespeicherten Beleg und lassen interne Befunde weg',()=>{
  const invoice=Object.freeze({snapshot:{kunde:{vorname:'Alter',nachname:'Stand'},fahrzeug:vehicle,garage:{name:'Belegbetrieb'}},
    positionen:[{beschreibung:'Kontrolle',preis:999}],mechNotizen:'PRIVAT'});
  const texts=['kurz','professionell','freundlich','detailliert'].map(style=>
    invoiceText({style,invoice,number:'R-77',customer,garage:'Anderer Betrieb'}));
  assert.equal(new Set(texts).size,4);
  for(const t of texts){
    assert.match(t,/Alter Stand/);assert.match(t,/Belegbetrieb/);assert.match(t,/R-77/);
    assert.doesNotMatch(t,/PRIVAT|999|Muster|Anderer Betrieb/);
  }
  assert.match(texts[3],/Kontrolle/);
});
test('Prüfliste übernimmt Beobachtungen und Codes, ohne eine Diagnose oder Kosten zu behaupten',()=>{
  assert.equal(checklist({}),'');
  assert.match(checklist({codes:'p0301'}),/Einspritzung/);
  assert.match(checklist({symptoms:'Motor ruckelt'}),/Laufruhe/);
  assert.match(checklist({symptoms:'Bremse schleift'}),/Fahrzeug sichern/);
  assert.match(checklist({codes:'P0420'}),/Abgasanlage/);
  const t=checklist({codes:'X9999',symptoms:'Unbekanntes Geräusch'});
  assert.match(t,/X9999/);assert.match(t,/Befund offen/);
  assert.doesNotMatch(t,/CHF|fahrbereit|Einspritzung|Abgasanlage/);
});
test('Offerte nachfassen in drei Sprachen, beide Anreden und Stufen, nur die Frage wechselt',()=>{
  for(const messageLang of ['de','fr','it'])for(const tone of ['du','sie'])for(const stage of ['first','second']){
    const args={customer,vehicle,stage,profile:{messageLang,tone},slot:{day:'2027-01-05',start:'09:00'},garage:'Testbetrieb'};
    const normal=message(args).split('\n\n'), alt=message({...args,alternative:true}).split('\n\n');
    assert.notEqual(alt[1],normal[1]);assert.match(alt[1],/\?$/);
    assert.deepEqual([alt[0],...alt.slice(2)],[normal[0],...normal.slice(2)]);
  }
});

test('Kein externer Textdienst oder Schlüsselfeld in der ausgelieferten Anwendung',()=>{
  const {readFileSync,readdirSync}=require('node:fs');
  const {join}=require('node:path');
  const root=join(__dirname,'..');
  for(const name of ['index.html', ...readdirSync(join(root,'lib')).filter(n=>n.endsWith('.js')).map(n=>'lib/'+n)]){
    const code=readFileSync(join(root,name),'utf8');
    assert.equal(/anthropic|claude-|\baiCall\b|\bgetApiKey\b|id="apikey-input"|\bAI_CONFIG\b|\bAI_PROMPTS\b/i.test(code),false,name);
    assert.equal(/(?:setItem|getItem)\(['"]ah_ocr_key/.test(code),false,name);
  }
});
