const {test}=require('node:test');
const assert=require('node:assert/strict');
const {collect,requested}=require('../lib/empfang-hinweise.js');
function fixture(topic='service'){
  const source={kunden:[{id:1,vorname:'Testperson'}],fahrzeuge:[{id:2,kundeId:1,kennzeichen:'BE 000000'}],auftraege:[]};
  const entry={id:'fall',dueId:'termin',purpose:'appointment_invite',topic,customer:1,vehicle:2,
    current:true,status:'proposal',due:'2027-10-31'};
  const state={day:'2027-11-01',proposals:[entry],dues:[{...entry,id:entry.dueId,state:'date'}]};
  return {entry,source,state};
}
test('Bestätigter Service erst am Folgetag, MFK am Tag, kein geschätzter Rhythmus',()=>{
  for(const topic of ['service','mfk']){
    const {entry,source,state}=fixture(topic);
    state.proposals.push({...entry,id:'zweiter'});
    assert.equal(collect(state,source).length,1);
    state.day='2027-10-31';
    assert.equal(collect(state,source).length,topic==='service'?0:1);
    state.day='2027-10-30';assert.deepEqual(collect(state,source),[]);
    state.day='2027-11-01';
    state.dues[0].state='unknown';assert.deepEqual(collect(state,source),[]);
    state.dues=[];assert.deepEqual(collect(state,source),[]);
  }
});
test('Zurückgestellte, gesperrte, unterdrückte und erledigte Fälle sowie frühere Halter ausblenden',()=>{
  const {state,source,entry}=fixture();
  for(const status of ['claimed','confirmed','rejected','deferred','suppressed','invalidated','review']){
    entry.status=status;entry.reason='Kontakt gesperrt (STOP)';
    assert.deepEqual(collect(state,source),[]);
  }
  entry.reason='Kontaktberechtigung für Zweck und Adresse prüfen';
  assert.equal(collect(state,source)[0].next,'Berechtigung prüfen');
  entry.status='draft';entry.current=false;assert.deepEqual(collect(state,source),[]);
  entry.current=true;source.fahrzeuge[0].kundeId=2;
  assert.deepEqual(collect(state,source),[]);
  source.fahrzeuge[0].kundeId=1;source.fahrzeuge.push({...source.fahrzeuge[0]});
  assert.deepEqual(collect(state,source),[]);
});
test('Bestätigter Termin morgen auch am Jahreswechsel, nie bei Ankunft, Absage, Verschiebung oder deaktivierten Hinweisen',()=>{
  const {state,source,entry}=fixture('appointment');
  Object.assign(entry,{purpose:'appointment_reminder',job:3,due:'2028-01-01 10:30'});
  const a={id:3,kundeId:1,fahrzeugId:2,kundenBuchungAm:'2027-12-02',datum:'2028-01-01',ankunft:'10:30',status:'geplant'};
  source.auftraege=[a];state.day='2027-12-31';
  assert.equal(collect(state,source).length,0);
  state.settings={appointmentReminders:true};
  assert.equal(collect(state,source).length,1);
  for(const changes of [{eingetroffenAm:'heute'},{datum:'2028-01-02'},{ankunft:'10:45'},{status:'storniert'},{kundenBuchungAm:null}]){
    source.auftraege=[{...a,...changes}];assert.equal(collect(state,source).length,0);
  }
});
test('Anfrage ersetzt nur den passenden Hinweis und verschwindet nach Klärung',()=>{
  const {state,source,entry}=fixture();
  const pending=[{vehicle:2,customer:1,topic:'service'}];
  assert.equal(collect(state,source,[],pending)[0].next,'Anfrage prüfen');
  for(const change of [{topic:'mfk'},{customer:3},{vehicle:3},{purpose:'appointment_reminder'}]){
    assert.equal(requested({...entry,...change},pending),false);
  }
  assert.equal(collect(state,source)[0].next,'Vorgang prüfen');
});
test('Ein Winterradsatz, zwei frühere Herbstsaisons des heutigen Halters, Buchung und Absage',()=>{
  const {source}=fixture(),state={day:'2027-10-31'},stock=[{id:7,kundeId:1,fahrzeugId:2,status:'eingelagert',saison:'winter'}];
  const job=(datum,beschreibung,status='erledigt')=>({kundeId:1,fahrzeugId:2,datum,beschreibung,status});
  const rows=()=>collect(state,source,stock);
  source.auftraege=[job('2025-10-12','Radwechsel'),job('2026-10-30','Kein Radwechsel durchgeführt'),job('2027-10-31','Lampe')];
  assert.equal(rows().length,0);state.day='2027-11-01';assert.equal(rows().length,0);
  source.auftraege[1].beschreibung='Winterräder montiert';
  assert.equal(rows()[0].setId,7);
  state.day='2027-10-31';assert.equal(rows().length,0);state.day='2027-11-01';
  const next=job('2027-11-03','Radwechsel','geplant');
  source.auftraege.push(next);assert.equal(rows().length,0);
  next.status='storniert';assert.equal(rows().length,1);
  next.status='fakturiert';next.datum='2027-10-31';assert.equal(rows().length,0);
  next.status='storniert';
  source.fahrzeuge[0].besitzHistory=[{kundeId:1,bis:'2026-02-02'},{kundeId:2,bis:'2026-06-01'},{kundeId:1,von:'2026-06-01'}];
  assert.equal(rows().length,0);
  delete source.fahrzeuge[0].besitzHistory;
  assert.equal(rows().length,1);
  state.dues=[{topic:'wheels',vehicle:2,state:'none'}];assert.equal(rows().length,0);
  state.dues=[];stock.push({...stock[0],id:8});assert.equal(rows().length,0);
});
