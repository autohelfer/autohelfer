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

const {recommendations,mechanicHints,vendorNotes}=require('../lib/garage-memory.js');
const clone=()=>structuredClone(db);
test('Nur dokumentierte Lieferantenhinweise mit eigener Quelle und aktuellem Abgleich',()=>{
 const vendors=[{id:5,name:'Musterteile',bemerkung:'Retoure per Formular anmelden',telefon:'privat',docs:[{name:'privat'}]},
  {id:6,name:'Andere',bemerkung:'privat',garageId:'fremd'},{id:7,name:'Leer',bemerkung:''}];
 const opts={...ctx,vendors,ready:true,query:'Musterteile'};
 const out=vendorNotes(opts);
 assert.equal(out.length,1);assert.equal(out[0].vendor,5);assert.match(out[0].text,/Retoure/);
 assert.doesNotMatch(JSON.stringify(vendorNotes({...opts,query:''})),/privat/);
 for(const x of [{admin:false},{ready:false},{vendors:[...vendors,vendors[0]]},{query:'fremd'}])
   assert.deepEqual(vendorNotes({...opts,...x}),[]);
});
function openPoints(){
 const db=clone();
 db.auftraege[0].maengel=[{text:'Bremsbeläge vorne ersetzen'}];
 db.fahrzeuge[0].offenePunkte=[{id:10,text:'Bremsbeläge vorne ersetzen',prio:'dringend',datum:'2026-12-01',auftragId:1,erledigt:false}];
 return {...ctx,db,fid:1,kid:1};
}
test('Aktuelle Empfehlung entfällt ausschliesslich mit passendem Erledigungsnachweis',()=>{
 const input=openPoints(),job=input.db.auftraege[2],point=input.db.fahrzeuge[0].offenePunkte[0];
 assert.equal(recommendations(input)[0].point,10);
 job.checkliste=[{text:point.text,erledigt:true}];
 assert.equal(recommendations(input).length,1);
 job.status='erledigt';
 job.checkliste[0].text='Bremsbeläge hinten ersetzen';
 assert.equal(recommendations(input).length,1);
 job.checkliste[0].text=point.text;
 assert.deepEqual(recommendations(input),[]);
 job.checkliste[0].erledigt=false;job.beschreibung=point.text;job.positionen=[{typ:'arbeit',beschreibung:point.text}];
 assert.equal(recommendations(input).length,1);
 point.erledigt=true;
 assert.deepEqual(recommendations(input),[]);
});
test('Unsichere Zuordnung, gelöschte oder künftige Empfehlungen bleiben ausgeblendet',()=>{
 for(const patch of [{auftragId:2},{auftragId:77},{text:'alter Wortlaut'},{datum:'2026-12-29'},{erledigt:'false'},
   {garage_id:'fremd'},{kundeId:2},{fahrzeugId:2},{geloescht:true},{vin:'VIN-2'}]){
   const o=openPoints();Object.assign(o.db.fahrzeuge[0].offenePunkte[0],patch);
   assert.deepEqual(recommendations(o),[],JSON.stringify(patch));
 }
 const o=openPoints();
 assert.deepEqual(recommendations({...o,admin:false}),[]);
 assert.deepEqual(recommendations({...o,kid:2}),[]);
 assert.deepEqual(recommendations({...o,exclude:1}),[]);
 o.db.fahrzeuge[0].besitzHistory=[{kundeId:2,bis:'2026-11-01'}];
 delete o.db.fahrzeuge[0].offenePunkte[0].auftragId;
 assert.deepEqual(recommendations(o),[]);
 o.db.fahrzeuge[0].offenePunkte[0].kundeId=1;
 assert.equal(recommendations(o).length,1);
});
function staff(){
 const db=clone();
 db.auftraege[0].mechanikerName=db.auftraege[2].mechanikerName='Ada Test';
 db.auftraege[0].beschreibung='Bremsen prüfen · Person A · CHF 300';
 db.auftraege[0].maengel=[{text:'Bremse vorne, Telefon privat'}];
 db.auftraege[0].checkliste=[{erledigt:true,text:'Bremsbeläge kontrollieren'}];
 const profile={id:'employee',garage_id:ctx.garage,rolle:'mechaniker',aktiv:true,vorname:'Ada',nachname:'Test'};
 const employees=[{id:7,vorname:'Ada',nachname:'Test'}];
 return {db,profile,employees,actor:profile.id,garage:ctx.garage,today:ctx.today,job:3};
}
test('Mechanikerhinweis zeigt ausschliesslich neutrale Themen am eigenen aktiven Auftrag',()=>{
 const o=staff();
 const before=JSON.stringify(o);
 const result=mechanicHints(o);
 assert.match(JSON.stringify(result),/Bremsen/);
 assert.doesNotMatch(JSON.stringify(result),/CHF|Person|Test|privat|Wasserpumpe|VIN|Telefon|Kontakt/);
 assert.equal(result[0].date,'2026-12-01');
 assert.equal(before,JSON.stringify(o));
 for(const patch of [{actor:'other'},{job:1},{garage:'other'},{employees:[]},{employees:[...o.employees,{...o.employees[0],id:9}]}])
   assert.deepEqual(mechanicHints({...o,...patch}),[]);
 for(const patch of [{aktiv:false},{rolle:'admin'},{garage_id:'fremd'},{vorname:'Fremd'}])
   assert.deepEqual(mechanicHints({...o,profile:{...o.profile,...patch}}),[]);
});
test('Umteilung, Halterwechsel, offene, fremde oder mehrdeutige Quellen entfernen den Hinweis',()=>{
 for(const patch of [{mechanikerName:'Andere Person'},{status:'geplant'},{kundeId:2},{fahrzeugId:2},{garage_id:'fremd'},
   {datum:'2026-12-27'},{datum:'2026-12-03'},{geloescht:true},{auftragstyp:'intern'},{fahrzeugannahme:{job:99,kid:1,fid:1}}]){
   const o=staff();Object.assign(o.db.auftraege[0],patch);assert.deepEqual(mechanicHints(o),[],JSON.stringify(patch));
 }
 const o=staff();o.db.auftraege[2].mechanikerName='Andere Person';
 assert.deepEqual(mechanicHints(o),[]);
 const duplicate=staff();duplicate.db.auftraege.push({...duplicate.db.auftraege[0]});
 assert.deepEqual(mechanicHints(duplicate),[]);
});
test('Sprachfragen unterscheiden Quellen, ohne aktive Befehle abzufangen',()=>{
 assert.equal(intent('Was wissen wir über den Lieferanten Musterteile?').type,'vendors');
 assert.equal(intent('Welche Empfehlungen sind bei diesem Fahrzeug noch offen?').type,'points');
 assert.equal(intent('Was haben wir beim letzten Mal an diesem Auto gemacht?').type,'search');
 assert.equal(intent('Wann haben wir die Wasserpumpe ersetzt?').type,'search');
 assert.equal(intent('Neuen Lieferanten erfassen'),null);
 assert.equal(intent('Zeige offene Rechnungen'),null);
});
