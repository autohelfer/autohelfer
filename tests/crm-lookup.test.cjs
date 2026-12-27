const {test}=require('node:test');
const assert=require('node:assert/strict');
const src=require('node:fs').readFileSync('index.html','utf8');
const lookup=require('node:vm').runInNewContext('('+src.slice(src.indexOf('function ahLookup('),src.indexOf('function ahLookupOptions('))+')');
const db={kunden:[{id:1,nachname:'Müller',mobile:'+41 79 123 45 67',ort:'Testdorf'},{id:2,firma:'Test AG'},{id:3,status:'inaktiv',nachname:'Müller'}],
  fahrzeuge:[{id:1,kundeId:1,modell:'Golf',farbe:'blau',kennzeichen:'BL 123456',vin:'TESTZYX99887'},
    {id:2,kundeId:1,modell:'Polo',farbe:'rot',kennzeichen:'BL 123457'},{id:3,kundeId:1,modell:'Boxer',status:'inaktiv'}],
  auftraege:[{kundeId:1,fahrzeugId:2,status:'erledigt',beschreibung:'Kupplung ersetzen'},
    {kundeId:1,fahrzeugId:1,status:'offerte',beschreibung:'Kupplung ersetzen'}]};
test('Kombinationen, Telefonformate, VIN, Tippfehler und exakte Nummern',()=>{
  for(const q of ['Mueller Golf','Müllre BL-123456','Muller blau','BL 123456','zyx99887','0791234567 Golf','0041 79 123 45 67 Golf','4567 blau'])
    assert.deepEqual([...lookup(q,db).vehicles],[1],q);
  for(const q of ['Golf rot','BL123455','Boxer','ZYX99886','Kupplung Golf'])assert.equal(lookup(q,db).rows.length,0,q);
  assert.deepEqual([...lookup('Kupplung',db).vehicles],[2]);
  assert.deepEqual([...lookup('Test AG',db).owners.keys()],[2]);
  assert.equal(lookup('Müller',db).owners.size,1);
  assert.equal(lookup('BL123457',db).has(1,1),false);
  assert.equal(lookup('BL123457',db).has(1,2),true);
  assert.equal(lookup('Golf',{kunden:[],fahrzeuge:db.fahrzeuge}).rows.length,0);
});
