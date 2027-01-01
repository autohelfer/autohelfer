const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const core=vm.runInNewContext(html.split('// L5-WORK-START')[1].split('// L5-WORK-END')[0]+'\nl5Work');
function fixture(values=[65,55,60,50,60]){
 const car={id:1,kundeId:1,marke:'Beispiel',modell:'Eins',motor:'1.6'};
 const db={kunden:[{id:1}],fahrzeuge:[car],auftraege:[],rechnungen:[]};
 for(const [i,m] of values.entries()){
  const datum='2026-12-'+String(i+1).padStart(2,'0');
  db.auftraege.push({id:i+1,kundeId:1,fahrzeugId:1,datum,geplantH:.5,status:'freigegeben',beschreibung:'Zahnriemenwechsel',
   zeiterfassung:[{mechanikerId:1,mechanikerName:'Testperson',start:datum+'T08:00:00Z',stop:new Date(Date.parse(datum+'T08:00:00Z')+m*60000).toISOString()}]});
 }
 const run=()=>core.build({db,garage:'test',admin:true,today:'2026-12-20',now:Date.parse('2026-12-20'),billsReady:true,planning:true}).planning;
 return {db,car,run,estimate:(person=null)=>core.estimate(run(),car,'Zahnriemenwechsel',person)};
}
test('Gepufferter Vorschlag, Durchschnitt getrennt; keine Änderung im DB-Bestand',()=>{
 const f=fixture(),backup=structuredClone(f.db),r=f.estimate(1);
 assert.equal(r.mean,58);assert.equal(r.minutes,65);assert.equal(r.n,5);assert.equal(r.personal,true);
 assert.deepEqual(f.db,backup);assert.equal(f.estimate(2).personal,undefined);
 assert.equal(core.estimate(f.run(),{...f.car,motor:'2.0'},'Zahnriemenwechsel'),null);
 assert.equal(core.estimate(f.run(),f.car,'Zahnriemenwechsel und Service'),null);
 assert.equal(core.report(f.run(),'plan')[0].hits,5);
});
test('Nicht genügend, offene, manuelle, anormale oder fremde Zeiten werden nicht gelernt',()=>{
 for(const change of [
  a=>a.status='in_arbeit',a=>a.zeiterfassung[0].manuell=true,a=>a.zeiterfassung[0].stop=null,
  a=>a.zeiterfassung[0].stopGrund='Automatisch beendet',a=>a.zeiterfassung[0].mechanikerId=null,
  a=>a.werkstattFragen=[{status:'zugesagt'}],a=>a.garageId='andere',a=>a.notiz='Zusatzarbeit',
  a=>a.zeiterfassung[0].stop=a.datum+'T20:00:00Z',
  a=>a.zeiterfassung.push({mechanikerId:2,mechanikerName:'Andere',start:a.datum+'T10:00:00Z',stop:a.datum+'T10:20:00Z'})
 ]){
  const f=fixture();change(f.db.auftraege[0]);assert.equal(f.estimate(),null,String(change));
 }
 assert.equal(fixture([50,60,70,80]).estimate(),null);
 assert.equal(fixture([30,40,60,130,150]).estimate(),null);
 assert.equal(fixture([50,55,60,60,65,300]).estimate().minutes,65);
});
test('Verrechnete Stunden nur mit expliziter Einheit, keine Pauschalen oder Zusatzpositionen',()=>{
 const f=fixture();
 for(const a of f.db.auftraege){
  a.status='fakturiert';
  f.db.rechnungen.push({id:a.id,auftragId:a.id,kundeId:1,datum:a.datum,status:'bezahlt',positionen:[
   {typ:'arbeit',beschreibung:a.beschreibung,menge:.5,preis:100,einheit:'h'}]});
 }
 assert.equal(core.report(f.run(),'bill')[0].hits,5);
 for(const b of f.db.rechnungen)delete b.positionen[0].einheit;
 assert.equal(core.report(f.run(),'bill').length,0);
 f.db.rechnungen[0].positionen.push({typ:'arbeit',beschreibung:'Zusatz',menge:1,einheit:'h'});
 assert.equal(f.estimate(),null);
});

function brakes(values=[75,80,80,85,90]){
 const f=fixture(values);
 Object.assign(f.car,{marke:'Škoda',modell:'Octavia'});
 for(const a of f.db.auftraege){
  Object.assign(a,{status:'fakturiert',beschreibung:'Bremsen vorne ersetzen',geplantH:1});
  f.db.rechnungen.push({id:a.id,auftragId:a.id,kundeId:1,datum:a.datum,status:'bezahlt',positionen:[
   {typ:'arbeit',beschreibung:a.beschreibung,menge:1,einheit:'h'}]});
 }
 f.estimate=()=>core.estimate(f.run(),f.car,'Bremsen vorne ersetzen');
 return f;
}
test('Bremsen: bisher 60, typisch 80, mit Reserve 90, Prüfhinweis nur für die echten 20 Minuten',()=>{
 const f=brakes(),backup=structuredClone(f.db),s=f.estimate(),b=core.comparison(s.rows,'bill');
 assert.equal(s.planned,60);assert.equal(s.typical,80);assert.equal(s.p80,85);assert.equal(s.minutes,90);
 assert.equal(b.typical,60);assert.equal(b.delta,20);assert.equal(b.regular,true);
 const report=core.report(s.rows,'bill')[0];
 assert.equal(report.mean,22);assert.equal(report.hits,5);assert.equal(report.rows.length,5);
 assert.equal(report.rows[0].id,5);assert.equal(report.rows[0].datum,f.db.auftraege[4].datum);
 assert.deepEqual(f.db,backup);
});
test('Stopp für eine andere Arbeit zählt nicht. Vermischte Zeiten werden nie geschätzt oder aufgeteilt',()=>{
 const f=brakes([90,60,60,60,60]),a=f.db.auftraege[0],stamp=a.zeiterfassung[0];
 // Ein einziger unkommentierter Zeitblock kann nicht nachträglich getrennt werden.
 assert.equal(f.run()[0].actual,90);
 const second={...stamp,start:a.datum+'T09:00:00Z'};
 stamp.stop=a.datum+'T08:30:00Z';
 a.zeiterfassung.push(second);
 f.db.auftraege.push({...a,id:6,status:'freigegeben',beschreibung:'Licht einstellen',
  zeiterfassung:[{...stamp,start:stamp.stop,stop:second.start}]});
 assert.equal(f.run().find(r=>r.id===1).actual,60);assert.equal(f.estimate().n,5);
 for(const change of [
  a=>a.positionen=[{typ:'arbeit',beschreibung:a.beschreibung},{typ:'arbeit',beschreibung:'Licht einstellen'}],
  a=>a.einsatzplan=[{arbeit:a.beschreibung},{arbeit:'Licht einstellen'}],
  a=>a.mechNotizen='30 Minuten für andere Arbeiten',a=>a.notizen='zusätzliche Arbeiten am Licht',
  a=>a.zeiterfassung[0].stopGrund='Zusatzarbeit',a=>a.werkstattFragen=[{status:'zugesagt'}]
 ]){
  const g=brakes();change(g.db.auftraege[0]);assert.equal(g.estimate(),null,String(change));
 }
});
test('Vergleich ausschliesslich aus passenden Paaren, ab fünf Zeitangaben, auch bei gemischten Einheiten',()=>{
 const f=brakes([75,80,80,85,90,120]),pos=f.db.rechnungen.map(b=>b.positionen[0]);
 Object.assign(pos[1],{einheit:' Min. ',menge:60});
 Object.assign(pos[5],{einheit:'Pauschale',preis:100});
 const s=f.estimate(),b=core.comparison(s.rows,'bill');
 assert.equal(s.n,6);assert.equal(b.rows.length,5);assert.equal(b.delta,20);
 assert.equal(b.rows.find(r=>r.id===2).bill,60);
 Object.assign(pos[0],{einheit:'',preis:100});
 assert.equal(core.comparison(f.estimate().rows,'bill'),null);
 assert.equal(core.report(f.run(),'bill').length,0);
 for(const a of f.db.auftraege){
  a.beschreibung+=' pauschal';
  Object.assign(pos[a.id-1],{beschreibung:a.beschreibung,einheit:'h'});
  delete a.geplantH;
 }
 assert.equal(f.run().length,6);assert.ok(f.run().every(r=>r.bill===null));
 assert.equal(core.estimate(f.run(),f.car,f.db.auftraege[0].beschreibung).planned,null);
});

test('Die Grenze für einen regelmässigen Mehraufwand bleibt bei 15 Minuten in 60 Prozent der Fälle',()=>{
 const f=brakes([75,75,74,74,75]);
 assert.equal(core.report(f.run(),'bill')[0].hits,3);
 const g=brakes([75,75,74,74,74]);
 assert.equal(core.report(g.run(),'bill').length,0);
 assert.equal(core.comparison(g.estimate().rows,'bill').regular,false);
});
