-- Ein privater Wecker bereitet frühestens um 06.00 Europe/Zurich Vorschläge
-- vor. Kein Versand, keine Freigabe und keine nachgebildete Benutzersitzung.
begin;
create table ah_contacts.scheduler_config(
  singleton boolean primary key default true check(singleton),
  attempted timestamptz not null default clock_timestamp(),
  status text not null check(status in ('ready','unavailable','blocked','failed')),
  error_code text,cleanup_error_code text,job_id bigint
);
create table ah_contacts.scheduler_runs(
  garage text not null references public.ah_workshops(garage_id),day date not null,
  attempts integer not null check(attempts>0),status text not null check(status in ('running','done','failed')),
  started timestamptz not null,finished timestamptz,last_success timestamptz,
  error_code text,primary key(garage,day)
);
alter table ah_contacts.scheduler_config enable row level security;
alter table ah_contacts.scheduler_runs enable row level security;
revoke all on ah_contacts.scheduler_config,ah_contacts.scheduler_runs from public,anon,authenticated;

create function ah_contacts.scheduler_day(p_at timestamptz) returns date
language sql immutable set search_path='' as $$
  select case when (p_at at time zone 'Europe/Zurich')::time>=time '06:00'
    then (p_at at time zone 'Europe/Zurich')::date end
$$;
create function ah_contacts.cron_available() returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
  if to_regclass('cron.job') is null or to_regprocedure('cron.schedule(text,text,text)') is null or
    to_regprocedure('cron.unschedule(bigint)') is null then return false;end if;
  return exists(select from pg_extension where extname='pg_cron');
exception when others then return false;
end
$$;

-- p_at ist ein privater Test-/Wiederholungsparameter. Ein abweichender Tag ist
-- unzulässig: die bestehende Fachprüfung verwendet die aktuelle Serverzeit.
create function ah_contacts.scheduler_tick(p_at timestamptz default clock_timestamp()) returns jsonb
language plpgsql security definer set search_path='' as $tick$
declare day_value date:=ah_contacts.scheduler_day(p_at);g text;code text;
  done_count integer:=0;failed_count integer:=0;skipped_count integer:=0;busy_count integer:=0;run ah_contacts.scheduler_runs;
begin
  if p_at is null or (p_at at time zone 'Europe/Zurich')::date<>(clock_timestamp() at time zone 'Europe/Zurich')::date then
    raise exception 'AH_CONTACT_SCHEDULER_DAY' using errcode='22023';end if;
  if day_value is null then return jsonb_build_object('status','before_0600','done',0,'failed',0);end if;
  if not pg_try_advisory_xact_lock(hashtextextended('autohelfer:contact:scheduler',0)) then
    return jsonb_build_object('status','busy','done',0,'failed',0);end if;
  select count(*) into skipped_count from ah_contacts.scheduler_runs r join ah_contacts.days d using(garage,day)
    where r.day=day_value and r.status='done' and not d.dirty;
  for g in select w.garage_id from public.ah_workshops w where not exists(
    select from ah_contacts.scheduler_runs r join ah_contacts.days d using(garage,day)
      where r.garage=w.garage_id and r.day=day_value and r.status='done' and not d.dirty)
    order by w.garage_id loop
    -- Derselbe Garagen-Lock wie Kalender, Kontaktprüfung und Verkaufsprofile.
    if not pg_try_advisory_xact_lock(hashtextextended(g,0)) then busy_count:=busy_count+1;continue;end if;
    if day_value<>(clock_timestamp() at time zone 'Europe/Zurich')::date then exit;end if;
    select * into run from ah_contacts.scheduler_runs where garage=g and day=day_value;
    if run.status='done' and exists(select from ah_contacts.days where garage=g and day=day_value and not dirty) then
      skipped_count:=skipped_count+1;continue;end if;
    insert into ah_contacts.scheduler_runs(garage,day,attempts,status,started)
      values(g,day_value,1,'running',clock_timestamp())
      on conflict(garage,day) do update set attempts=ah_contacts.scheduler_runs.attempts+1,
        status='running',started=excluded.started,finished=null,error_code=null;
    begin
      perform ah_contacts.daily(g);
      update ah_contacts.scheduler_runs set status='done',finished=clock_timestamp(),last_success=clock_timestamp()
        where garage=g and day=day_value returning * into run;
      done_count:=done_count+1;
    exception when others then
      get stacked diagnostics code=returned_sqlstate;
      update ah_contacts.scheduler_runs set status='failed',finished=clock_timestamp(),error_code=code
        where garage=g and day=day_value returning * into run;
      failed_count:=failed_count+1;
    end;
    insert into ah_contacts.events(garage,action,actor,details) values(g,'scheduler_daily',null,
      jsonb_build_object('day',day_value,'status',run.status,'attempt',run.attempts,
        'started',run.started,'finished',run.finished,'errorCode',run.error_code));
  end loop;
  return jsonb_build_object('status',case when failed_count>0 then 'partial_failure' else 'done' end,
    'day',day_value,'done',done_count,'failed',failed_count,'skipped',skipped_count,'busy',busy_count);
end $tick$;

-- Nur der Migrations-/Datenbankbesitzer darf die Erweiterung aktivieren oder
-- den Job einrichten. Fehlende/gesperrte Serverfähigkeit bleibt sichtbar.
create function ah_contacts.configure_scheduler() returns jsonb
language plpgsql security definer set search_path='' as $configure$
declare code text;cleanup_code text;job bigint;old_job record;state_value text:='ready';
begin
  perform pg_advisory_xact_lock(hashtextextended('autohelfer:contact:scheduler:config',0));
  begin perform to_regclass('cron.job');
  exception when others then get stacked diagnostics code=returned_sqlstate;state_value:='blocked';end;
  if state_value='ready' and not ah_contacts.cron_available() then
    if exists(select from pg_available_extensions where name='pg_cron') then
      -- Die Funktion hat einen leeren search_path. Das Installationsschema
      -- daher wie von Supabase für pg_cron vorgesehen ausdrücklich angeben.
      begin execute 'create extension if not exists pg_cron with schema pg_catalog';
      exception when others then get stacked diagnostics code=returned_sqlstate;state_value:='blocked';end;
    else state_value:='unavailable';code:='extension_unavailable';end if;
  end if;
  if state_value='ready' and not ah_contacts.cron_available() then state_value:='blocked';code:='cron_not_loaded';end if;
  if state_value='ready' then
    begin
      -- Nur den eigenen bekannten Zeitplan ersetzen. Ein fremder Befehl unter
      -- demselben Namen ist ein Konflikt, keine Erlaubnis zum Überschreiben.
      execute 'select exists(select from cron.job where database=current_database() and jobname=$1 and
        (username<>current_user or command<>all($2)))'
        into old_job using 'autohelfer-contact-review-daily',array['select ah_contacts.daily_all();','select ah_contacts.scheduler_tick();'];
      if old_job.exists then raise exception 'AH_CONTACT_SCHEDULER_CONFLICT' using errcode='55000';end if;
      for old_job in execute 'select jobid from cron.job where database=current_database() and jobname=$1'
        using 'autohelfer-contact-review-daily'
      loop execute 'select cron.unschedule($1)' using old_job.jobid;end loop;
      execute 'select cron.schedule($1,$2,$3)' into job using 'autohelfer-contact-review-daily',
        '*/5 * * * *','select ah_contacts.scheduler_tick();';
    exception when others then
      get stacked diagnostics code=returned_sqlstate;state_value:='failed';job:=null;
    end;
  end if;
  if state_value='failed' then
    -- Der Exception-Unterblock rollt auch das erste Unschedule zurück. Einen
    -- eigenen bekannten Altjob deshalb ausserhalb davon bewusst entfernen.
    -- Scheitert auch dies, benennt der Status den weiterhin aktiven Wecker.
    begin
      for old_job in execute 'select jobid from cron.job where database=current_database() and username=current_user and jobname=$1 and command=any($2)'
        using 'autohelfer-contact-review-daily',array['select ah_contacts.daily_all();','select ah_contacts.scheduler_tick();']
      loop execute 'select cron.unschedule($1)' using old_job.jobid;end loop;
    exception when others then get stacked diagnostics cleanup_code=returned_sqlstate;end;
  end if;
  insert into ah_contacts.scheduler_config(singleton,status,error_code,cleanup_error_code,job_id) values(true,state_value,code,cleanup_code,job)
    on conflict(singleton) do update set attempted=clock_timestamp(),status=excluded.status,error_code=excluded.error_code,
      cleanup_error_code=excluded.cleanup_error_code,job_id=excluded.job_id;
  return jsonb_build_object('status',state_value,'errorCode',code,'cleanupError',cleanup_code);
end $configure$;

create function ah_contacts.scheduler_status(g text) returns jsonb
language plpgsql stable security definer set search_path='' as $status$
declare total integer:=0;valid integer:=0;legacy_active integer:=0;active_count integer:=0;cfg ah_contacts.scheduler_config;last_run ah_contacts.scheduler_runs;
  today date:=(clock_timestamp() at time zone 'Europe/Zurich')::date;reason text;mode_value text:='on_open';
begin
  select * into cfg from ah_contacts.scheduler_config where singleton;
  -- Auch bei einer unvollständigen/gesperrten Capability-Probe vorhandene
  -- Zeitpläne prüfen. Fehlendes USAGE/SELECT bedeutet unbekannt, nicht aus.
  if to_regclass('cron.job') is not null then
    execute 'select count(*),count(*) filter(where username=current_user and active and schedule=$2 and command=$3 and
      has_function_privilege(username,$4,''execute'')),count(*) filter(where active and command=$5),count(*) filter(where active)
      from cron.job where database=current_database() and jobname=$1'
      into total,valid,legacy_active,active_count using 'autohelfer-contact-review-daily','*/5 * * * *','select ah_contacts.scheduler_tick();',
        'ah_contacts.scheduler_tick(timestamp with time zone)','select ah_contacts.daily_all();';
  end if;
  if total=1 and valid=1 and ah_contacts.cron_available() then mode_value:='cron';reason:='ready';
  elsif legacy_active>0 then reason:='legacy_active';
  elsif not ah_contacts.cron_available() then reason:=case when cfg.status='blocked' or
    exists(select from pg_extension where extname='pg_cron') then 'blocked' else 'unavailable' end;
  else reason:='misconfigured';end if;
  select * into last_run from ah_contacts.scheduler_runs where garage=g order by day desc limit 1;
  return jsonb_build_object('mode',mode_value,'reason',reason,'timeZone','Europe/Zurich','at','06:00',
    'catchupMinutes',5,'activationError',cfg.error_code,'cleanupError',cfg.cleanup_error_code,
    'legacyActive',legacy_active,'activeJobs',active_count,'day',today,
    'lastRun',case when last_run.garage is not null then to_jsonb(last_run)-'garage' end);
exception when others then
  return jsonb_build_object('mode','on_open','reason','unverifiable','timeZone','Europe/Zurich','at','06:00');
end $status$;
create or replace function ah_contacts.scheduler() returns text
language sql stable security definer set search_path='' as $$
  select ah_contacts.scheduler_status(null)->>'mode'
$$;
alter function ah_contacts.state(text) rename to state_without_scheduler;
create function ah_contacts.state(g text) returns jsonb
language plpgsql stable security definer set search_path='' as $state$
declare result jsonb:=ah_contacts.state_without_scheduler(g);detail jsonb:=ah_contacts.scheduler_status(g);
begin
  return jsonb_set(result,'{settings}',result->'settings'||jsonb_build_object('scheduler',detail->>'mode',
    'cronAvailable',ah_contacts.cron_available(),'schedulerDetail',detail));
end $state$;

revoke all on function ah_contacts.scheduler_day(timestamptz),ah_contacts.cron_available(),
  ah_contacts.scheduler_tick(timestamptz),ah_contacts.configure_scheduler(),ah_contacts.scheduler_status(text),
  ah_contacts.scheduler(),ah_contacts.state(text),ah_contacts.state_without_scheduler(text) from public,anon,authenticated;
select ah_contacts.configure_scheduler();
notify pgrst,'reload schema';
commit;
