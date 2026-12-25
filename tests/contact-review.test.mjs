import {test,before,beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

let w,today;
const second='55555555-5555-4555-8555-555555555555';
const day=n=>new Date(Date.parse(today+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const call=(p_action,p_data={},options={},user=users.admin)=>w.rpc('ah_contact_manage',{
  p_action,p_data,...(!['state','read','daily'].includes(p_action)?{p_request:randomUUID()}:{}),...options},user);
const due=(vehicle=1,topic='service',extra={},opts={p_rev:0})=>call('due',{
  customer:1,vehicle,topic,state:'date',due:day(0),source:'manual',attested:true,...extra},opts);
const consent=(purpose='appointment_invite',extra={},opts={p_rev:0})=>call('consent',{
  customer:1,purpose,channel:'mail',state:'ok',dest:'mara@example.test',source:'Im lokalen Test ausdrücklich bestätigt',
  attested:true,...extra},opts);
async function change(kind,id,fields) {
  const snap=await w.rpc('ah_workshop_snapshot');
  const before=snap.data[kind].find(a=>a.id===id),after={...before,...fields};
  return w.rpc('ah_workshop_patch',{p_operations:[{kind,id,before,after}],p_request_id:randomUUID()});
}
const job=(id,fields)=>change('auftraege',id,fields);
const vehicle=(id,fields)=>change('fahrzeuge',id,fields);
async function confirmedJob(id,fields) {
  const snap=await w.rpc('ah_workshop_snapshot');
  const stamp=(await w.db.query("select jsonb_build_object('at',clock_timestamp()-interval '1 second') as data")).rows[0].data.at;
  const after={...snap.data.auftraege.find(a=>a.id===id),...fields,kundenBuchungAm:null,
    terminBestaetigtAm:new Date(stamp).toISOString()};
  after.terminBestaetigtPlan=(await w.db.query('select ah_approvals.plan($1::jsonb) as basis',[JSON.stringify(after)])).rows[0].basis;
  return job(id,after);
}
const payload=row=>Object.fromEntries(Object.entries(row).filter(([key])=>[
  'purpose','customer','vehicle','topic','job','setId','dueId','due','channel','text','subject','language'
].includes(key)));
async function invite() {
  await consent();await due();
  const row=(await call('daily')).proposals.find(p=>p.vehicle===1&&p.purpose==='appointment_invite');
  return (await call('draft',payload(row),{p_id:row.id,p_rev:row.rev})).proposal;
}
async function approve(row,user=users.admin) {
  const result=await call('approve',{reviewed:true},{p_id:row.id,p_rev:row.rev},user);
  assert.equal(result.ok,true,JSON.stringify(result));return result.proposal;
}
const claim=(row,extra={},user=users.admin)=>call('claim',{}, {p_id:row.id,p_rev:row.rev,...extra},user);
const manual=(purpose='marketing',extra={})=>call('draft',{
  purpose,customer:1,vehicle:1,topic:'example',channel:'mail',
  text:'Grüezi Mara Muster, dies ist ein lokaler Beispielentwurf.',subject:'Lokale Vorschau',language:'de',...extra
},{p_rev:0});

before(async()=>{
  w=await workshopDatabase();
  today=(await w.db.query("select (now() at time zone 'Europe/Zurich')::date::text as day")).rows[0].day;
  await w.db.query("insert into public.profile(id,garage_id,rolle,vorname,nachname) values($1,$2,'admin','Zweite','Leitung')",[second,garages.own]);
  await w.rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()});
  await w.rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()},users.other);
});
beforeEach(async()=>{
  await w.db.exec('truncate ah_contacts.campaign_targets,ah_contacts.requests,ah_contacts.events,ah_contacts.proposals,ah_contacts.dues,ah_contacts.consents,ah_contacts.settings,ah_contacts.days;delete from public.ah_sales;delete from ah_core.resources;');
  const seed=seedWorkshop();
  Object.assign(seed.kunden[0],{vorname:'Mara',nachname:'Muster',email:'mara@example.test',mobile:'079 000 00 00'});
  for(const a of seed.auftraege)Object.assign(a,{datum:today,status:'storniert'});
  await w.db.query('update public.ah_workshops set document=$1::jsonb,revision=revision+1 where garage_id=$2',[JSON.stringify(seed),garages.own]);
});
after(async()=>w.close());

test('Kontaktbestand beginnt ohne still übernommene Fälligkeiten oder Berechtigungen',async()=>{
  const state=await call('state');
  assert.deepEqual(state.dues,[]);assert.deepEqual(state.consents,[]);assert.deepEqual(state.proposals,[]);
  assert.equal(state.settings.appointmentReminders,false);assert.equal(state.settings.scheduler,'on_open');
  const before=await w.db.query('select count(*)::int as n from ah_contacts.days');
  await call('read');
  assert.deepEqual(await w.db.query('select count(*)::int as n from ah_contacts.days'),before);
  await assert.rejects(due(1,'service',{attested:false}),/AH_CONTACT_ATTESTATION/);
  await assert.rejects(consent('appointment_invite',{dest:'andere@example.test'}),/AH_CONTACT_CONSENT/);
  const a=await due(1,'service',{state:'unknown',due:null});
  assert.equal(a.due.state,'unknown');assert.equal(a.due.due_date,null);
  assert.equal((await call('daily')).proposals.length,0);
});
test('Fälligkeit auf zwei Geräten: CAS, identische Anfrage und unbekannt gegenüber bewusst leer',async()=>{
  const request=randomUUID(),args={p_rev:0,p_request:request};
  const a=await due(1,'service',{},args);
  assert.equal((await due(1,'service',{},args)).replayed,true);
  await assert.rejects(due(1,'service',{due:day(1)},args),/AH_CONTACT_REQUEST_REUSED/);
  await assert.rejects(due(),/AH_CONTACT_CONFLICT/);
  const b=await due(1,'service',{state:'none',due:null},{p_id:a.due.id,p_rev:a.due.rev});
  assert.equal(b.due.state,'none');assert.equal(b.due.due_date,null);
  await assert.rejects(due(1,'service',{}, {p_id:a.due.id,p_rev:a.due.rev}),/AH_CONTACT_CONFLICT/);
});
test('Tageslauf ist je Zürcher Tag wiederholbar und gleicht Änderungen ab',async()=>{
  await consent();await due();
  const a=await call('daily'),b=await call('daily');
  assert.equal(a.day,today);assert.equal(a.proposals.length,1);
  assert.equal(a.proposals[0].id,b.proposals[0].id);assert.equal(a.proposals[0].rev,b.proposals[0].rev);
  assert.equal((await w.db.query('select count(*)::int as n from ah_contacts.days')).rows[0].n,1);
  await job(1,{status:'geplant',datum:day(7),beschreibung:'Service'});
  const c=await call('daily');
  assert.equal(c.proposals[0].status,'suppressed');
  assert.deepEqual(c.stats,{due:1,suppressed:1,review:0});
});
test('Passende Termine in sieben Tagen und weit in der Zukunft unterdrücken denselben Anlass',async()=>{
  await consent();await due();
  for(const offset of [7,90,240]){
    await job(1,{status:'geplant',datum:day(offset),beschreibung:'Service'});
    assert.equal((await call('daily')).proposals[0].status,'suppressed',String(offset));
  }
});
test('Anderer Wagen oder andere Arbeit sperren keinen Service; Kombiarbeiten werden erkannt',async()=>{
  await consent();await due(1);await due(2);
  await job(2,{status:'geplant',datum:day(7),beschreibung:'Service'});
  let state=await call('daily');
  assert.equal(state.proposals.find(p=>p.vehicle===1).status,'proposal');
  assert.equal(state.proposals.find(p=>p.vehicle===2).status,'suppressed');
  for(const work of ['Bremsen vorne ersetzen','Klimaservice','Getriebeservice mit Ölwechsel','Service/Inspektion abgelehnt','Kein Service']){
    await job(1,{status:'geplant',datum:day(7),beschreibung:work});
    assert.equal((await call('daily')).proposals.find(p=>p.vehicle===1).status,'proposal',work);
  }
  for(const work of ['Service und Radwechsel','MFK inkl. Service','Reparatur mit Service','Service mit Getriebeölwechsel','Service ausgeführt / Reifenwechsel abgelehnt']){
    await job(1,{status:'geplant',datum:day(7),beschreibung:work});
    assert.equal((await call('daily')).proposals.find(p=>p.vehicle===1).status,'suppressed',work);
  }
});
test('Offerte und Storno sind keine Termine; laufende Arbeit unterdrückt auch ohne Zukunftsdatum',async()=>{
  await consent();await due();
  for(const status of ['offerte','storniert']){
    await job(1,{status,datum:day(7),beschreibung:'Service'});
    assert.equal((await call('daily')).proposals[0].status,'proposal');
  }
  await job(1,{status:'in_arbeit',datum:day(-10),beschreibung:'Service'});
  assert.equal((await call('daily')).proposals[0].status,'suppressed');
});
test('Erledigter Anlass verlangt eine aktualisierte Fälligkeit und erfindet kein Intervall',async()=>{
  await consent();const d=await due(1,'mfk',{due:day(-5)});
  await job(1,{status:'erledigt',beschreibung:'MFK',datum:day(-2)});
  let state=await call('daily');
  assert.equal(state.proposals[0].status,'review');
  assert.match(state.proposals[0].reason,/Fälligkeit aktualisieren/);
  assert.equal(state.dues[0].due,day(-5));
  await due(1,'mfk',{due:day(300)},{p_id:d.due.id,p_rev:d.due.rev});
  state=await call('daily');
  assert.ok(!state.proposals.some(p=>p.due===day(300)));
  assert.equal(state.stats.due,0,'Überholte Fassung gehört nicht zur aktuellen Tageszahl');
});
test('Buchung nach Adminfreigabe entwertet sie vor der Übergabe',async()=>{
  const row=await approve(await invite());
  await job(1,{status:'geplant',datum:day(7),beschreibung:'Service und Radwechsel'});
  const current=(await call('read')).proposals.find(p=>p.id===row.id);
  assert.equal(current.status,'invalidated');
  const result=await claim(current);
  assert.equal(result.ok,false);assert.equal(result.handoff,undefined);
  assert.equal((await w.db.query('select count(*)::int as n from ah_contacts.proposals where claim is not null')).rows[0].n,0);
});
test('Nur erster Claim liefert Übergabe: Doppeltipp, zweiter Admin und verlorene Antwort',async()=>{
  const row=await approve(await invite()),request=randomUUID();
  const a=await claim(row,{p_request:request});
  assert.deepEqual(a.handoff,{channel:'mail',dest:'mara@example.test',text:row.text,subject:row.subject});
  const replay=await claim(row,{p_request:request});
  assert.equal(replay.replayed,true);assert.equal(replay.handoff,undefined);
  assert.equal((await claim(row,{},second)).handoff,undefined);
  assert.equal((await w.db.query('select count(*)::int as n from ah_contacts.proposals where claim is not null')).rows[0].n,1);
  assert.equal((await w.rpc('ah_sales_read'))['a:1'],undefined,'Ein Claim ist noch kein Kontakt');
});
test('Versandbestätigung bleibt nach späterer Buchung möglich und protokolliert genau einen Kontakt',async()=>{
  const row=await approve(await invite()),handed=await claim(row);
  await job(1,{status:'geplant',datum:day(7),beschreibung:'Service'});
  const request=randomUUID(),opts={p_id:row.id,p_rev:handed.proposal.rev,p_request:request};
  const a=await call('confirm',{sent:true,claim:handed.proposal.claim},opts);
  assert.equal(a.ok,true);assert.equal(a.proposal.status,'confirmed');
  const profile=(await w.rpc('ah_sales_read'))['a:1'];
  assert.equal(profile.rev,a.profileRev);
  assert.equal(profile.data.log.length,1);assert.equal(profile.data.log[0].contactReviewId,row.id);
  await call('confirm',{sent:true,claim:handed.proposal.claim},opts);
  await call('confirm',{sent:true},{p_id:row.id,p_rev:handed.proposal.rev});
  assert.equal((await w.rpc('ah_sales_read'))['a:1'].data.log.length,1);
  assert.equal((await claim(row)).handoff,undefined);
});
test('STOP im bisherigen Sales-Schreibweg und eine geänderte Nummer sperren die Übergabe',async()=>{
  let row=await approve(await invite());
  await w.rpc('ah_sales_save',{p_key:'a:1',p_rev:0,p_data:{mail:{state:'stop',dest:'mara@example.test'}}});
  let current=(await call('read')).proposals.find(p=>p.id===row.id);
  assert.equal(current.status,'invalidated');
  assert.equal((await claim(current)).handoff,undefined);
  await w.db.exec('delete from public.ah_sales');
  await consent('job_message',{channel:'wa',dest:'41790000000'});
  await job(2,{status:'geplant',beschreibung:'Bremsen prüfen'});
  row=await approve((await manual('job_message',{job:2,vehicle:2,channel:'wa'})).proposal);
  await change('kunden',1,{mobile:'079 000 00 01'});
  current=(await call('read')).proposals.find(p=>p.id===row.id);
  assert.equal(current.status,'invalidated');
  assert.equal((await claim(current)).handoff,undefined);
});
test('Werbefreigabe ist keine betriebliche Einwilligung; Zwecke und Kontaktabstände bleiben getrennt',async()=>{
  await w.rpc('ah_sales_save',{p_key:'a:1',p_rev:0,p_data:{mail:{state:'ok',dest:'mara@example.test',source:'Testnachweis',at:new Date().toISOString()}}});
  assert.equal((await manual()).proposal.status,'draft');
  await due();
  assert.equal((await call('daily')).proposals[0].status,'review');
  await consent('job_message');
  await job(1,{status:'geplant',beschreibung:'Diagnose'});
  const j=await approve((await manual('job_message',{job:1})).proposal),handed=await claim(j);
  await call('confirm',{sent:true},{p_id:j.id,p_rev:handed.proposal.rev});
  // Der betriebliche Kontakt ist weder Werbeeinwilligung noch ein
  // Anlass, eine andere Fahrzeug-Serviceeinladung pauschal auszuschliessen.
  await consent();await due(2);
  assert.equal((await call('daily')).proposals.find(p=>p.vehicle===2).status,'proposal');
});
test('Terminhinweise bleiben ausgeschaltet und entstehen nur für konkret bestätigte Termine',async()=>{
  await consent();await due();
  await consent('appointment_reminder');
  await confirmedJob(1,{status:'geplant',datum:day(1),ankunft:'14:00',beschreibung:'Service'});
  let state=await call('daily');
  assert.equal(state.proposals.filter(p=>p.purpose==='appointment_reminder').length,0);
  assert.equal(state.proposals[0].status,'suppressed');
  await call('settings',{appointmentReminders:true,reminderLeadDays:1},{p_rev:0});
  state=await call('daily');
  assert.equal(state.proposals.filter(p=>p.purpose==='appointment_reminder').length,1);
  const reminder=state.proposals.find(p=>p.purpose==='appointment_reminder');
  assert.equal(reminder.job,1);assert.equal(reminder.due,day(1)+' 14:00');
  const approved=await approve((await call('draft',payload(reminder),{p_id:reminder.id,p_rev:reminder.rev})).proposal);
  await job(1,{ankunft:'15:00'});
  let current=(await call('read')).proposals.find(p=>p.id===approved.id);
  assert.equal(current.status,'invalidated');assert.equal((await claim(current)).handoff,undefined);
  await job(1,{status:'storniert'});
  current=(await call('read')).proposals.find(p=>p.id===approved.id);
  assert.equal((await claim(current)).handoff,undefined);
  await job(2,{status:'geplant',datum:day(1),ankunft:'11:00',beschreibung:'Bremsen'});
  assert.ok(!(await call('daily')).proposals.some(p=>p.purpose==='appointment_reminder'&&p.job===2));
});
test('Gast, Halterwechsel und nicht verfügbarer Kalender bleiben vor Übergabe gesperrt',async()=>{
  const row=await approve(await invite());
  await job(2,{status:'geplant',datum:day(7),fahrzeugId:null,schnellinfo:'BL123450 Service',beschreibung:'Service'});
  let current=(await call('read')).proposals.find(p=>p.id===row.id);
  assert.equal(current.status,'invalidated');assert.equal((await claim(current)).handoff,undefined);
  await job(2,{status:'storniert',schnellinfo:null});
  await vehicle(1,{besitzHistory:[{kundeId:1,von:day(-10),bis:day(-1)},{kundeId:2,von:today,bis:null}]});
  current=(await call('read')).proposals.find(p=>p.id===row.id);
  assert.match(current.reason,/Halter/);
  const original=(await w.db.query('select document from public.ah_workshops where garage_id=$1',[garages.own])).rows[0].document;
  // Nur in der flüchtigen Testdatenbank einen defekten Kalender erzeugen.
  // Bestehende Schreibschutztrigger verhindern diesen Zustand regulär bereits.
  try {
    await w.db.exec('alter table public.ah_workshops disable trigger user');
    await w.db.query("update public.ah_workshops set document=jsonb_set(document,'{auftraege}','null') where garage_id=$1",[garages.own]);
    await w.db.exec('alter table public.ah_workshops enable trigger user');
    const state=await call('read');current=state.proposals.find(p=>p.id===row.id);
    assert.equal((await claim(current)).handoff,undefined);
  } finally {
    await w.db.exec('alter table public.ah_workshops disable trigger user');
    await w.db.query('update public.ah_workshops set document=$1::jsonb where garage_id=$2',[JSON.stringify(original),garages.own]);
    await w.db.exec('alter table public.ah_workshops enable trigger user');
  }
});
test('Verwerfen und Zurückstellen überleben Tagesläufe; unbekannte Werte werden nicht zu Nein',async()=>{
  let row=await invite();
  const deferred=await call('defer',{until:day(10),reason:'Zuerst Fälligkeit klären'},{p_id:row.id,p_rev:row.rev});
  let state=await call('daily');
  assert.equal(state.proposals[0].status,'deferred');
  await assert.rejects(call('approve',{reviewed:true},{p_id:row.id,p_rev:row.rev}),/AH_CONTACT_CONFLICT/);
  const rejected=await call('reject',{reason:'Anlass für dieses Fahrzeug nicht zutreffend'},{
    p_id:row.id,p_rev:deferred.proposal.rev});
  state=await call('daily');assert.equal(state.proposals[0].status,'rejected');
  assert.equal((await claim(rejected.proposal)).handoff,undefined);
});
test('Private Helfer und Tabellen sind auch für Admins nicht direkt zugänglich',async()=>{
  await assert.rejects(call('read',{}, {},users.pascal),/AH_ADMIN_REQUIRED/);
  for(const sql of [
    "select ah_contacts.evaluate($1,'{}'::jsonb)",'select ah_contacts.daily($1)',
    'select ah_contacts.state($1)','select ah_contacts.invalidate($1)','select ah_contacts.daily_all()',
    'select * from ah_contacts.events','select * from ah_contacts.consents',
    'select * from ah_contacts.proposals','select * from ah_contacts.requests'
  ])await assert.rejects(w.authenticated(users.admin,tx=>tx.query(sql,sql.includes('$1')?[garages.other]:[])),/permission denied/);
  assert.equal((await call('read',{}, {},users.other)).dues.length,0);
  await assert.rejects(consent('job_message',{customer:999}),/AH_CONTACT_CUSTOMER/);
  const functions=await w.db.query("select p.oid::regprocedure::text as signature,has_function_privilege('authenticated',p.oid,'execute') as allowed from pg_proc p where pronamespace='ah_contacts'::regnamespace");
  assert.deepEqual(functions.rows.filter(x=>x.allowed).map(x=>x.signature).sort(),['ah_contacts.campaign_manage(text,uuid,bigint,jsonb,uuid)','ah_contacts.manage(text,uuid,bigint,jsonb,uuid)']);
});
test('Kontaktabstand berücksichtigt tatsächliche Kontakte; geöffneter Entwurf zählt nicht',async()=>{
  await consent('marketing');
  let row=await approve((await manual()).proposal),handed=await claim(row);
  assert.equal((await manual()).proposal.status,'review','Ausstehende Übergabe verhindert einen zweiten Versuch');
  await call('confirm',{sent:true},{p_id:row.id,p_rev:handed.proposal.rev});
  assert.equal((await manual()).proposal.status,'review','Bestätigter Kontakt löst Zweckabstand aus');
  await consent('job_message');await job(1,{status:'geplant'});
  assert.equal((await manual('job_message',{job:1})).proposal.status,'draft');
});
test('Reifenbefund verlangt Satz, Messdatum und dokumentierten Bedarf; andere Sätze bleiben getrennt',async()=>{
  await consent('marketing');
  await w.rpc('ah_shared',{p_area:'tires',p_rev:0,p_value:{rows:[
    {id:1,kundeId:1,fahrzeugId:1,einlagerungsNr:'1001',regal:'A1',status:'eingelagert',saison:'winter',zustand:'nok',pruefDatum:today,handlungsbedarf:'Ersatz vorne notwendig',ersatzbedarf:true,ersatzAchse:'front',breite:'225',quer:'45',rad:'R18'},
    {id:2,kundeId:1,fahrzeugId:2,einlagerungsNr:'1002',regal:'A2',status:'eingelagert',saison:'winter',zustand:'ok',pruefDatum:today}
  ]}});
  assert.equal((await manual('marketing',{topic:'tire_damage',setId:1})).proposal.status,'draft');
  assert.equal((await manual('marketing',{topic:'tire_damage',setId:2})).proposal.status,'review');
  assert.equal((await manual('marketing',{topic:'tire_damage'})).proposal.status,'review');
  await consent();await due(1,'wheels',{setId:1});
  await job(1,{status:'geplant',datum:day(7),beschreibung:'Radwechsel',quickService:{setId:2}});
  let state=await call('daily');
  assert.equal(state.proposals.find(p=>p.purpose==='appointment_invite').status,'proposal');
  await job(1,{quickService:{setId:1}});
  state=await call('daily');
  assert.equal(state.proposals.find(p=>p.purpose==='appointment_invite').status,'suppressed');
});
test('Freigabefassung und Audit sind unveränderlich; keine Bestätigung ohne tatsächlichen Versand',async()=>{
  const row=await approve(await invite()),handed=await claim(row);
  const before=(await w.db.query('select approved_basis,payload from ah_contacts.proposals where id=$1',[row.id])).rows[0];
  await job(1,{status:'geplant',datum:day(8),beschreibung:'Service'});
  assert.deepEqual((await w.db.query('select approved_basis,payload from ah_contacts.proposals where id=$1',[row.id])).rows[0],before);
  await assert.rejects(call('draft',payload(row),{p_id:row.id,p_rev:handed.proposal.rev}),/AH_CONTACT_CLOSED/);
  await assert.rejects(call('confirm',{sent:false},{p_id:row.id,p_rev:handed.proposal.rev}),/AH_CONTACT_CONFIRM/);
  await assert.rejects(w.db.exec("update ah_contacts.events set action='geändert'"),/AH_CONTACT_AUDIT_IMMUTABLE/);
  await assert.rejects(w.db.exec('delete from ah_contacts.events'),/AH_CONTACT_AUDIT_IMMUTABLE/);
});
test('Neuer Dispatcher wahrt Test/Echt, Benutzerbindung und vorhandene Fachaufrufe',async()=>{
  await due();
  const live=(await w.db.query('select ah_core.operation_provision($1::text,$2::uuid) as live',[garages.own,users.admin])).rows[0].live;
  await w.rpc('ah_operation_start',{p_actor:users.admin,p_base:garages.own,p_live:live,p_settings:{theme:'light',owner:users.admin}});
  const run=(p_rpc,p_args={},p_actor=users.admin,p_garage=live,user=users.admin)=>
    w.rpc('ah_operation_rpc',{p_garage,p_actor,p_rpc,p_args},user);
  assert.equal((await run('ah_contact_manage',{p_action:'read'})).dues.length,0);
  await run('ah_contact_manage',{p_action:'settings',p_rev:0,p_data:{appointmentReminders:true},p_request:randomUUID()});
  assert.equal((await call('read')).settings.appointmentReminders,false);
  assert.equal((await run('ah_contact_manage',{p_action:'read'})).settings.appointmentReminders,true);
  assert.equal((await run('ah_workshop_snapshot')).data.auftraege.length,0);
  await assert.rejects(run('ah_contact_manage',{p_action:'read'},second),/AH_OPERATION_SCOPE/);
  await assert.rejects(run('ah_contact_manage',{p_action:'read'},users.pascal,live,users.pascal),/AH_OPERATION_SCOPE/);
  await assert.rejects(run('ah_contact_manage',{p_action:'read',unexpected:true}),/AH_OPERATION_ARGUMENTS/);
  await assert.rejects(run('unknown'),/AH_OPERATION_RPC/);
});
test('Upgrade erhält synthetische Bestandsdaten und deutet fehlende Altwerte nicht um',async()=>{
  const prior=new PGlite();
  try {
    const helper=await readFile(new URL('./support/workshop-db.mjs',import.meta.url),'utf8');
    const bootstrap=helper.match(/await db\.exec\(\x60([\s\S]*?)\x60\);/)[1];
    await prior.exec(bootstrap);
    await prior.query("insert into public.profile(id,garage_id,rolle,vorname,nachname) values($1,$2,'admin','Test','Leitung')",[users.admin,garages.own]);
    const folder=new URL('../supabase/migrations/',import.meta.url),file='20261225221801_crm_contact_review.sql';
    for(const name of (await readdir(folder)).filter(n=>n.endsWith('.sql')&&n<file).sort())
      await prior.exec(await readFile(new URL(name,folder),'utf8'));
    const admin=fn=>prior.transaction(async tx=>{
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[users.admin]);
      await tx.exec('set local role authenticated');return fn(tx);
    });
    const seed=seedWorkshop();
    Object.assign(seed.fahrzeuge[0],{naechsterService:day(-5),naechsteMfk:day(4)});
    await admin(tx=>tx.query('select public.ah_workshop_import($1::jsonb,$2::uuid)',[JSON.stringify(seed),randomUUID()]));
    const legacy={mail:{state:'ok',dest:'person@example.test',source:'Alter dokumentierter Nachweis',at:today},log:[]};
    await admin(tx=>tx.query("select public.ah_sales_save('a:1',0,$1::jsonb)",[JSON.stringify(legacy)]));
    const before=(await prior.query('select document,revision from public.ah_workshops')).rows;
    const oldSales=(await prior.query('select key,rev,data from public.ah_sales')).rows;
    await prior.exec(await readFile(new URL(file,folder),'utf8'));
    assert.deepEqual((await prior.query('select document,revision from public.ah_workshops')).rows,before);
    assert.deepEqual((await prior.query('select key,rev,data from public.ah_sales')).rows,oldSales);
    const state=(await admin(tx=>tx.query("select public.ah_contact_manage('read') as state"))).rows[0].state;
    assert.deepEqual(state.dues,[]);assert.deepEqual(state.consents,[]);
    assert.equal(state.settings.appointmentReminders,false);
    assert.equal((await prior.query('select count(*)::int as n from ah_contacts.events')).rows[0].n,0);
  } finally {await prior.close();}
});
test('Verworfener Anlass sperrt seine Wiederholung, jedoch keine andere Marketingaufgabe',async()=>{
  await consent('marketing');
  const row=(await manual()).proposal;
  await call('reject',{reason:'Dieses Angebot ist nicht passend'},{p_id:row.id,p_rev:row.rev});
  assert.equal((await manual()).proposal.status,'review');
  assert.equal((await manual('marketing',{vehicle:2,topic:'other_campaign'})).proposal.status,'draft');
});
test('Eine geänderte VIN-Zuordnung und zukünftige Alt-Nachweise werden zur Prüfung zurückgehalten',async()=>{
  await consent('marketing');
  await vehicle(1,{vin:'WVWZZZ1JZXW000001'});
  await vehicle(2,{vin:'WVWZZZ1JZXW000001'});
  assert.equal((await manual()).proposal.status,'review');
  await vehicle(2,{vin:'WVWZZZ1JZXW000002'});
  assert.equal((await manual()).proposal.status,'draft');
  const old={mail:{state:'ok',dest:'mara@example.test',source:'Ungeprüfter Altnachweis',at:day(20)}};
  await w.rpc('ah_sales_save',{p_key:'a:1',p_rev:0,p_data:old});
  // Explizite aktuelle Berechtigung bleibt führend; für einen anderen Kanal
  // darf der zukünftige Altnachweis nicht zu einer Freigabe werden.
  await w.db.exec('delete from ah_contacts.consents');
  assert.equal((await manual()).proposal.status,'review');
});
test('Privater Systemlauf ohne pg_cron erzeugt nur ungeprüfte Vorschläge und benennt die Schedulergrenze',async()=>{
  await consent();await due();
  await w.db.exec('select ah_contacts.daily_all()');
  let state=await call('read');
  assert.equal(state.settings.cronAvailable,false);
  assert.equal(state.settings.scheduler,'on_open');
  assert.equal(state.proposals.length,1);
  assert.equal(state.proposals[0].status,'proposal');
  const stored=(await w.db.query('select actor,claim,approved_at from ah_contacts.proposals')).rows[0];
  assert.equal(stored.actor,null);assert.equal(stored.claim,null);assert.equal(stored.approved_at,null);
  const id=state.proposals[0].id,rev=state.proposals[0].rev;
  await w.db.exec('select ah_contacts.daily_all()');
  assert.equal((await call('read')).proposals[0].rev,rev);
  await job(1,{status:'geplant',datum:day(20),beschreibung:'Service'});
  await w.db.exec('select ah_contacts.daily_all()');
  state=await call('read');
  assert.equal(state.proposals[0].id,id);assert.equal(state.proposals[0].status,'suppressed');
});
test('Winterräder, Pneus und Kombiarbeiten erfüllen den Wechselanlass; reine Kontrolle nicht',async()=>{
  await consent();await due(1,'wheels');
  for(const work of ['Winterräder montieren','Reifenwechsel mit Auswuchten','Pneus wechseln','Service und Räder umstecken']){
    await job(1,{status:'geplant',datum:day(60),beschreibung:work});
    assert.equal((await call('daily')).proposals[0].status,'suppressed',work);
  }
  for(const work of ['Reifen kontrollieren','Reifenwechsel abgelehnt','Kein Radwechsel']){
    await job(1,{beschreibung:work});
    assert.equal((await call('daily')).proposals[0].status,'proposal',work);
  }
});
test('Nach Übergabe geänderte Adresse ersetzt niemals den historischen Empfänger',async()=>{
  const row=await approve(await invite()),handed=await claim(row);
  await change('kunden',1,{email:'neue-adresse@example.test'});
  const current=(await call('read')).proposals.find(p=>p.id===row.id);
  assert.equal(current.destination,'mara@example.test');
  assert.equal(current.currentDestination,'neue-adresse@example.test');
  assert.equal(current.basisChanged,true);assert.match(current.warning,/ursprünglich/);
  const result=await call('confirm',{sent:true},{p_id:row.id,p_rev:handed.proposal.rev});
  assert.equal(result.proposal.destination,'mara@example.test');
  assert.equal((await w.rpc('ah_sales_read'))['a:1'].data.log[0].dest,'mara@example.test');
  assert.equal((await claim(current)).handoff,undefined);
});
test('Ungültige oder zukünftige Bestätigung und eine veraltete Planbasis bleiben ungeklärt',async()=>{
  await consent('appointment_reminder');
  await call('settings',{appointmentReminders:true,reminderLeadDays:1},{p_rev:0});
  await confirmedJob(1,{status:'geplant',datum:day(1),ankunft:'14:00'});
  assert.equal((await call('daily')).proposals.find(p=>p.due===day(1)+' 14:00').status,'proposal');
  await job(1,{ankunft:'15:00'});
  let row=(await call('daily')).proposals.find(p=>p.due===day(1)+' 15:00');
  assert.equal(row.status,'review');assert.match(row.text,/keine Nachricht/);
  for(const value of ['abc',day(3)+'T08:00:00Z']){
    await job(1,{terminBestaetigtAm:value});
    row=(await call('daily')).proposals.find(p=>p.due===day(1)+' 15:00');
    assert.ok(['review','invalidated'].includes(row.status),value);
    const draft=(await call('draft',payload(row),{p_id:row.id,p_rev:row.rev})).proposal;
    assert.equal((await call('approve',{reviewed:true},{p_id:draft.id,p_rev:draft.rev})).ok,false);
  }
});
test('Bereits verstrichene Terminzeit bleibt auch am selben Tag gesperrt',async()=>{
  await consent('appointment_reminder');
  await call('settings',{appointmentReminders:true,reminderLeadDays:1},{p_rev:0});
  await confirmedJob(1,{status:'geplant',datum:today,ankunft:'00:00'});
  const row=(await call('daily')).proposals.find(p=>p.purpose==='appointment_reminder');
  assert.equal(row.status,'review');assert.match(row.reason,/verstrichen/);
  const draft=(await call('draft',payload(row),{p_id:row.id,p_rev:row.rev})).proposal;
  assert.equal((await call('approve',{reviewed:true},{p_id:draft.id,p_rev:draft.rev})).ok,false);
});
test('Bestehender Kundenbuchungsweg bestätigt ausschliesslich seine gespeicherte aktuelle Planung',async()=>{
  await consent('appointment_reminder');
  await call('settings',{appointmentReminders:true,reminderLeadDays:7},{p_rev:0});
  let offset=1;
  while([0,6].includes(new Date(day(offset)+'T12:00:00Z').getUTCDay()))offset++;
  const when=day(offset);
  const snap=await job(1,{status:'geplant',datum:when,ankunft:'08:00',geplantH:1});
  const token=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
  await w.rpc('ah_book_manage',{p_action:'create',p_job:1,p_data:{
    token,revision:snap.revision,company:'Lokale Testgarage',mechanic:'Pascal Runser',hours:1,
    slots:[{at:when+' 10:00',capacity:8.5}]
  }});
  const booked=await w.rpc('ah_book_customer',{p_token:token,p_at:when+' 10:00'});
  assert.equal(booked.chosen,when+' 10:00');
  let state=await call('daily');
  assert.equal(state.proposals.find(p=>p.due===when+' 10:00').status,'proposal');
  await job(1,{ankunft:'11:00'});
  state=await call('daily');
  assert.equal(state.proposals.find(p=>p.due===when+' 11:00').status,'review');
});
test('STOP normalisiert alte Adressen auch aus einem fremden Legacy-Profil',async()=>{
  await job(1,{status:'geplant',datum:day(7)});
  for(const [channel,dest,oldDest] of [
    ['mail','mara@example.test','  MARA@EXAMPLE.TEST  '],
    ['wa','41790000000','+41 (79) 000 00 00']
  ]){
    await consent('job_message',{channel,dest});
    const row=await approve((await manual('job_message',{job:1,channel})).proposal);
    await w.rpc('ah_sales_save',{p_key:'f:legacy-'+channel,p_rev:0,p_data:{[channel]:{state:'stop',dest:oldDest}}});
    const current=(await call('read')).proposals.find(p=>p.id===row.id);
    assert.equal(current.status,'invalidated');assert.match(current.reason,/STOP/);
    assert.equal((await claim(current)).handoff,undefined);
  }
});
test('Alte internationale WhatsApp-Sperre bleibt auch ohne Pluszeichen wirksam',async()=>{
  await change('kunden',1,{mobile:'+44 7700 900123'});
  await consent('job_message',{channel:'wa',dest:'447700900123'});
  await job(1,{status:'geplant',datum:day(7)});
  const row=await approve((await manual('job_message',{job:1,channel:'wa'})).proposal);
  await w.rpc('ah_sales_save',{p_key:'f:legacy',p_rev:0,p_data:{wa:{state:'stop',dest:'44 7700 900123'}}});
  const current=(await call('read')).proposals.find(p=>p.id===row.id);
  assert.equal(current.status,'invalidated');assert.match(current.reason,/STOP/);
  assert.equal((await claim(current)).handoff,undefined);
});
test('Vorzeitig erledigte Arbeit hält den Datumszyklus unabhängig vom Arbeitsdatum an',async()=>{
  await consent();let d=(await due()).due;
  for(const offset of [-1,-400]){
    await job(1,{status:'erledigt',datum:day(offset),beschreibung:'Service'});
    const row=(await call('daily')).proposals[0];
    assert.equal(row.status,'review');assert.match(row.reason,/Fälligkeit aktualisieren/);
  }
  d=(await due(1,'service',{}, {p_id:d.id,p_rev:d.rev})).due;
  assert.equal((await call('daily')).proposals[0].status,'review','Identisches Datum quittiert keine Erledigung');
  d=(await due(1,'service',{due:day(20)}, {p_id:d.id,p_rev:d.rev})).due;
  const next=(await call('daily')).proposals.find(p=>p.due===day(20));
  assert.equal(next.status,'proposal','Bewusst aktualisierte Fälligkeit beginnt den nächsten geprüften Zyklus');
  await job(2,{fahrzeugId:1,status:'erledigt',datum:day(-1),beschreibung:'Service'});
  assert.equal((await call('daily')).proposals.find(p=>p.id===next.id).status,'review','Ein weiterer Erledigungsvermerk ist erneut zu prüfen');
});
test('Schon vorhandene Erledigungen werden bei Altübernahme nur ausdrücklich berücksichtigt',async()=>{
  await consent();await job(1,{status:'erledigt',datum:day(-1),beschreibung:'Service'});
  const d=(await due()).due;
  assert.equal((await call('daily')).proposals[0].status,'review');
  await due(1,'service',{completedReviewed:true},{p_id:d.id,p_rev:d.rev});
  assert.equal((await call('daily')).proposals[0].status,'proposal');
});
test('Wechseleinladung bindet den konkreten Satz der Fälligkeit und prüft aktuellen Bestand',async()=>{
  await consent();
  const rows=[1,2].map(id=>({id,kundeId:1,fahrzeugId:1,status:'eingelagert',saison:'winter',einlagerungsNr:'100'+id}));
  await w.rpc('ah_shared',{p_area:'tires',p_rev:0,p_value:{rows}});
  await due(1,'wheels',{setId:1});
  const original=(await call('daily')).proposals[0];
  for(const setId of [undefined,2]){
    const data={...payload(original),setId};if(setId===undefined)delete data.setId;
    const row=(await call('draft',data,{p_rev:0})).proposal;
    assert.equal(row.status,'review');assert.match(row.reason,/Radsatz/);
    assert.equal((await call('approve',{reviewed:true},{p_id:row.id,p_rev:row.rev})).ok,false);
  }
  const row=await approve((await call('draft',payload(original),{p_rev:0})).proposal);
  const current=await w.rpc('ah_shared');
  await w.rpc('ah_shared',{p_area:'tires',p_rev:current.areas.tires.rev,p_value:{rows:rows.filter(r=>r.id!==1)}});
  const stale=(await call('read')).proposals.find(p=>p.id===row.id);
  assert.equal(stale.status,'invalidated');assert.equal((await claim(stale)).handoff,undefined);
});
test('Neue Auftragsnachricht im selben Thema ist bei Abstand null erlaubt, identischer Text bleibt gesperrt',async()=>{
  await consent('job_message');await job(1,{status:'geplant',datum:day(5)});
  const row=await approve((await manual('job_message',{job:1,topic:'repair'})).proposal),handed=await claim(row);
  assert.equal((await manual('job_message',{job:1,topic:'repair',text:'Zusätzlicher Befund, bitte prüfen.'})).proposal.status,'review','Offene Übergabe bleibt gesperrt');
  await call('confirm',{sent:true},{p_id:row.id,p_rev:handed.proposal.rev});
  assert.equal((await manual('job_message',{job:1,topic:'repair'})).proposal.status,'review');
  assert.equal((await manual('job_message',{job:1,topic:'repair',text:'Zusätzlicher Befund, bitte prüfen.'})).proposal.status,'draft');
  await call('settings',{contactDays:{job_message:1}},{p_rev:0});
  assert.equal((await manual('job_message',{job:1,topic:'repair',text:'Noch ein weiterer Befund.'})).proposal.status,'review','Expliziter Zweckabstand gilt auch für neue Inhalte');
});
async function appointmentData(id=1){
  const a=(await w.rpc('ah_workshop_snapshot')).data.auftraege.find(a=>a.id===id);
  const plan=(await w.db.query('select ah_approvals.plan($1::jsonb) as plan',[JSON.stringify(a)])).rows[0].plan;
  return {job:id,plan,reviewed:true};
}
test('Manueller Termin erhält nach bewusster Planprüfung einen serverseitigen Nachweis',async()=>{
  await job(1,{status:'geplant',datum:day(1),ankunft:'14:00'});
  const data=await appointmentData(),request=randomUUID();
  const before=await w.rpc('ah_workshop_snapshot');
  assert.deepEqual(await call('confirm_appointment',data,{p_request:request}),{ok:true,job:1});
  const first=await w.rpc('ah_workshop_snapshot'),a=first.data.auftraege.find(a=>a.id===1);
  assert.deepEqual(a.terminBestaetigtPlan,data.plan);assert.ok(a.terminBestaetigtAm);
  assert.equal(first.revision,before.revision+1);
  assert.equal((await call('confirm_appointment',data,{p_request:request})).replayed,true);
  assert.deepEqual(await call('confirm_appointment',data),{ok:true,job:1});
  assert.deepEqual(await call('confirm_appointment',data,{},second),{ok:true,job:1});
  const repeated=await w.rpc('ah_workshop_snapshot');
  assert.equal(repeated.revision,first.revision);assert.equal(repeated.data.auftraege.find(a=>a.id===1).terminBestaetigtAm,a.terminBestaetigtAm);
  await consent('appointment_reminder');await call('settings',{appointmentReminders:true,reminderLeadDays:1},{p_rev:0});
  assert.equal((await call('daily')).proposals.find(p=>p.job===1).status,'proposal');
  const event=(await w.db.query("select proposal,action from ah_contacts.events where action='confirm_appointment' limit 1")).rows[0];
  assert.equal(event.proposal,null);
});
test('Manuelle Terminbestätigung bindet Plan und Rolle; Verschiebung braucht neue Prüfung',async()=>{
  await job(1,{status:'geplant',datum:day(1),ankunft:'14:00'});
  const old=await appointmentData();
  await assert.rejects(call('confirm_appointment',old,{},users.pascal),/AH_ADMIN_REQUIRED/);
  await assert.rejects(call('confirm_appointment',{...old,reviewed:false}),/AH_CONTACT_ATTESTATION/);
  await assert.rejects(call('confirm_appointment',old,{p_rev:0}),/AH_CONTACT_ATTESTATION/);
  await job(1,{ankunft:'15:00'});
  await assert.rejects(call('confirm_appointment',old),/AH_CONTACT_CONFLICT/);
  const data=await appointmentData();await call('confirm_appointment',data);
  await job(1,{ankunft:'16:00'});
  const a=(await w.rpc('ah_workshop_snapshot')).data.auftraege.find(a=>a.id===1);
  assert.equal((await w.db.query('select ah_contacts.confirmation($1,$2::jsonb) as proof',[garages.own,JSON.stringify(a)])).rows[0].proof,null);
  await call('confirm_appointment',await appointmentData());
  const current=(await w.rpc('ah_workshop_snapshot')).data.auftraege.find(a=>a.id===1);
  assert.notDeepEqual(current.terminBestaetigtPlan,data.plan);
});
test('Gast, Storno, interner oder eingetroffener Auftrag und Halterkonflikt erhalten keinen Terminnachweis',async()=>{
  for(const fields of [
    {status:'storniert'},{status:'in_arbeit'},{status:null},{auftragstyp:'intern'},{typ:'intern'},
    {eingetroffenAm:new Date().toISOString()},{abgeholtAm:new Date().toISOString()},
    {schnellinfo:'Gasttermin'},{datum:day(-1)}
  ]){
    await job(1,{status:'geplant',datum:day(1),ankunft:'14:00',auftragstyp:null,typ:null,eingetroffenAm:null,abgeholtAm:null,schnellinfo:null,...fields});
    await assert.rejects(call('confirm_appointment',await appointmentData()),/AH_CONTACT_APPOINTMENT/);
  }
  await job(1,{status:'geplant',datum:day(1),ankunft:'14:00',schnellinfo:null});
  await vehicle(1,{besitzHistory:[{kundeId:999,von:day(-10),bis:null}]});
  await assert.rejects(call('confirm_appointment',await appointmentData()),/AH_CONTACT_VEHICLE/);
});
test('Prüfbasis enthält konkrete Identität und Planung, jedoch keine übrigen Kundennotizen',async()=>{
  await consent('job_message');await change('kunden',1,{notizen:'PRIVATE-TEST-NOTIZ'});
  await job(1,{status:'geplant',datum:day(1),mechNotizen:'INTERNE-TEST-NOTIZ'});
  const row=(await manual('job_message',{job:1})).proposal,a=(await w.rpc('ah_workshop_snapshot')).data.auftraege.find(a=>a.id===1);
  const basis=(await appointmentData()).plan.concat([a.kundenBuchungAm??null,a.terminBestaetigtAm??null,a.eingetroffenAm??null,a.abgeholtAm??null]);
  assert.deepEqual(row.reviewBasis.plan,basis);
  assert.equal(row.reviewBasis.customer[0],1);assert.equal(row.reviewBasis.vehicle[0].id,1);
  assert.ok(!JSON.stringify(row.reviewBasis).includes('TEST-NOTIZ'));
});

test('Alt-Abmeldungen mit optionaler nationaler Null nach Schweizer Vorwahl bleiben gesperrt',async()=>{
  for(const value of ['0041 (0)79 000 00 00','+41 (0)79 000 00 00','41 (0)79 000 00 00','+41/79/0000000','+41 (0)79 000‑00‑00']){
    const {rows}=await w.db.query("select ah_contacts.canonical_destination($1,'wa') as dest",[value]);
    assert.equal(rows[0].dest,'41790000000');
  }
  await job(1,{status:'geplant',datum:day(7)});await consent('job_message',{channel:'wa',dest:'41790000000'});
  const row=await approve((await manual('job_message',{job:1,channel:'wa'})).proposal);
  await w.rpc('ah_sales_save',{p_key:'f:legacy-trunk',p_rev:0,p_data:{wa:{state:'stop',dest:'0041 (0)79 000 00 00'}}});
  const current=(await call('read')).proposals.find(p=>p.id===row.id);
  assert.equal(current.status,'invalidated');assert.match(current.reason,/STOP/);assert.equal((await claim(current)).handoff,undefined);
});
