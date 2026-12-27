const {test} = require('node:test');
const assert = require('node:assert/strict');
const api = require('../lib/tire-read.js');
const {parse, parseDOT, validDOT} = api;
const empty = {brand:'', model:'', size:'', index:'', dot:'', conflicts:[]};

test('Browser und Tests verwenden dieselbe lokale Auswertung', () => {
  assert.equal(globalThis.ahTireRead, api);
  assert.deepEqual(parse(['MICHELIN PILOT SPORT 5 225/45 R18 95Y XL', 'DOT M7 LW F0X 2124']), {
    brand:'Michelin', model:'Pilot Sport 5', size:'225/45 R18', index:'95Y XL', dot:'2124', conflicts:[]
  });
});

test('Wiederholte Lesungen, alternative Schreibweisen und Zeilenumbrüche', () => {
  assert.deepEqual(parse([
    'Continental\nWinterContact TS870P\n205/55R1691V', 'CONTINENTAL winter contact ts 870 p',
    '205 ⁄ 55 R 16 91 V', '205 55 R16 91V'
  ]), {...empty, brand:'Continental', model:'WinterContact TS 870 P', size:'205/55 R16', index:'91V'});
  assert.deepEqual(parse(['GOOD YEAR', 'VECTOR 4SEASONS GEN-3 SUV']),
    {...empty, brand:'Goodyear', model:'Vector 4Seasons Gen-3 SUV'});
});

test('Modellreihe nur mit vollständig gelesener, eindeutiger Variante ergänzen', () => {
  const family = ['MICHELIN', 'PILOT SPORT'];
  assert.deepEqual(parse(family), {...empty, brand:'Michelin', model:'Pilot Sport'});
  assert.deepEqual(parse([...family, 'PILOT SPORT 4']), {...empty, brand:'Michelin', model:'Pilot Sport 4'});
  assert.deepEqual(parse([...family, 'PILOT SPORT 4', 'PILOT SPORT 5']),
    {...empty, brand:'Michelin', conflicts:['model']});
});

test('Dimension und Last-/Geschwindigkeitsindex entsprechen der Reifenkontrolle', () => {
  for (const [text, size, index] of [
    ['205/55R1691V', '205/55 R16', '91V'],
    ['225/45R1794Y', '225/45 R17', '94Y'],
    ['LT225/75R16C 109/107T', '225/75 R16C', '109/107T'],
    ['195 / 70 R 15C 104 / 102 R', '195/70 R15C', '104/102R'],
    ['255 / 40 ZR19 (100Y) EXTRA LOAD', '255/40 R19', '100Y XL'],
    ['245/40ZR18 97(Y) XL', '245/40 R18', '97Y XL'],
    ['P225/60R17 99H', '225/60 R17', '99H'],
    ['225/45R18 95YXL', '225/45 R18', '95Y XL'],
    ['225/45R17 194Y', '225/45 R17', ''],
    ['205/55 R16 MAX LOAD 670 KG', '205/55 R16', '']
  ]) assert.deepEqual(parse([text]), {...empty, size, index}, text);
  assert.deepEqual(parse(['225/45R17', '225/45 R17', '225/ 15R17', '45 R17']),
    {...empty, size:'225/45 R17'});
});

test('Unleserliche Zeichen und unbekannte Wörter werden nicht ergänzt', () => {
  for (const value of [undefined, [], [''], [null, 1234, {}], ['ABCPIRELLI X MICHELINX SPORT 5'],
    ['OUTSIDE TUBELESS RADIAL M+S 91V MAX 350 KPA 2024'], ['225/4S R18 95Y XL'],
    ['P25/45R17'], ['225/46R17'], ['225/45 R18123'], ['225/45 R38'], ['225 45 18'], ['2225/45R18']]) {
    assert.deepEqual(parse(value), empty);
  }
  assert.deepEqual(parse(['PILOT SPORT 4 S']), {...empty, model:'Pilot Sport 4 S'});
  assert.deepEqual(parse(['PIRELLI NEW MODEL XYZ']), {...empty, brand:'Pirelli'});
  assert.deepEqual(parse(['225/45 R18 95YX']), {...empty, size:'225/45 R18'});
  assert.deepEqual(parse(['225/45 R18', '95Y XL']), {...empty, size:'225/45 R18'});
});

test('Widersprüchliche Lesungen bleiben auch bei mehrheitlicher Erkennung leer', () => {
  const a = 'MICHELIN PILOT SPORT 5 225/45 R18 95Y XL DOT 3424';
  const b = 'PIRELLI P ZERO 205/55 R16 91V DOT 3423';
  assert.deepEqual(parse([a, a, b]), {...empty, conflicts:['brand','model','size','index','dot']});
  assert.deepEqual(parse(['225/45 R18 95Y', '225/45 R18 95V']),
    {...empty, size:'225/45 R18', conflicts:['index']});
  assert.deepEqual(parse(['225/45 R18 95Y', '225/45 R19']),
    {...empty, conflicts:['size']});
  assert.deepEqual(parse(['PIRELLI PILOT SPORT 5']), {...empty, brand:'Pirelli', conflicts:['model']});
  assert.deepEqual(parse(['MICHELIN PILOT SPORT 4', 'MICHELIN PILOT SPORT 5']),
    {...empty, brand:'Michelin', conflicts:['model']});
});

test('Plausibilität der DOT-Woche und des Herstellungsjahres', () => {
  const year = new Intl.DateTimeFormat('en', {timeZone:'Europe/Zurich', year:'numeric'}).format(new Date());
  for (const value of ['0100', '5323', '01'+year.slice(2)]) assert.equal(validDOT(value), true, value);
  for (const value of ['0023', '5421', '0199', '01'+String(Number(year)+1).slice(2),
    '102', '12345', ' 0123', 'O123', 'DOT 0123', 1422, undefined]) assert.equal(validDOT(value), false);
});

test('DOT braucht einen Kontext oder einen gezielten Scan der vier Ziffern', () => {
  for (const value of ['DOT 0123', 'DOT0123', 'DOT M7 LW F0X (0123)', 'D0T: ABCDEF123 0123',
    'DOTM7LWF0X0123', 'DOT 0123 TREAD']) {
    assert.equal(parse([value]).dot, '0123', value);
  }
  assert.equal(parse(['0123', '2024']).dot, '');
  assert.equal(parse(['OOTU9U1CD4522']).dot, '');
  assert.equal(parseDOT(['OOTU9U1CD4522']), '4522');
  assert.equal(parseDOT(['0123', '(0123)', 'DOT 0123']), '0123');
  assert.equal(parseDOT(['0123', '0223']), '');
  for (const value of ['TREAD 2024', 'YEAR 2024', 'DOT YEAR 2024', 'DOT 012345', 'DOT 1323 1324',
    'DOT 4 2024', 'DOT A2 0123X', 'DOT 0023', 'DOT 5388', 'DOT 5423', 'DOT\nJAN 2024']) {
    assert.equal(parseDOT([value]), '', value);
    assert.equal(parse([value]).dot, '', value);
  }
});
