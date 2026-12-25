const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'../index.html'),'utf8');
function part(start,end,offset=0){const a=html.indexOf(start,offset),b=html.indexOf(end,a+start.length);assert.ok(a>=0&&b>a);return html.slice(a,b);}
const day='2026-12-28',env={isoDate:()=>day};
vm.runInNewContext([part('function rlProfilwert(','function stRlTip('),part('function rlTodayMatches(','function renderReifenlager('),part('function rwIsChange(','function rwSummary('),part('function rvCandidates(','// Ende der Reifenauswahl'),part('function rvIdentity(','function rvOffer(')].join('\n'),env);
const k={id:1,vorname:'Mara',nachname:'Muster',mobile:'079 000 00 00'},f={id:2,kundeId:1,marke:'Test',modell:'Wagen'};
const r={ersatzAchse:'all',id:3,kundeId:1,fahrzeugId:2,status:'eingelagert',saison:'winter',umfang:'komplett',einlagerungsNr:'TEST3',regal:'A1',datumEin:'2026-10-01',pruefDatum:'2026-12-27',zustand:'nok',handlungsbedarf:'Ersatz vorne notwendig',ptVL:2,ptVR:2,ptHL:5,ptHR:5,breite:'225',quer:'45',rad:'R18',groesseSyncHinten:true};
const candidate=(row=r,jobs=[])=>env.rvCandidates([row],jobs,[f],[k],{},day)[0];
test('Nur ein datierter dokumentierter Ersatzbefund bereitet eine Verkaufschance vor',()=>{
 assert.equal(candidate().documented,true);
 for(const change of [{pruefDatum:''},{pruefDatum:'2026-12-29'},{pruefDatum:'2026-09-30'},{zustand:'ok',handlungsbedarf:''}])assert.equal(candidate({...r,...change}).documented,false);
 const unknown=candidate({...r,ptVL:null,ptVR:'',ptHL:undefined,ptHR:null});assert.equal(unknown.min,null);assert.equal(unknown.documented,true);
 assert.ok(unknown.lines.every(p=>p.preis===undefined&&p.preisUnbekannt===true));
});
test('Bei Mischbereifung müssen beide Dimensionen bekannt bleiben',()=>{
 assert.equal(candidate({...r,groesseSyncHinten:false}).dimensionsReady,false);
 const c=candidate({...r,groesseSyncHinten:false,breiteH:'255',querH:'40',radH:'R18'});assert.equal(c.dimensionsReady,true);
 assert.equal(c.lines.length,2);assert.ok(c.lines.every(p=>p.menge===2));
});
test('Stabile Satz-ID erhält Offerte und Kundenentscheid über Lageränderungen',()=>{
 const first=candidate(),legacy='["lager",1,2,3,"ALTE-NR","winter","2025-10-01"]';
 const moved=candidate({...r,einlagerungsNr:'KORRIGIERT',regal:'B2',datumEin:'2026-11-01'},[{id:9,kundeId:1,fahrzeugId:2,status:'offerte',reifenOfferte:legacy}]);
 assert.equal(moved.key,first.key);assert.equal(moved.offer.id,9);assert.equal(env.rvKeyMatches('["lager",1,99,3]',moved),false);
 const profile={tireContacts:{[legacy]:{state:'declined',at:'2026-12-20'}}};assert.equal(env.rvContactState(profile,moved).status.state,'declined');assert.equal(env.rvContactState(profile,moved).review,true);
 const current={tireContacts:{[moved.key]:{state:'declined',at:'2026-12-27T12:00:00Z',basis:env.rvConditionKey(moved)}}};assert.equal(env.rvContactState(current,moved).review,false);
 assert.equal(env.rvContactState(current,candidate({...r,handlungsbedarf:'Neuer Befund'})).review,true);
});
test('Werkstattauftrag ist kein Beleg für eine Lieferantenbestellung',()=>{
 const c=candidate(),job={id:9,kundeId:1,fahrzeugId:2,status:'geplant',datum:'2027-01-05',beschreibung:'Neue Reifen',reifenOfferte:c.key};
 const withJob=candidate(r,[job]);env.rvCurrent=()=>[withJob];env.ahSales={contact:()=>({wa:'41790000000'})};env.formatDateDE=s=>s;
 env.states={open:'Offen',contacted:'Kontaktiert',sent:'Gesendet',followup:'Nachfassen',ordered:'Bestellt',declined:'Abgelehnt'};
 const begin=html.indexOf('async function openReifenVerkaufsliste(');vm.runInNewContext(part('  function prepare(store){','  function matches(c){',begin),env);
 const [result]=env.prepare({'a:1':{rev:1,data:{wa:{state:'ok',dest:'41790000000'}}}});assert.equal(result.state,'open');assert.equal(result.step,'Auftrag prüfen');
});

test('Fehlende Altwerte werden weder zu einer hinteren Dimension noch zu Radzuständen',()=>{
 const old={...r};delete old.groesseSyncHinten;
 const c=candidate(old);assert.equal(c.dimensionsReady,false);assert.equal(c.wheels[2].dimension,null);
 assert.ok(c.wheels.every(w=>w.condition===null&&w.day===null&&w.dot===null));
 const known=candidate({...r,zustandVL:'replace',pruefDatumVL:'2026-12-27',dotVL:'1124',ptVR:null});
 assert.equal(known.wheels[0].condition,'replace');assert.equal(known.wheels[0].day,'2026-12-27');assert.equal(known.wheels[0].dot,'1124');assert.equal(known.wheels[1].depth,null);
});

test('Ein unabhängiger Reifenplan verändert den geprüften Rechnungsentwurf',()=>{
 const context={ahSyncStable:x=>x};vm.runInNewContext(part('function ahInvoiceKey(','function ahCanInvoice('),context);
 const a={id:1,kundeId:1,fahrzeugId:2};const original=context.ahInvoiceKey(a,false);
 const first=context.ahInvoiceKey({...a,reifenPlan:{version:1,setId:3,balance:false}},false);
 assert.notEqual(first,original);assert.notEqual(context.ahInvoiceKey({...a,reifenPlan:{version:1,setId:4,balance:false}},false),first);
});

test('Verneinter Ersatzbedarf und Platzhalter erzeugen keine freigegebene Verkaufsvorbereitung',()=>{
 for(const note of ['Kein Ersatz notwendig','Kein Schaden festgestellt','Kein Riss','Ersatz nicht nötig'])assert.equal(candidate({...r,handlungsbedarf:note,ersatzbedarf:true}).documented,false,note);
 assert.equal(candidate({...r,ersatzbedarf:false}).documented,false);
 assert.equal(candidate({...r,breite:'unbekannt',quer:'?',rad:'?'}).dimensionsReady,false);
 const unknown=candidate({...r,ersatzAchse:null});assert.equal(unknown.axleReady,false);assert.equal(unknown.lines[0].menge,null);
 const front=candidate({...r,ersatzAchse:'front'});assert.equal(front.lines.length,1);assert.equal(front.lines[0].menge,2);assert.equal(front.lines[0].achse,'vorne');
});
test('Neuerer Kundenentscheid unter altem Satzschlüssel bleibt bindend und wird nachvollziehbar aufgelöst',()=>{
 const c=candidate(),alias='["lager",1,2,3,"ALT","winter","2025-10-01"]';
 const profile={tireContacts:{[c.key]:{state:'open',at:'2026-12-26',basis:env.rvConditionKey(c)},[alias]:{state:'declined',at:'2026-12-27',note:'Kunde möchte noch warten'},other:{state:'ordered'}}};
 const decision=env.rvContactState(profile,c);assert.equal(decision.status.state,'declined');assert.equal(decision.review,true);
 const saved=env.rvRecordDecision(profile,c,{state:'open',at:'2026-12-28',basis:env.rvConditionKey(c)});
 assert.equal(saved.tireContacts[alias],undefined);assert.equal(saved.tireContacts.other.state,'ordered');
 assert.ok(saved.tireContacts[c.key].history.some(x=>x.state==='declined'&&x.note==='Kunde möchte noch warten'));
 assert.equal(profile.tireContacts[alias].state,'declined');assert.equal(env.rvContactState(saved,c).review,false);
});

test('Bewusst unbekannter Bedarf und Achsenwidersprüche werden nicht aus alten Montageangaben aufgefüllt',()=>{
 assert.equal(candidate({...r,ersatzbedarf:null}).documented,false);
 const record={...r,pruefAnlass:'Service',montagePruefung:{setId:r.id,day:r.pruefDatum,occasion:'Service',note:r.handlungsbedarf,profiles:[2,2,5,5],grade:'recommend',axle:'rear'}};
 assert.equal(candidate(record).documented,false);
 delete record.ersatzAchse;assert.equal(candidate(record).documented,true);assert.equal(candidate(record).lines[0].menge,2);
 record.ersatzAchse=null;assert.equal(candidate(record).documented,false);assert.equal(candidate(record).axleReady,false);
});
test('Ein mehrdeutiger Halterverlauf ist auch vor einer internen Reifenofferte ungeklärt',()=>{
 const car={...f,besitzHistory:[{kundeId:1,von:'2026-01-01',bis:null},{kundeId:1,von:'2026-06-01',bis:null}]};
 const [c]=env.rvCandidates([r],[],[car],[k],{},day);assert.equal(c.safe,false);assert.equal(c.offer,null);
});

 test('Unklare Alttexte und eine unauffällige Montagekontrolle ersetzen keinen positiven Befund',()=>{
   for(const note of ['Ersatzbedarf bei Kontrolle dokumentiert','Ersatz prüfen','Reifen begutachten'])assert.equal(candidate({...r,handlungsbedarf:note}).documented,false,note);
   for(const note of ['Ersatz vorne notwendig','Erneuerung empfohlen','Winterreifen erneuern'])assert.equal(candidate({...r,handlungsbedarf:note}).documented,true,note);
   const checked={...r,ersatzbedarf:true,pruefAnlass:'Service',montagePruefung:{setId:r.id,day:r.pruefDatum,occasion:'Service',note:r.handlungsbedarf,profiles:[2,2,5,5],grade:'ok',axle:'all'}};
   assert.equal(candidate(checked).documented,false);
 });
