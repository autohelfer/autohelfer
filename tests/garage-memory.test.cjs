const {test}=require('node:test');
const assert=require('node:assert/strict');
const {build,intent,tokens}=require('../lib/garage-memory.js');
const db={kunden:[{id:1,vorname:'Test',bemerkungen:'Vor Zusatzarbeiten telefonieren.'},{id:2,vorname:'Andere Person',bemerkungen:'Privater Kundenwunsch'}],
 fahrzeuge:[{id:1,kundeId:1,marke:'VW',modell:'Golf',vin:'VIN-1'},{id:2,kundeId:2,marke:'Skoda',modell:'Fabia',vin:'VIN-2'}],
 auftraege:[{id:1,kundeId:1,fahrzeugId:1,datum:'2026-12-01',status:'fakturiert',beschreibung:'Kühlmittelverlust',mechNotizen:'Wasserpumpe ersetzt'},
 {id:2,kundeId:2,fahrzeugId:2,datum:'2026-12-02',status:'erledigt',beschreibung:'Kühlmittelverlust',notizen:'Privat',mechNotizen:'Vertraulich'},
 {id:3,kundeId:1,fahrzeugId:1,datum:'2026-12-03',status:'geplant',beschreibung:'Bremsen prüfen'},
 {id:4,kundeId:1,fahrzeugId:1,datum:'2026-12-04',status:'offerte',beschreibung:'Geheim'},
 {id:5,kundeId:2,fahrzeugId:1,datum:'2026-12-04',status:'erledigt',beschreibung:'Falscher Halter'}]};
const ctx={db,garage:'test-garage',today:'2026-12-27',admin:true};
test('only current holder, dated documents, status and customer remarks; no data modification',()=>{
 const before=JSON.stringify(db);const list=build({...ctx,fid:1,kid:1});
 assert.deepEqual(list.map(x=>x.job).filter(Boolean),[3,1]);
 assert.match(list[0].status,/offen/);assert.match(list.find(x=>x.job===1).text,/Wasserpumpe/);
 assert.ok(list.some(x=>x.kind==='customer'));assert.equal(JSON.stringify(db),before);
 assert.deepEqual(build({...ctx,fid:1,kid:2}),[]);assert.deepEqual(build({...ctx,admin:false}),[]);
 assert.deepEqual(build({...ctx,db:{...db,garageId:'other'}}),[]);
 assert.deepEqual(build({...ctx,fid:1,exclude:1}).map(x=>x.job).filter(Boolean),[3]);
});
test('ambiguous identities and wrong garage records fail closed',()=>{
 assert.deepEqual(build({...ctx,fid:1,db:{...db,fahrzeuge:[...db.fahrzeuge,{...db.fahrzeuge[0],id:3}]}}),[]);
 assert.deepEqual(build({...ctx,fid:1,db:{...db,kunden:[...db.kunden,{id:1}]}}),[]);
 assert.deepEqual(build({...ctx,query:'Kühlmittelverlust',db:{...db,auftraege:db.auftraege.map(a=>({...a,garage_id:'foreign'}))}}),[]);
 assert.deepEqual(build({...ctx,today:'2026-02-30'}),[]);
});
test('keyword results and similar case only from completed work, without unrelated customer remarks',()=>{
 assert.equal(build({...ctx,fid:1,query:'Wasserpumpe'})[0].job,1);
 assert.equal(build({...ctx,fid:1,query:'unbekannter Fehler'}).length,0);
 const result=build({...ctx,fid:1,similar:true,query:'Kühlmittelverlust'});
 assert.equal(result.length,1);assert.equal(result[0].job,2);
 assert.equal(result[0].title,'Skoda Fabia');assert.doesNotMatch(result[0].text,/Privat|Vertraulich/);
 assert.equal(build({...ctx,similar:true,query:'Bremsen'}).length,0);
});
test('explicit intent without hijacking management goals, invoice or appointment commands',()=>{
 assert.deepEqual(intent('Merk dir: Klimaanlage prüfen'),{type:'remember',query:'Klimaanlage prüfen'});
 assert.equal(intent('Merk dir: Ziel den Bestand reduzieren'),null);
 assert.equal(intent('Zeige offene Rechnungen'),null);
 assert.equal(intent('Bei welchem Fahrzeug hatten wir dasselbe Fehlerbild?').type,'similar');
 assert.equal(intent('Was haben wir versprochen?').type,'promises');
 assert.deepEqual(tokens('Ähnliche Fälle Kühlmittelverlust'),['kuhlmittelverlust']);
});
