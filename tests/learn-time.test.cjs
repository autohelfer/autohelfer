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
