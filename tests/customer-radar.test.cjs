const {test}=require('node:test'),assert=require('node:assert/strict');
const {build,outcome,intent}=require('../lib/customer-radar.js');
const customer={id:1,vorname:'Test',nachname:'Person'};
const v={id:1,kundeId:1,marke:'VW',modell:'Golf',vin:'TEST1'};
function fixture(dates=['2025-01-01','2025-07-01','2026-01-01','2026-07-01']){
 return {kunden:[customer],fahrzeuge:[v],auftraege:dates.map((datum,i)=>({id:i+1,kundeId:1,fahrzeugId:1,datum,status:'fakturiert',beschreibung:'Service'})),rechnungen:[]};
}
const ctx={admin:true,garage:'garage-test',today:'2026-12-15',profiles:{},contacts:{proposals:[],dues:[]}};
const run=(db=fixture(),extra={})=>build({...ctx,db,...extra});
test('Früherkennung vor sechs Monaten, Risiko erst nach erwarteter Rückkehr',()=>{
 const first=run();assert.equal(first.early,1);assert.equal(first.rows[0].interval,181);assert.ok(first.rows[0].late<0);
 assert.equal(run(fixture(),{today:'2026-10-01'}).rows.length,0);
 assert.equal(run(fixture(),{today:'2027-01-10'}).overdue,1);
 assert.equal(run(fixture(),{today:'2027-03-15'}).high,1);
});
test('Jährliche und zweijährige Rhythmen sind keine pauschalen Jahresverluste',()=>{
 assert.equal(run(fixture(['2024-08-01','2025-08-01','2026-08-01'])).rows.length,0);
 assert.equal(run(fixture(['2021-08-01','2023-08-01','2025-08-01'])).rows.length,0);
 assert.equal(run(fixture(['2026-01-01'])).insufficient,1);
 assert.equal(run(fixture(['2025-01-01','2025-02-15','2026-06-01'])).rows.length,0);
});
test('Doppelaufträge an einem Besuch zählen nicht als zusätzliche Besuche',()=>{
 let db=fixture();db.auftraege.push({...db.auftraege[3],id:77});
 assert.equal(run(db).rows[0].visits,4);
 assert.equal(run({...db,auftraege:[...db.auftraege,{...db.auftraege[0]}]}).rows.length,0);
});
test('Mehrere Fahrzeuge, aktuelle Buchung und Halterwechsel sperren Fehlalarme',()=>{
 const db=fixture(),next={...v,id:2,vin:'TEST2'};
 assert.equal(run({...db,fahrzeuge:[v,next],auftraege:[...db.auftraege,{id:8,kundeId:1,fahrzeugId:2,datum:'2026-12-05',status:'erledigt'}]}).rows.length,0);
 assert.equal(run({...db,auftraege:[...db.auftraege,{id:8,kundeId:1,fahrzeugId:1,datum:'2026-12-22',status:'geplant'}]}).rows.length,0);
 assert.equal(run({...db,fahrzeuge:[{...v,kundeId:2}],kunden:[customer,{id:2}]}).rows.length,0);
 assert.equal(run({...db,fahrzeuge:[v,{...next,vin:v.vin}]}).rows.length,0);
 assert.equal(run({...db,garage_id:'foreign'}).rows.length,0);
 assert.equal(run(db,{admin:false}).rows.length,0);
});
test('Saisonaler Reifenwechsel mit zwei belegten Vorjahren und eingelagertem Satz',()=>{
 const db=fixture(['2024-10-15','2025-10-10']);
 db.auftraege.forEach(a=>a.beschreibung='Radwechsel');
 const extra={today:'2026-09-25',tires:[{id:5,kundeId:1,fahrzeugId:1,status:'eingelagert'}]};
 const r=run(db,extra);assert.equal(r.rows[0].source,'tyres');assert.equal(r.early,1);
 assert.equal(run(db,{...extra,tires:[]}).rows.length,0);
});
test('Bestätigte Fälligkeit kann trotz kurzer Besuchshistorie frühzeitig auffallen',()=>{
 const db=fixture(['2026-03-01']);
 const r=run(db,{contacts:{proposals:[],dues:[{customer:1,vehicle:1,topic:'service',state:'date',due:'2027-01-05'}]}});
 assert.equal(r.rows[0].source,'service');assert.equal(r.early,1);
 assert.equal(run(db,{contacts:{proposals:[],dues:[{customer:1,vehicle:1,topic:'service',state:'unknown',due:'2027-01-05'}]}}).rows.length,0);
});
test('Gemeinsame Rückmeldung, Kontaktpause und bereits bestehende Ansprache werden beachtet',()=>{
 const row=run().rows[0],v=outcome(null,row,'later',ctx.today,'admin',30);
 assert.equal(v.until,'2027-01-14');assert.equal(run(fixture(),{profiles:{'a:1':{data:{customerRadar:v}}}}).rows.length,0);
 assert.equal(run(fixture(),{profiles:{'a:1':{data:{recallAfter:'2027-03-01'}}}}).rows.length,0);
 assert.equal(run(fixture(),{profiles:{'a:1':{data:{customerRadar:outcome(null,row,'stop',ctx.today,'admin')}}}}).rows.length,0);
 assert.equal(run(fixture(),{contacts:{dues:[],proposals:[{customer:1,current:true,purpose:'marketing',status:'claimed'}]}}).rows.length,0);
 assert.equal(run(fixture(),{contacts:{dues:[],proposals:[{customer:1,purpose:'marketing',status:'confirmed',confirmedAt:'2026-12-01T09:00:00Z'}]}}).rows.length,0);
});
test('Wiederbesuch nach bestätigtem Kontakt; nur belegte Rechnungen, kein prognostizierter Umsatz',()=>{
 const db=fixture();db.auftraege.push({id:9,kundeId:1,fahrzeugId:1,datum:'2026-12-09',status:'fakturiert'});
 db.rechnungen=[{id:1,auftragId:9,kundeId:1,fahrzeugId:1,datum:'2026-12-09',status:'bezahlt',total:600},{id:2,auftragId:9,kundeId:1,fahrzeugId:1,datum:'2026-12-09',status:'storniert',total:900}];
 const extra={billsReady:true,contacts:{dues:[],proposals:[{customer:1,topic:'customer_radar',status:'confirmed',confirmedAt:'2026-12-01T10:00:00Z'}]}};
 const r=run(db,extra);assert.equal(r.recovered.length,1);assert.equal(r.revenue,600);assert.equal(r.rows.length,0);
 assert.equal(run(db,{...extra,billsReady:false}).revenue,null);
});
test('Sprachbefehle bleiben auf Kundenradar beschränkt',()=>{
 for(const t of ['Welche Stammkunden kommen nicht mehr zu uns?','Kundenradar','Wie viel Umsatz haben wir durch Kundenrückgewinnung erzielt?','Welche Kunden mit eingelagerten Reifen sind seit letztem Herbst nicht mehr gekommen?'])assert.ok(intent(t),t);
 assert.equal(intent('Welche Rechnungen sind noch offen?'),false);
});

test('Kurzer regelmässiger Dreiwochenrhythmus wird vor der Fälligkeit erkannt; fehlende Historie bleibt neutral',()=>{
 const db=fixture(['2026-09-01','2026-09-22','2026-10-13']);
 const r=run(db,{today:'2026-10-25'});assert.equal(r.early,1);assert.equal(r.rows[0].interval,21);assert.equal(r.rows[0].expected,'2026-11-03');
 assert.equal(run(fixture([])).rows.length,0);assert.equal(run(fixture([])).insufficient,1);
});
test('Kontaktsperren aus Profil und zentraler Freigabe werden kanalübergreifend zusammengeführt',()=>{
 const profiles={'a:1':{data:{wa:{state:'stop'}}}};
 const consent={customer:1,channel:'mail',state:'stop'};
 assert.equal(run(fixture(),{profiles,contacts:{proposals:[],dues:[],consents:[consent]}}).rows.length,0);
 const r=run(fixture(),{contacts:{proposals:[],dues:[],consents:[consent]}});assert.equal(r.rows[0].mail,false);assert.equal(r.rows[0].wa,true);
});

test('Eine alte Serie über eine jahrelange Lücke hinweg ist kein aktueller Rhythmus',()=>{
 const dates=['2019-01-01','2019-01-22','2019-02-12','2026-11-20'];
 assert.equal(run(fixture(dates)).rows.length,0);
 assert.equal(run(fixture([...dates,'2026-12-11','2027-01-01']),{today:'2027-01-10'}).early,1);
});
test('Eine fällige Einladung berücksichtigt die gemeinsame Prüfung und vorgezogene Services',()=>{
 const due={id:'d1',customer:1,vehicle:1,topic:'service',state:'date',due:'2026-12-23'};
 const extra=proposals=>({today:'2026-12-21',contacts:{proposals,dues:[due]}});
 assert.equal(run(fixture(['2026-12-20']),extra([])).rows.length,0);
 const review={customer:1,vehicle:1,dueId:'d1',due:due.due,topic:'service',purpose:'appointment_invite',status:'review',current:true};
 const db=fixture(['2026-03-01']);
 assert.equal(run(db,extra([review])).rows.length,0);
 assert.equal(run(db,extra([{...review,status:'proposal'}])).early,1);
 db.auftraege.push({...db.auftraege[0],id:2,datum:'2026-12-20',beschreibung:'Reifenwechsel'});
 assert.equal(run(db,extra([])).early,1);
});
test('Offene Gasttermine und unklare Fahrzeugzuordnungen schützen vor Doppelansprache',()=>{
 for(const pending of [{kundeId:1,schnellinfo:'Termin mit Notiz'},{schnellinfo:'Test BL 123456 Service'},{fahrzeugId:1,kundeId:9}]){
  const db=fixture();db.fahrzeuge[0]={...v,kennzeichen:'BL-123456'};
  db.auftraege.push({id:9,status:'geplant',datum:'2026-12-23',...pending});
  assert.equal(run(db).rows.length,0);
  db.auftraege.at(-1).status='storniert';assert.equal(run(db).rows.length,1);
 }
 assert.equal(run({...fixture(),fahrzeuge:[{...v,besitzHistory:[{kundeId:2}]}]}).rows.length,0);
});
test('Sperren am gleichen Ziel und jüngste Kontakte gelten auch bei geändertem Vorgang',()=>{
 const db=fixture();db.kunden=[{...customer,mobile:'079 000 00 01',email:'test@example.test'}];
 const profiles={'a:2':{data:{wa:{state:'stop',dest:'41790000001'}}}};
 const consents=[{customer:2,channel:'mail',state:'stop',dest:'TEST@EXAMPLE.TEST'}];
 assert.equal(run(db,{profiles,contacts:{proposals:[],dues:[],consents}}).rows.length,0);
 const sent={customer:1,current:false,status:'confirmed',confirmedAt:'2026-12-13T10:00:00Z'};
 assert.equal(run(db,{contacts:{proposals:[sent],dues:[]}}).rows.length,0);
});
