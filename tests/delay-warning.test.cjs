const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const core=vm.runInNewContext(html.split('// L6-DELAY-START')[1].split('// L6-DELAY-END')[0]+'\nl6Delay');
const today='2026-12-21', now=Date.parse(today+'T12:00:00+01:00');
const base={today,minute:720,now,garage:'test'};
const staff=(name='A')=>({name,cap:{[today]:{minutes:480},'2026-12-22':{minutes:480}}});
const job=(id,extra={},outer={})=>({a:{id,datum:today,abholDatum:today,abholung:'16:00',ankunft:'08:00',
 status:'geplant',mechanikerName:'A',kundeId:1,fahrzeugId:1,eingetroffenAm:today+'T08:00:00+01:00',...extra},planned:60,...outer});
const run=(jobs,people=[staff()],ctx={})=>core.build({...base,jobs,people,...ctx});
test('Pünktliche Prognose und Mittagspause; gelernte Dauer berücksichtigt, Auftrag bleibt unverändert',()=>{
 const j=job(1,{}, {learned:90});const backup=structuredClone(j);
 const r=run([j]).get(1);assert.equal(r.level,'green');assert.equal(r.eta,'14:40');assert.deepEqual(j,backup);
});
test('Vorheriger Auftrag verdrängt Abholung, alternative Person nur als Vorschlag',()=>{
 const j1=job(1,{abholung:'16:30',status:'in_arbeit',zeiterfassung:[{mechanikerId:1,start:today+'T11:30:00+01:00'}]},{planned:210});
 const j2=job(2,{ankunft:'09:00',abholung:'16:00'},{planned:60});
 const r=run([j2,j1],[staff(),staff('B')]).get(2);
 assert.equal(r.level,'red');assert.equal(r.eta,'22.12. 07:50'); // remaining 20 min next day
 assert.equal(r.alternate,'B');assert.equal(r.lateMinutes,null);
});
test('Orange bei fehlender Ankunft, Pause, Material, unklarer Zeit oder unklarer Zuteilung; keine fiktive ETA',()=>{
 for(const j of [
   job(1,{eingetroffenAm:null}),job(1,{zeitPause:{start:today+'T10:00:00+01:00'}}),
   job(1,{}, {blockers:['Material noch nicht eingetroffen']}),job(1,{}, {planned:0}),
   job(1,{mechanikerName:'Unbekannt'}),job(1,{zeiterfassung:[{start:'kaputt',stop:'kaputt'}]})
 ]){
  const r=run([j]).get(1);assert.equal(r.level,'amber',JSON.stringify(j));assert.equal(r.eta,'');
 }
});
test('Rote Warnung bei überfälliger Abholung und bestätigter Lieferverzögerung',()=>{
 assert.equal(run([job(1,{abholung:'11:00'})]).get(1).level,'red');
 const r=run([job(1,{}, {deliveryLate:true,blockers:['Materiallieferung nach Abholtermin']})]).get(1);
 assert.equal(r.level,'red');assert.equal(r.eta,'');
});
test('Abnahme offen, fertig freigegeben, abgeholt, fremd und ohne verbindliche Abholzeit',()=>{
 assert.equal(run([job(1,{status:'fertig'})]).get(1).level,'amber');
 assert.equal(run([job(1,{status:'freigegeben'},{ready:true})]).get(1).level,'green');
 for(const j of [job(1,{abgeholtAm:today}),job(1,{garageId:'fremd'}),job(1,{abholung:''}),job(1,{status:'storniert'}),job(1,{}, {owner:false})])
   assert.equal(run([j]).get(1),undefined);
});
test('Bei Teilabsenz, Zeitkonflikt, doppeltem Auftrag keine erfundene Prognose',()=>{
 const p=staff();p.cap[today].partial=true;
 assert.equal(run([job(1)],[p]).get(1).eta,'');
 assert.equal(run([job(1),job(1)]).size,0);
 const r=run([job(1,{zeiterfassung:[{mechanikerId:1,start:today+'T09:00:00+01:00',stop:today+'T11:00:00+01:00'}]})]).get(1);
 assert.equal(r.level,'amber');assert.equal(r.eta,'');
});

test('Gemeldete Restzeit verlegt auch Folgeaufträge. Abgelaufene und fremde Meldungen geben keine Sicherheit',()=>{
 const j=job(1,{status:'in_arbeit',zeiterfassung:[{start:today+'T10:00:00+01:00',mechanikerId:1}]});
 const after=job(2,{ankunft:'13:00',abholung:'14:30'});
 const risks=()=>run([after,j]);
 assert.equal(risks().get(1).eta,'');
 assert.equal(risks().get(2).eta,'');
 const report=j.a.restzeitPlan={session:core.sessionKey(j.a),am:today+'T11:45:00+01:00',minuten:30};
 const copy=structuredClone(j);
 assert.equal(risks().get(1).eta,'13:25');
 assert.equal(risks().get(2).eta,'14:35');
 assert.equal(risks().get(2).level,'red');
 assert.deepEqual(j,copy);
 for(const change of [{session:'fremd'},{minuten:null},{am:today+'T11:30:00+01:00'},{am:today+'T12:05:00+01:00'}]){
   j.a.restzeitPlan={...report,...change};
   assert.equal(risks().get(1).eta,'');
 }
 j.a.restzeitPlan=report;
 j.a.zeiterfassung[0].stop=today+'T11:57:00+01:00';
 assert.equal(core.sessionKey(j.a),'');
 assert.equal(risks().get(1).eta,'');
});
test('Wartezeit ab tatsächlicher Ankunft und nur bis zum ersten Arbeitsbeginn',()=>{
 const a=job(1,{wartekunde:true,abholung:'',eingetroffenAm:new Date(now-600000).toISOString()}).a;
 assert.equal(core.waitMinutes(a,now-1),9);
 assert.equal(core.waitMinutes(a,now),10);
 for(const change of [{wartekunde:false},{eingetroffenAm:null},{eingetroffenAm:'ungültig'},
   {eingetroffenAm:new Date(now+1000).toISOString()},{status:'fertig'},{geloescht:true},
   {status:'in_arbeit'},{zeitPause:{start:'x'}},{zeiterfassung:[{start:'x',stop:'y'}]}]){
   assert.equal(core.waitMinutes({...a,...change},now),null);
 }
});
