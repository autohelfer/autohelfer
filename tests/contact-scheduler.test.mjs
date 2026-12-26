import {test,before,beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import vm from 'node:vm';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

const migration='20261226013550_crm_contact_scheduler.sql';
let w,today,dailyDefinition,cronProbeDefinition;
const call=(p_action,p_data={},extra={},user=users.admin)=>w.rpc('ah_contact_manage',{
  p_action,p_data,...(!['read','daily'].includes(p_action)?{p_request:randomUUID()}:{}),...extra},user);
const tick=async(time='06:00')=>(await w.db.query('select ah_contacts.scheduler_tick($1::timestamptz) as result',
  [today+' '+time+' Europe/Zurich'])).rows[0].result;
async function due(){
  await call('due',{customer:1,vehicle:1,topic:'service',state:'date',due:today,source:'manual',attested:true},{p_rev:0});
  await call('consent',{customer:1,purpose:'appointment_invite',channel:'mail',state:'ok',dest:'mara@example.test',source:'Synthetischer geprüfter Nachweis',attested:true},{p_rev:0});
}
async function mockCron(){
  await w.db.exec(`create schema if not exists cron;
    create table if not exists cron.job(jobid bigint generated always as identity primary key,jobname text,schedule text,command text,database text,username text,active boolean default true);
    create or replace function cron.schedule(n text,s text,c text) returns bigint language plpgsql as $$declare i bigint;begin
      insert into cron.job(jobname,schedule,command,database,username) values(n,s,c,current_database(),current_user) returning jobid into i;return i;end$$;
    create or replace function cron.unschedule(i bigint) returns boolean language plpgsql as $$begin delete from cron.job where jobid=i;return found;end$$;
    create or replace function ah_contacts.cron_available() returns boolean language sql stable security definer set search_path='' as $$select true$$;`);
}

before(async()=>{
  w=await workshopDatabase();
  today=(await w.db.query("select (clock_timestamp() at time zone 'Europe/Zurich')::date::text as day")).rows[0].day;
  dailyDefinition=(await w.db.query("select pg_get_functiondef('ah_contacts.daily(text)'::regprocedure) as body")).rows[0].body;
  cronProbeDefinition=(await w.db.query("select pg_get_functiondef('ah_contacts.cron_available()'::regprocedure) as body")).rows[0].body;
  await w.rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()});
  await w.rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()},users.other);
});
beforeEach(async()=>{
  await w.db.exec(`truncate ah_contacts.campaign_targets,ah_contacts.requests,ah_contacts.events,ah_contacts.proposals,
    ah_contacts.dues,ah_contacts.consents,ah_contacts.settings,ah_contacts.days,ah_contacts.scheduler_runs;
    delete from public.ah_sales;drop schema if exists cron cascade;
    create or replace function ah_contacts.cron_available() returns boolean language sql stable security definer set search_path='' as $$select false$$;`);
  await w.db.exec(dailyDefinition);
  const seed=seedWorkshop();Object.assign(seed.kunden[0],{vorname:'Mara',nachname:'Muster',email:'mara@example.test'});
  for(const a of seed.auftraege)Object.assign(a,{status:'storniert',datum:today});
  await w.db.query('update public.ah_workshops set document=$1::jsonb,revision=revision+1',[JSON.stringify(seed)]);
});
after(async()=>w.close());

test('Ohne verfügbare Erweiterung bleibt der Status ehrlich und Lesen startet keinen Lauf',async()=>{
  const installer=(await w.db.query("select pg_get_functiondef('ah_contacts.configure_scheduler()'::regprocedure) as body")).rows[0].body;
  assert.match(installer,/create extension if not exists pg_cron with schema pg_catalog'/i);
  const configured=(await w.db.query('select ah_contacts.configure_scheduler() as value')).rows[0].value;
  assert.equal(configured.status,'unavailable');
  const s=await call('read');assert.equal(s.settings.scheduler,'on_open');
  assert.equal(s.settings.schedulerDetail.reason,'unavailable');assert.equal(s.settings.schedulerDetail.lastRun,null);
  assert.equal((await w.db.query('select count(*)::int n from ah_contacts.scheduler_runs')).rows[0].n,0);
  assert.equal((await tick('05:59')).status,'before_0600');
  assert.equal((await w.db.query('select count(*)::int n from ah_contacts.days')).rows[0].n,0);
});

test('06.00, Nachholen und Änderungen sind wiederholbar; Systemlauf gibt weder frei noch übergibt er',async()=>{
  await due();
  assert.equal((await tick('06:00')).done,2);
  let s=await call('read'),p=s.proposals[0];assert.equal(p.status,'proposal');assert.equal(s.settings.schedulerDetail.lastRun.attempts,1);
  const stored=(await w.db.query('select actor,claim,approved_at from ah_contacts.proposals')).rows[0];
  assert.deepEqual(stored,{actor:null,claim:null,approved_at:null});
  assert.equal((await tick('14:00')).done,0);assert.equal((await tick('20:00')).skipped,2);
  assert.equal((await call('read')).proposals[0].rev,p.rev);
  const snap=await w.rpc('ah_workshop_snapshot'),a=snap.data.auftraege[0];
  await w.rpc('ah_workshop_patch',{p_operations:[{kind:'auftraege',id:a.id,before:a,
    after:{...a,status:'geplant',datum:today,beschreibung:'Service und Radwechsel'}}],p_request_id:randomUUID()});
  assert.equal((await tick('20:05')).done,1);
  s=await call('read');assert.equal(s.proposals[0].id,p.id);assert.equal(s.proposals[0].status,'suppressed');
  assert.equal(s.settings.schedulerDetail.lastRun.attempts,2);
  assert.equal((await w.db.query("select count(*)::int n from ah_contacts.events where action='scheduler_daily' and actor is not null")).rows[0].n,0);
  await w.db.exec('truncate ah_contacts.scheduler_runs');
  assert.equal((await tick('23:55')).done,2);assert.equal((await call('read')).proposals.length,1);
  await assert.rejects(w.db.query("select ah_contacts.scheduler_tick('2000-01-01 06:00 Europe/Zurich')"),/AH_CONTACT_SCHEDULER_DAY/);
});

test('Fehler einer Garage rollen deren Versuch zurück; andere Garage läuft und Wiederholung holt nach',async()=>{
  await due();
  await w.db.exec(`alter function ah_contacts.daily(text) rename to scheduler_test_daily;
    create function ah_contacts.daily(g text) returns void language plpgsql security definer set search_path='' as $$begin
      if g='${garages.own}' then raise exception 'Simulierter lokaler Datenbankfehler' using errcode='40001';end if;
      perform ah_contacts.scheduler_test_daily(g);end$$;
    revoke all on function ah_contacts.daily(text) from public,anon,authenticated;`);
  const failed=await tick('06:00');assert.equal(failed.failed,1);assert.equal(failed.done,1);
  let s=await call('read');assert.equal(s.proposals.length,0);assert.equal(s.settings.schedulerDetail.lastRun.status,'failed');
  assert.equal(s.settings.schedulerDetail.lastRun.error_code,'40001');
  assert.equal((await call('read',{}, {},users.other)).settings.schedulerDetail.lastRun.status,'done');
  await w.db.exec('drop function ah_contacts.daily(text);alter function ah_contacts.scheduler_test_daily(text) rename to daily');
  assert.equal((await tick('09:15')).done,1);s=await call('read');
  assert.equal(s.proposals.length,1);assert.equal(s.settings.schedulerDetail.lastRun.attempts,2);
  assert.equal(s.settings.schedulerDetail.lastRun.status,'done');
  assert.equal((await w.db.query("select count(*)::int n from ah_contacts.events where garage=$1 and action='scheduler_daily'",[garages.own])).rows[0].n,2);
});

test('Sommer-/Winterzeit, Zürcher Tagesgrenze und 06.00 sind unabhängig von der Cron-Zeitzone',async()=>{
  const examples=[['2026-03-28T04:59:59Z',null],['2026-03-28T05:00:00Z','2026-03-28'],
    ['2026-03-29T03:59:59Z',null],['2026-03-29T04:00:00Z','2026-03-29'],
    ['2026-10-24T03:59:59Z',null],['2026-10-24T04:00:00Z','2026-10-24'],
    ['2026-10-25T04:59:59Z',null],['2026-10-25T05:00:00Z','2026-10-25'],
    ['2026-12-25T23:30:00Z',null],['2026-12-26T22:59:59Z','2026-12-26']];
  for(const zone of ['UTC','America/New_York','Asia/Tokyo']){
    await w.db.query("select set_config('TimeZone',$1,false)",[zone]);
    for(const [at,expected] of examples)assert.equal((await w.db.query('select ah_contacts.scheduler_day($1::timestamptz)::text as day',[at])).rows[0].day,expected,zone+' '+at);
  }
  await w.db.exec("set timezone='UTC'");
});

test('Simulierter Cron ersetzt alte/doppelte Wecker durch genau einen Job; Sperre und Fremdbefehl bleiben sichtbar',async()=>{
  await mockCron();
  await w.db.exec(`insert into cron.job(jobname,schedule,command,database,username) select 'autohelfer-contact-review-daily','7 * * * *','select ah_contacts.daily_all();',current_database(),current_user from generate_series(1,2);`);
  assert.equal((await w.db.query('select ah_contacts.configure_scheduler() as r')).rows[0].r.status,'ready');
  assert.equal((await w.db.query('select count(*)::int n from cron.job')).rows[0].n,1);
  assert.equal((await call('read')).settings.scheduler,'cron');
  assert.equal((await w.db.query('select schedule from cron.job')).rows[0].schedule,'*/5 * * * *');
  await w.db.exec('select ah_contacts.configure_scheduler()');
  assert.equal((await w.db.query('select count(*)::int n from cron.job')).rows[0].n,1);
  await w.db.exec("update cron.job set username='authenticated'");
  assert.equal((await w.db.query('select ah_contacts.configure_scheduler() as r')).rows[0].r.errorCode,'55000');
  assert.equal((await w.db.query('select username from cron.job')).rows[0].username,'authenticated');
  assert.equal((await call('read')).settings.scheduler,'on_open');
  await w.db.exec('update cron.job set username=current_user');
  await w.db.exec("update cron.job set schedule='7 * * * *'");
  assert.equal((await call('read')).settings.scheduler,'on_open');
  await w.db.exec("update cron.job set command='select 42'");
  assert.equal((await w.db.query('select ah_contacts.configure_scheduler() as r')).rows[0].r.errorCode,'55000');
  assert.equal((await w.db.query('select command from cron.job')).rows[0].command,'select 42');
  await w.db.exec(`delete from cron.job;create or replace function cron.schedule(n text,s text,c text) returns bigint language plpgsql as $$begin raise exception 'Simulierte Sperre' using errcode='42501';end$$;`);
  assert.equal((await w.db.query('select ah_contacts.configure_scheduler() as r')).rows[0].r.errorCode,'42501');
  assert.equal((await call('read')).settings.scheduler,'on_open');
});

test('Scheitert die Umstellung, wird der eigene Altjob entfernt oder als weiterhin aktiv benannt',async()=>{
  await mockCron();
  const legacy="insert into cron.job(jobname,schedule,command,database,username) values('autohelfer-contact-review-daily','7 * * * *','select ah_contacts.daily_all();',current_database(),current_user)";
  await w.db.exec(legacy);
  await w.db.exec(`create or replace function cron.schedule(n text,s text,c text) returns bigint language plpgsql as $$begin raise exception 'Simulierte Aktivierungssperre' using errcode='42501';end$$;`);
  let result=(await w.db.query('select ah_contacts.configure_scheduler() as r')).rows[0].r;
  assert.equal(result.status,'failed');assert.equal(result.errorCode,'42501');assert.equal(result.cleanupError,null);
  assert.equal((await w.db.query('select count(*)::int n from cron.job')).rows[0].n,0);
  assert.equal((await call('read')).settings.schedulerDetail.legacyActive,0);
  await w.db.exec(legacy);
  await w.db.exec(`create or replace function cron.unschedule(i bigint) returns boolean language plpgsql as $$begin raise exception 'Simulierte Deaktivierungssperre' using errcode='42501';end$$;`);
  result=(await w.db.query('select ah_contacts.configure_scheduler() as r')).rows[0].r;
  assert.equal(result.cleanupError,'42501');
  const s=(await call('read')).settings;assert.equal(s.scheduler,'on_open');
  assert.equal(s.schedulerDetail.reason,'legacy_active');assert.equal(s.schedulerDetail.legacyActive,1);
  assert.equal((await w.db.query('select count(*)::int n from cron.job where active')).rows[0].n,1);
});

test('Gesperrte Cron-Metadaten werfen weder Capability-Probe noch Kontaktlesen oder Migration um',async()=>{
  await mockCron();await w.db.exec(cronProbeDefinition);
  await w.db.exec(`create role scheduler_probe_restricted bypassrls;grant usage on schema ah_contacts to scheduler_probe_restricted;
    grant select,insert,update on ah_contacts.scheduler_config to scheduler_probe_restricted;
    grant select on ah_contacts.scheduler_runs to scheduler_probe_restricted;
    alter function ah_contacts.cron_available() owner to scheduler_probe_restricted;
    alter function ah_contacts.configure_scheduler() owner to scheduler_probe_restricted;
    alter function ah_contacts.scheduler_status(text) owner to scheduler_probe_restricted;`);
  try{
    // Der tatsächliche Definer hat absichtlich kein USAGE auf Schema cron.
    assert.equal((await w.db.query('select ah_contacts.cron_available() as ok')).rows[0].ok,false);
    const config=(await w.db.query('select ah_contacts.configure_scheduler() as r')).rows[0].r;
    assert.equal(config.status,'blocked');assert.equal(config.errorCode,'42501');
    const settings=(await call('read')).settings;assert.equal(settings.scheduler,'on_open');
    assert.equal(settings.schedulerDetail.reason,'unverifiable');
  }finally{await w.db.exec(`alter function ah_contacts.cron_available() owner to current_user;
    alter function ah_contacts.configure_scheduler() owner to current_user;
    alter function ah_contacts.scheduler_status(text) owner to current_user;`);}
});

test('Direkte Helper-/Tabellenzugriffe und Betriebsartumgehung bleiben gesperrt',async()=>{
  await due();await tick();
  for(const user of [users.admin,users.pascal,users.other]){
    for(const query of ['select ah_contacts.scheduler_tick()','select ah_contacts.configure_scheduler()',
      `select ah_contacts.scheduler_status('${garages.own}')`,'select * from ah_contacts.scheduler_runs','select * from ah_contacts.scheduler_config'])
      await assert.rejects(w.authenticated(user,tx=>tx.exec(query)),/permission denied/);
  }
  await assert.rejects(call('read',{}, {},users.pascal),/AH_ADMIN_REQUIRED/);
  const acl=(await w.db.query(`select p.proname,has_function_privilege('anon',p.oid,'execute') a,
    has_function_privilege('authenticated',p.oid,'execute') u from pg_proc p where p.pronamespace='ah_contacts'::regnamespace
    and p.proname in ('scheduler_day','cron_available','scheduler_tick','configure_scheduler','scheduler_status','state_without_scheduler')`)).rows;
  assert.equal(acl.length,6);assert.ok(acl.every(p=>!p.a&&!p.u));
  const live=(await w.db.query('select ah_core.operation_provision($1::text,$2::uuid) as live',[garages.own,users.admin])).rows[0].live;
  await w.rpc('ah_operation_start',{p_actor:users.admin,p_base:garages.own,p_live:live,p_settings:{theme:'light',owner:users.admin}});
  const liveCall=(p_rpc,p_args={})=>w.rpc('ah_operation_rpc',{p_garage:live,p_actor:users.admin,p_rpc,p_args});
  await liveCall('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()});
  assert.equal((await tick()).done,1);
  const liveState=await liveCall('ah_contact_manage',{p_action:'read'});
  assert.deepEqual(liveState.proposals,[]);assert.equal(liveState.settings.schedulerDetail.lastRun.status,'done');
  assert.equal((await call('read')).proposals.length,1);
  await assert.rejects(w.rpc('ah_operation_rpc',{p_garage:live,p_actor:users.pascal,p_rpc:'ah_contact_manage',p_args:{p_action:'read'}},users.pascal),/AH_OPERATION|AH_ADMIN/);
});

test('Upgrade erhält bestätigte Inhalte, Kalender und Altfreigaben; Adminhinweis nennt Nachweis und Fehler ehrlich',async()=>{
  const old=await workshopDatabase({stopBefore:migration});
  try{
    const seed=seedWorkshop();seed.kunden[0].email='mara@example.test';for(const a of seed.auftraege)a.status='storniert';
    await old.rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()});
    const saved=await old.rpc('ah_sales_save',{p_key:'a:1',p_rev:0,p_data:{note:'Synthetischer Altstand',messageLang:'fr'}});
    const legacyCall=(p_action,p_data={},extra={})=>old.rpc('ah_contact_manage',{p_action,p_data,p_request:randomUUID(),...extra});
    const d=(await legacyCall('due',{customer:1,vehicle:1,topic:'service',state:'date',due:today,source:'manual',attested:true},{p_rev:0})).due;
    await legacyCall('consent',{customer:1,purpose:'appointment_invite',channel:'mail',state:'ok',dest:'mara@example.test',source:'Lokaler Altnachweis',attested:true},{p_rev:0});
    const p=(await legacyCall('draft',{purpose:'appointment_invite',customer:1,vehicle:1,topic:'service',dueId:d.id,due:today,
      channel:'mail',language:'de',subject:'Service',text:'Grüezi, möchten Sie einen Termin vereinbaren?'},{p_rev:0})).proposal;
    await legacyCall('approve',{reviewed:true},{p_id:p.id,p_rev:p.rev});
    const before=(await old.db.query('select document from public.ah_workshops')).rows;
    const approved=(await old.db.query('select * from ah_contacts.proposals')).rows;
    await old.db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
    assert.deepEqual((await old.db.query('select document from public.ah_workshops')).rows,before);
    assert.deepEqual((await old.rpc('ah_sales_read',{p_key:'a:1'}))['a:1'],saved);
    assert.deepEqual((await old.db.query('select * from ah_contacts.proposals')).rows,approved);
    assert.equal((await old.rpc('ah_contact_manage',{p_action:'read'})).settings.scheduler,'on_open');
  }finally{await old.close();}
  const source=await readFile(new URL('../lib/contact-review-ui.js',import.meta.url),'utf8');
  const start=source.indexOf('function schedulerSummary('),end=source.indexOf('\nfunction settingsEditor(',start),ctx={};
  vm.runInNewContext(source.slice(start,end),ctx);
  assert.match(ctx.schedulerSummary({scheduler:'on_open',schedulerDetail:{reason:'blocked'}}),/Kein unbeaufsichtigter.*gesperrt/);
  assert.match(ctx.schedulerSummary({scheduler:'cron',schedulerDetail:{lastRun:{status:'failed',finished:today+'T05:00:00Z',attempts:2}}}),/fehlgeschlagen.*Versuche: 2/);
  assert.match(ctx.schedulerSummary({scheduler:'cron',schedulerDetail:{}}),/06.00.*Bisher kein.*nachgewiesen/);
  const legacy=ctx.schedulerSummary({scheduler:'on_open',schedulerDetail:{legacyActive:1,activeJobs:1,reason:'legacy_active'}});
  assert.match(legacy,/alter unbeaufsichtigter Zeitplan.*aktiv.*06.00-Schranke nicht/);assert.doesNotMatch(legacy,/Kein unbeaufsichtigter Tageslauf/);
  assert.match(ctx.schedulerSummary({scheduler:'on_open',schedulerDetail:{reason:'unverifiable'}}),/Status.*unbekannt/);
});
