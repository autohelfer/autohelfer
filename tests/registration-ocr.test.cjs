const {test} = require('node:test');
const assert = require('node:assert/strict');
const {parse} = require('../lib/registration-ocr.js');

test('Die beiden Ausweishälften liefern getrennte Kundendaten, Fahrzeug und Versicherer', () => {
  const value = parse(`01-06 Name Vornamen | Müller Anna Maria
    Musterstrasse 42a
    CH-8000 Zürich
    07 Geburtsdatum 21.05.1986
    09 Versicherung | Mobiliar
    15 (A) Kontrollschild BL 123 456
    18 Stammnummer 123.456 789
    21 (D) Marke und Typ Škoda Fabia
    23 (E) Fahrgestell-Nr. TMB ABC 1KZ BW1 23456
    24 Typengenehmigung 1AB2 34
    36 (B) 1. Inverkehrsetzung 15.04.2021
    76 Leistung 110.00 kW`);
  assert.deepEqual(value, {
    halter_nachname:'Müller',halter_vorname:'Anna Maria',halter_firma:'',
    halter_plz:'8000',halter_ort:'Zürich',halter_strasse:'Musterstrasse 42a',halter_geburtsdatum:'1986-05-21',
    kennzeichen:'BL123456',vin:'TMBABC1KZBW123456',stammnummer:'123.456.789',typengenehmigung:'1AB234',
    marke:'Škoda',modell:'Fabia',typ:'',leistung:'110',erstzulassung:'2021-04-15',versicherung:'Mobiliar'
  });
});

test('Feld 09 mit mehrsprachigen, getrennten und unbekannten Versicherern', () => {
  for (const [input, expected] of [
    ['09 Versicherung / Assurance / Assicurazione: AXA', 'AXA'],
    ['09\nAssurance\nLa Mobilière', 'La Mobilière'],
    ['09 Versicherung\nAssurance\nAssicurazione\nAllianz Suisse', 'Allianz Suisse'],
    ['09  Schweizerische Mobiliar', 'Schweizerische Mobiliar'],
    ['Feld 09: Zurich', 'Zurich'],
    ['09 Versicherung: Beispiel Assekuranz', 'Beispiel Assekuranz'],
    ['09 Versicherung Test & Muster AG', 'Test & Muster AG'],
    ['09\nZürich', 'Zürich'],
    ['Assicurazione: Generali', 'Generali']
  ]) assert.equal(parse(input).versicherung, expected, input);
});

test('Ortschaft, andere Bemerkungen, fehlendes Feld und widersprüchliche Werte bleiben leer', () => {
  for (const sample of [
    '8000 Zürich\nBisherige Versicherung AXA',
    'Muster AG\nBasler Strasse 7\n8000 Zürich\n09 Versicherung\n13 Bemerkungen',
    '09 Versicherung\n8000 Zürich',
    '09 Versicherung unbekannt',
    '09 Versicherung AXA\n09 Versicherung Generali',
    '09.09.2009 Zürich',
    '08 Heimatstaat CH\nAXA\n15 BL 1234'
  ]) assert.equal(parse(sample).versicherung, '', sample);
});

test('Geburtsdatum, erste Inverkehrsetzung und Prüftermin werden nicht verwechselt', () => {
  const a = parse('07 12.08.1980\n38 Zürich 22.12.2022\n39 Prüfungen 12.07.2021');
  assert.equal(a.erstzulassung, '');
  assert.equal(a.halter_geburtsdatum, '1980-08-12');
  const b = parse('07 Geburtsdatum 31.02.1980\n36 23.12.2000\n39 05.02.2023');
  assert.equal(b.halter_geburtsdatum, '');
  assert.equal(b.erstzulassung, '2000-12-23');
  assert.equal(parse('Geburtsdatum 01.01.1980\n36 20.11.3099').erstzulassung, '');
});

test('Keine mutmassliche VIN aus Datum, verschobenen Zeichen, abgekürzter Nummer oder Vermerk', () => {
  for (const candidate of ['WVWZZZ1KZBW12345', 'WVWZZZ1KZBW12345I', 'WVWZZZ1KZBW1234567',
    'WVWZZZ1KZBW12345O', 'GEBURTSDATUM 17.09.1990', 'HALTERWECHSEL VERBOTEN',
    '12345678901234567', 'WVWZZZ1KZBW123456\nWVWZZZ1KZBW123457']) {
    assert.equal(parse(candidate).vin, '', candidate);
  }
  assert.equal(parse('23 VIN: WVWZZZ1KZBW123456').vin, 'WVWZZZ1KZBW123456');
});

test('Keine Ermittlung eines Treibstoffs, auch wenn die Modellbezeichnung Anhaltspunkte enthält', () => {
  for (const model of ['VW Golf 2.0 TDI','BMW 320d','Tesla Model Y','VW Golf GTE','Toyota Yaris Hybrid']) {
    assert.equal('treibstoff' in parse('21 Marke und Typ ' + model + '\nBenzin\nDiesel'), false);
  }
});

test('Firmenname samt Rechtsform und Strasse, keine erfundene Privatperson', () => {
  for (const name of ['Testgarage AG','Test & Beispiel GmbH','Garage fictif Sàrl','Esempio Sagl']) {
    const row = parse(name + '\nRue des Fleurs 12\n2300 La Chaux-de-Fonds\n07 Geburtsdatum 15.05.1975');
    assert.equal(row.halter_firma, name);
    assert.equal(row.halter_ort, 'La Chaux-de-Fonds');
    assert.equal(row.halter_vorname + row.halter_nachname + row.halter_geburtsdatum, '');
  }
});

test('Getrennte Namen und mehrere Vornamen bleiben erhalten', () => {
  const row = parse('01 Name Muster\n02 Vorname Gian Luca\n03 Via San Carlo 8\n04 6900 Lugano');
  assert.equal(row.halter_nachname, 'Muster');
  assert.equal(row.halter_vorname, 'Gian Luca');
  assert.equal(row.halter_strasse, 'Via San Carlo 8');
});

test('Fahrzeugkennzeichen mit kurzer Nummer, IVI und getrennter Typengenehmigung', () => {
  assert.equal(parse('BL 1').kennzeichen,'BL1');
  assert.equal(parse('ZH\n234567').kennzeichen,'ZH234567');
  assert.equal(parse('24 IVI').typengenehmigung, 'IVI');
  assert.equal(parse('Typengenehmigung\n1XS4 12').typengenehmigung, '1XS412');
  assert.equal(parse('Typengenehmigung\nMuster').typengenehmigung,'');
  assert.equal(parse('Marke und Typ\nTesla Model 3').modell,'Model 3');
});

test('Schweizer Nummernfelder ohne Beschriftung, keine Ergänzung fehlender Ziffern',()=>{
  const value=parse('18 123456789\n21 (D) SKODA Octavia\n23 (E) Fahrgestell Nr. WVWZZZ1KZBW123456\n24 (K) 1AB234\n36 (B) 14.05.2021');
  assert.equal(value.stammnummer,'123.456.789');
  assert.equal(value.modell,'Octavia');
  assert.equal(value.vin,'WVWZZZ1KZBW123456');
  assert.equal(value.typengenehmigung,'1AB234');
  assert.equal(value.erstzulassung,'2021-05-14');
  assert.equal(parse('18 12345678').stammnummer,'');
  assert.equal(parse('18 123456789\n18 123456788').stammnummer,'');
});

test('Feldprüfung berücksichtigt Lesekonflikte und schwache Wörter, ohne Werte zu ersetzen',()=>{
  const {uncertainFields}=require('../lib/registration-ocr.js');
  const values={versicherung:'AXA',vin:'WVWZZZ1KZBW123456',marke:'VW',erstzulassung:'2021-04-15'};
  const words=[{text:'123456',confidence:45},{text:'VW',confidence:98},{text:'15.04.2021',confidence:40}];
  assert.deepEqual(uncertainFields(values,{versicherung:'Allianz'},words),['versicherung','vin','erstzulassung']);
  assert.equal(values.versicherung,'AXA');
});

test('Bildhinweise unterscheiden Schrift, geringe Schärfe, weisses Papier und punktuelle Reflexion',()=>{
  const {inspect}=require('../lib/registration-ocr.js');
  const data=new Uint8ClampedArray(4*320*256);
  const scan=()=>inspect({data,width:320,height:256}).join(' ');
  const print=bg=>{
    data.fill(bg);
    for(let y=30;y<230;y+=25)for(let x=30;x<290;x+=7)data.fill(30,4*(320*y+x),4*(320*y+x+4));
  };
  assert.match(scan(),/dunkel/);
  data.fill(190);assert.match(scan(),/unscharf/);
  print(255);assert.equal(scan(),'');
  print(195);assert.equal(scan(),'');
  for(let y=80;y<150;y++)data.fill(255,4*(320*y+120),4*(320*y+180));
  assert.match(scan(),/Spiegelung/);
});
