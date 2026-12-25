const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const core = require('../lib/voice-draft.js');

const today = '2026-12-25';
const appointment = 'Nächsten Dienstag um 14 Uhr Radwechsel beim blauen Golf, mit Auswuchten.';
const brake = 'Bremsen vorne ersetzen, zwei Bremsscheiben, ein Satz Beläge, eineinhalb Stunden Arbeit.';
const parse = text => core.parse(text, {today});

test('Die vier beauftragten Sätze liefern nur lokale, überprüfbare Vorschläge', () => {
  assert.equal(parse('Zeig mir die offenen Rechnungen.').kind, 'invoices');
  assert.equal(parse(appointment).kind, 'appointment');
  assert.equal(parse(brake).kind, 'lines');
  const promise = parse('Für dieses Fahrzeug ist der nächste Service gratis.');
  assert.equal(promise.kind, 'promise');
  assert.equal(promise.scope, 'naechsterService');
  assert.equal(promise.qty, 1);
  assert.equal(promise.text, 'Nächster Service gratis');
  assert.equal(Object.hasOwn(promise, 'price'), false);
});

test('Termin nennt aufgelöstes Datum, Zeit und ausdrückliche Auswuchtwahl', () => {
  const proposal = parse(appointment);
  assert.equal(proposal.date, '2026-12-29');
  assert.equal(proposal.time, '14:00');
  assert.equal(proposal.work, 'Radwechsel');
  assert.equal(proposal.balance, true);
  assert.equal(proposal.balanceSpecified, true);
  assert.equal(proposal.query, appointment);
  assert.equal(parse(appointment.replace('mit Auswuchten', 'ohne Auswuchten')).balance, false);
  assert.equal(parse(appointment.replace(', mit Auswuchten', '')).balanceSpecified, false);
});

test('Relative Zürcher Kalendertage bleiben über Jahreswechsel und Sommerzeit eindeutig', () => {
  for (const [day, date] of [['2026-12-31', '2027-01-05'], ['2026-12-29', '2027-01-05'],
    ['2027-03-26', '2027-03-30'], ['2027-10-29', '2027-11-02']]) {
    assert.equal(core.parse(appointment, {today: day}).date, date, day);
  }
  assert.equal(parse(appointment.replace('Nächsten Dienstag', 'Übermorgen')).date, '2026-12-27');
  assert.equal(parse(appointment.replace('Nächsten Dienstag', 'morgen')).date, '2026-12-26');
});

test('Korrigierte explizite Zeit und Daten werden erneut gelesen', () => {
  const source = appointment.replace('Nächsten Dienstag um 14 Uhr', 'Am 04.01.2027 um 09:30 Uhr');
  assert.equal(parse(source).date, '2027-01-04');
  assert.equal(parse(source).time, '09:30');
  assert.equal(parse(source.replace('04.01.2027', '2027-01-04')).date, '2027-01-04');
  for (const invalid of ['31.02.2027', '24.12.2026']) assert.equal(parse(source.replace('04.01.2027', invalid)).kind, 'unknown');
  for (const invalid of ['24:00', '14:60']) assert.equal(parse(source.replace('09:30', invalid)).kind, 'unknown');
  assert.equal(core.parse(appointment).kind, 'unknown');
  assert.equal(core.parse(appointment, {today: '2026-02-31'}).kind, 'unknown');
});

test('Widersprüchliche Termine bleiben ohne gebuchten oder erratenen Zeitpunkt', () => {
  for (const source of [appointment.replace('Dienstag', 'Dienstag oder Mittwoch'),
    appointment.replace('Dienstag', 'Dienstag und Mittwoch'),
    appointment.replace('um 14 Uhr', 'um 14 Uhr und um 15 Uhr'),
    appointment.replace('um 14 Uhr', 'um 14:3 Uhr'),
    appointment.replace('um 14 Uhr', 'um 14 Uhr 30'),
    appointment.replace('um 14 Uhr', 'um 14 Uhr ab 15 Uhr'),
    appointment.replace('Nächsten Dienstag', 'morgen nächsten Dienstag'),
    appointment.replace('Radwechsel', 'Service und Radwechsel'),
    appointment.replace('mit Auswuchten', 'mit und ohne Auswuchten')]) {
    assert.equal(parse(source).kind, 'unknown', source);
  }
});

test('Mengen und Einheiten bleiben bei Material und Arbeitszeit getrennt; alle Preise offen', () => {
  assert.deepEqual(parse(brake).rows, [
    {kind: 'arbeit', description: 'Bremsen vorne ersetzen', qty: 1.5, unit: 'h', price: null},
    {kind: 'material', description: 'Bremsscheiben vorne', qty: 2, unit: 'Stück', price: null},
    {kind: 'material', description: 'Bremsbeläge vorne', qty: 1, unit: 'Satz', price: null}
  ]);
});

test('Korrigierbare Mengenvarianten verwenden denselben Parser', () => {
  for (const count of ['1,5', '1.5', 'anderthalb', 'eineinhalb']) {
    assert.equal(parse(brake.replace('eineinhalb', count)).rows[0].qty, 1.5, count);
  }
  const typed = 'Bremsen vorne ersetzen; 2 Bremsscheiben; 1 Satz Bremsbeläge; 90 Minuten Arbeit.';
  assert.deepEqual(parse(typed).rows, parse(brake).rows);
  const corrected = parse(brake.replace('zwei Bremsscheiben', 'vier Bremsscheiben').replace('ein Satz', 'zwei Sätze').replace('eineinhalb', 'zwei'));
  assert.equal(corrected.rows[0].qty, 2);
  assert.equal(corrected.rows[1].qty, 4);
  assert.equal(corrected.rows[2].qty, 2);
  assert.equal(parse(brake.replaceAll('vorne', 'hinten')).rows[1].description, 'Bremsscheiben hinten');
});

test('Negationen, widersprüchliche Achsen und mehrdeutige Mengen erzeugen keine Positionen', () => {
  for (const text of [brake.replace('zwei', 'zwei oder vier'), brake.replace('zwei', 'keine'),
    brake.replace('zwei', '1,5'), brake.replace('zwei', '0'), brake.replace('zwei', '-2'),
    brake.replace('zwei Bremsscheiben', 'zwei Bremsscheiben hinten'),
    brake.replace('ein Satz', 'ein bis zwei Sätze'), brake.replace('eineinhalb Stunden', 'Stunden'),
    brake.replace('eineinhalb', '25'), brake.replace('ein Satz Beläge', 'Beläge'),
    brake.replace('ein Satz Beläge', 'ein Satz Beläge, zwei Bremsscheiben'),
    brake.replace('zwei Bremsscheiben', 'zwei Bremsscheiben zu CHF 80')]) {
    assert.equal(parse(text).kind, 'unknown', text);
  }
});

test('Negative und nicht passende Befehle erzeugen keine zugesagte Leistung oder Navigation', () => {
  for (const text of ['Zeig mir nicht die offenen Rechnungen.', 'Keine offenen Rechnungen.',
    'Für dieses Fahrzeug ist der nächste Service nicht gratis.', 'Vielleicht ist der nächste Service gratis.',
    'Für dieses Fahrzeug ist ein Service gratis.', 'Bremsen vorne ersetzen.', '', null, {}, 'x'.repeat(3501)]) {
    assert.equal(parse(text).kind, 'unknown');
  }
});

const customers = [{id: 1, status: 'aktiv', garageId: 'testgarage-a'}, {id: 2, status: 'aktiv', garageId: 'testgarage-a'},
  {id: 3, status: 'inaktiv'}, {id: 4, geloescht: true}, {id: 5, aktiv: false}];
const car = {id: 1, kundeId: 1, marke: 'VW', modell: 'Golf 7', kennzeichen: 'BL123456', farbe: 'Blau', garageId: 'testgarage-a'};

test('Zwei passende Golf bleiben zwei bewusste Auswahlmöglichkeiten', () => {
  const cars = [car, {...car, id: 2, kundeId: 2, modell: 'Golf 8', kennzeichen: 'BS654321'},
    {...car, id: 3, modell: 'Polo'}, {...car, id: 4, farbe: 'Rot'}];
  assert.deepEqual(core.vehicles(appointment, cars, customers).map(f => f.id), [1, 2]);
  assert.deepEqual(core.vehicles('Radwechsel beim roten Golf', cars, customers).map(f => f.id), [4]);
});

test('Fehlende oder unbekannte Farbe wird als ungeprüfte Kandidatur erhalten', () => {
  const cars = [car, {...car, id: 2, kundeId: 2, farbe: ''}, {...car, id: 3, farbe: 'Unbekannt'}];
  const candidates = core.vehicles(appointment, cars, customers);
  assert.deepEqual(candidates.map(f => f.colorUnknown), [false, true, true]);
  assert.equal(core.vehicles(appointment, [{...car, farbe: ''}], customers)[0].colorUnknown, true);
  assert.equal(core.vehicles('Radwechsel beim Golf', [{...car, farbe: ''}], customers)[0].colorUnknown, false);
  assert.deepEqual(core.vehicles('Radwechsel beim blauen Glof', [car], customers), []);
});

test('Markenvarianten, Kontrollschilder und Farben sind ohne unscharfe Namenswahl suchbar', () => {
  for (const plate of ['BL 123 456', 'BL-123456', 'BL123456', 'BL 123’456']) {
    assert.deepEqual(core.vehicles('Radwechsel für ' + plate, [car], customers).map(f => f.id), [1], plate);
  }
  assert.deepEqual(core.vehicles('Radwechsel für Volkswagen Golf', [car], customers).map(f => f.id), [1]);
  assert.deepEqual(core.vehicles('Radwechsel beim weissen Golf', [{...car, farbe: 'Weiss metallic'}], customers).map(f => f.id), [1]);
  assert.deepEqual(core.vehicles('Radwechsel beim silbernen Golf', [{...car, farbe: 'Silber'}], customers).map(f => f.id), [1]);
  for (const source of ['BL1234567 Golf', 'BL123457', 'BL123456 und BS123456', 'Audi BL123456',
    'blauer oder roter Golf', 'kein Radwechsel beim Golf']) {
    assert.deepEqual(core.vehicles(source, [car], customers), [], source);
  }
});

test('Fremde, inaktive und widersprüchliche Halter bleiben ausgeschlossen', () => {
  const cars = [car, ...[3, 4, 5, 9].map((kundeId, i) => ({...car, id: i + 2, kundeId})),
    {...car, id: 8, garageId: 'testgarage-b'}, {...car, id: 9, status: 'inaktiv'}, {...car, id: 10, geloescht: true},
    {...car, id: 11, besitzHistory: [{kundeId: 2, von: '2026-01-01', bis: null}]},
    {...car, id: 12, besitzHistory: [{kundeId: 1, bis: null}, {kundeId: 2, bis: null}]}];
  assert.deepEqual(core.vehicles(appointment, cars, customers).map(f => f.id), [1]);
  assert.deepEqual(core.vehicles(appointment, [car], [...customers, {...customers[0]}]), []);
  assert.deepEqual(core.vehicles(appointment, [car, {...car}], customers), []);
});

test('Frühere Halter verhindern keinen eindeutigen aktuellen Fahrzeugbezug', () => {
  const owned = {...car, besitzHistory: [{kundeId: 2, von: '2025-01-01', bis: '2026-01-01'},
    {kundeId: 1, von: '2026-01-01', bis: null}]};
  assert.deepEqual(core.vehicles(appointment, [owned], customers).map(f => f.id), [1]);
});

test('Parser und Kandidatensuche verändern weder Daten noch Originaltext', () => {
  const cars = [structuredClone(car)], people = structuredClone(customers), before = JSON.stringify([cars, people]);
  const proposal = parse(brake);
  const result = core.vehicles(appointment, cars, people);
  result[0].farbe = 'Rot';
  assert.equal(JSON.stringify([cars, people]), before);
  assert.equal(proposal.query, brake);
  assert.equal(parse(brake).rows.every(row => row.price === null), true);
});

test('Wiederholbare Vorschläge sind nach Garage, Benutzer, Rolle, Betrieb und Ziel getrennt', () => {
  const scope = {garage: 'garage-a', actor: 'admin-a', role: 'admin', mode: 'test', job: 1, kunde: 1, fz: 1};
  assert.equal(core.key(brake, scope), core.key(brake.toUpperCase(), {...scope}));
  assert.equal(core.key(brake, scope), core.key(brake.replace(/\.$/, ''), scope));
  for (const [name, value] of [['garage', 'garage-b'], ['actor', 'admin-b'], ['role', 'mechaniker'], ['mode', 'live'],
    ['job', 2], ['kunde', 2], ['fz', 2]]) assert.notEqual(core.key(brake, scope), core.key(brake, {...scope, [name]: value}), name);
  assert.notEqual(core.key(brake, scope), core.key(brake.replace('zwei', 'vier'), scope));
  assert.equal(core.key('1,5 Stunden', scope), core.key('1.5 Stunden', scope));
});

test('Dasselbe Modul läuft ohne Abhängigkeiten als Browserglobal', () => {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(join(__dirname, '../lib/voice-draft.js'), 'utf8'), context);
  assert.equal(context.ahVoiceCore.parse(brake).kind, 'lines');
  assert.equal(context.ahVoiceCore.parse(appointment, {today}).date, '2026-12-29');
  assert.equal(typeof context.ahVoiceCore.vehicles, 'function');
  assert.equal(Object.isFrozen(context.ahVoiceCore), true);
});

test('Zusatzarbeiten werden nicht aus dem vereinfachten Termintext entfernt',()=>{
  assert.equal(core.parse('Nächsten Dienstag um 14 Uhr Radwechsel beim blauen Golf und Wintercheck.',{today:'2026-12-28'}).kind,'unknown');
  assert.equal(core.parse('Nächsten Dienstag um 14 Uhr Radwechsel beim blauen Golf, Batterie ersetzen.',{today:'2026-12-28'}).kind,'unknown');
});
