const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'..','index.html'),'utf8');
const env={};vm.runInNewContext(html.slice(html.indexOf('function rlTodayMatches('),html.indexOf('function renderReifenlager()')),env);
const day='2026-12-19';
const row={id:1,kundeId:10,fahrzeugId:20,status:'eingelagert',saison:'winter'};
const job={id:1,kundeId:10,fahrzeugId:20,datum:day,status:'geplant',beschreibung:'Radwechsel',ankunft:'08:00'};
const cars=[{id:20,kundeId:10},{id:21,kundeId:10}],customers=[{id:10},{id:11}];
const run=(rows=[row],orders=[job],vehicles=cars)=>env.rlTodayMatches(rows,orders,vehicles,customers,day);
test('Eindeutiger Satz und heutiger Radwechsel, auch Schnelltermin und Einlagerung',()=>{
 for(const beschreibung of ['Radwechsel','Winterräder montieren','Radwechsel mit Einlagerung','Service + Reifenwechsel','Räder mont.']){
  const r=run([row],[{...job,beschreibung}]);assert.equal(r.matches.size,1,beschreibung);assert.equal(r.matches.get(1).reason,'',beschreibung);
 }
});
test('Keine abgeschlossenen, gelöschten, internen, fremden oder morgigen Aufträge',()=>{
 for(const change of [{status:'storniert'},{status:'fertig'},{status:'fakturiert'},{status:'erledigt'},{status:'offerte'},{geloescht:true},{auftragstyp:'intern'},{datum:'2026-12-20'},{fahrzeugId:21}]){
  assert.equal(run([row],[{...job,...change}]).matches.size,0,JSON.stringify(change));
 }
});
test('Service und reine Einlagerung oder Demontage werden nicht als Montage gedeutet',()=>{
 for(const beschreibung of ['Service','Radlager wechseln','Reifenprofil prüfen','Winterräder einlagern','Räder demontieren','Reifenhotel Einlagerung']){
  assert.equal(run([row],[{...job,beschreibung}]).matches.size,0,beschreibung);
 }
});
test('Mehrfachtreffer bleiben unentschieden; eindeutige explizite Saison grenzt ein',()=>{
 const rows=[row,{...row,id:2,saison:'sommer'}];
 assert.equal(run(rows).matches.size,2);
 assert.ok([...run(rows).matches.values()].every(m=>m.reason));
 const result=run(rows,[{...job,beschreibung:'Winterräder montieren'}]);
 assert.equal(result.matches.size,1);assert.equal(result.matches.get(1).reason,'');
 assert.ok(run([...rows,{...row,id:3}],[{...job,beschreibung:'Winterräder montieren'}]).matches.get(1).reason);
});
test('Fehlende oder widersprüchliche Zuordnung, unbekannte Saison und doppelte Termine werden geprüft',()=>{
 for(const other of [{...row,id:2,fahrzeugId:null},{...row,id:2,kundeId:11},{...row,id:2,saison:null}]){
  assert.ok(run([row,other]).matches.get(1).reason);
 }
 assert.ok(run([row],[job],[]).matches.get(1).reason);
 assert.ok(run([row],[job,{...job,id:2}]).matches.get(1).reason);
 assert.ok(run([{...row,saison:'sommer'}]).matches.get(1).reason);
});
test('Ausgegebene und andere Fahrzeuge nicht vorbereiten; fehlende Sätze im Reifenhotel als Hinweis',()=>{
 assert.equal(run([{...row,status:'ausgegeben'},{...row,id:2,fahrzeugId:21}]).matches.size,0);
 assert.equal(run([],[{...job,reifenhotel:true}]).issues.length,1);
 assert.equal(run([row],[{...job,beschreibung:'Sommerräder montieren'}]).issues.length,1);
});
test('Unverknüpfte Gasttermine werden als Prüfung angezeigt, nicht nach Namen geraten',()=>{
 const r=run([row],[{...job,kundeId:null,fahrzeugId:null,schnellinfo:'Kunde mit Winterrädern'}]);
 assert.equal(r.matches.size,0);assert.equal(r.issues.length,1);
});

test('Der Abschluss kennt die Arbeiten aus dem Leistungskatalog und ignoriert Zusätze und Absagen',()=>{
 vm.runInNewContext(html.slice(html.indexOf('function rwIsChange('),html.indexOf('function rwSummary(')),env);
 for(const beschreibung of ['Kompletträder montieren bis 18" (inkl. Auswuchtung + Material)','Reifen de- und montieren ab 19"','Pneus aufziehen','Radwechsel','Winterräder montieren + Sommerräder einlagern']){
   const a={...job,beschreibung:'Service',positionen:[{typ:'arbeit',beschreibung}]};
   assert.ok(env.rwIsChange(a),beschreibung);
   assert.equal(run([row],[a]).matches.size,1,beschreibung);
   assert.ok(!env.rwIsChange({...a,reifenwechsel:{mounted:'winter'}}));
   assert.ok(!env.rwIsChange({...a,auftragstyp:'intern'}));
   assert.ok(!env.rwIsChange({...a,positionen:[{typ:'material',beschreibung}]}));
 }
 for(const beschreibung of ['Ölwechsel und Reifen prüfen','Kein Radwechsel','Reifenhotel Einlagerung','Aufschlag Montage Runflat-Reifen (pro Reifen)','Räder demontieren','Radlager wechseln']){
   assert.ok(!env.rwIsChange({...job,beschreibung}),beschreibung);
 }
});

test('30 · Reifenlager exportiert Firma, Privatperson und Freitext in XLS und CSV',async()=>{
 const rows=[1,2,3,4].map(kundeId=>({kundeId,einlagerungsNr:2000+kundeId,kundeFreitext:kundeId===4?'Gast':''}));
 const db={kunden:[{id:1,firma:'ABC & Co',kundenArt:'firma'},{id:2,kundenArt:'privat',vorname:'Lisa',nachname:'Meier'},
   {id:3,firma:'Transport AG',vorname:'Max',nachname:'Muster'}],fahrzeuge:[]};
 let exported;
 const ctx={db,Blob,isoDate:()=>day,rlGetVisible:()=>rows,
   document:{createElement:()=>({click(){}})},URL:{createObjectURL:b=>{exported=b}}};
 vm.runInNewContext(html.slice(html.indexOf('function rlExportCustomer('),html.indexOf("el('btn-rl-export-xls')")),ctx);
 ctx.rlExportXls();
 const xls=await exported.text();
 assert.match(xls,/>ABC &amp; Co</);
 ctx.rlExportCsv();
 const csv=await exported.text();
 assert.match(csv,/"ABC & Co"/);
 for(const doc of [csv,xls]){
   assert.doesNotMatch(doc,/undefined/);
   for(const name of ['Lisa Meier','Transport AG','Gast'])assert.ok(doc.includes(name));
 }
});
