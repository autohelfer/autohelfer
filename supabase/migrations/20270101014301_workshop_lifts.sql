begin;

-- Die Nummer gehört zum Auftrag in genau einem Garagendokument.
-- Halb offene Zeitfenster wie im Kalender, ohne Abholpuffer.
create function ah_core.lift_periods(job jsonb)
returns table(lift integer, workday date, begins integer, ends integer)
language plpgsql immutable security invoker set search_path='' as $$
declare
  item jsonb;
  entries jsonb;
  arrival text;
  duration integer;
  hours text;
  previous_day date;
  planned integer:=0;
begin
  if job->>'hebebuehne' is null or job->>'geloescht'='true' or nullif(job->>'abgeholtAm','') is not null
    or coalesce(job->>'status','') not in ('offen','geplant','in_arbeit') or nullif(job->>'datum','') is null then return; end if;
  if job->>'hebebuehne' !~ '^[1-9][0-9]{0,2}$' then raise exception 'AH_CONFLICT_LIFT'; end if;
  lift:=(job->>'hebebuehne')::integer;
  hours:=replace(coalesce(job->>'geplantH',''),',','.');
  if hours !~ '^[0-9]{1,2}([.][0-9]+)?$' then raise exception 'AH_CONFLICT_LIFT'; end if;
  entries:=job->'einsatzplan';
  if entries is null or entries='null'::jsonb or entries='[]'::jsonb then
    entries:=jsonb_build_array(jsonb_build_object('tag',job->'datum','beginn',job->'ankunft',
      'minuten',ceil(hours::numeric*60-0.00000001)));
  elsif jsonb_typeof(entries)<>'array' then raise exception 'AH_CONFLICT_LIFT'; end if;
  for item in select value from jsonb_array_elements(entries) loop
    arrival:=replace(trim(coalesce(item->>'beginn','')),'.',':');
    if coalesce(item->>'tag','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or arrival !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' or coalesce(item->>'minuten','') !~ '^[1-9][0-9]{0,3}$'
      or item->>'tag'<job->>'datum' or item->>'tag'>coalesce(nullif(job->>'abholDatum',''),job->>'datum')
      then raise exception 'AH_CONFLICT_LIFT'; end if;
    workday:=(item->>'tag')::date;
    if workday<=previous_day then raise exception 'AH_CONFLICT_LIFT'; end if;
    previous_day:=workday;
    begins:=split_part(arrival,':',1)::integer*60+right(arrival,2)::integer;
    duration:=(item->>'minuten')::integer;
    planned:=planned+duration;
    ends:=begins+duration;
    if begins<780 and ends>720 then ends:=ends+780-greatest(begins,720); end if;
    if ends>1440 then raise exception 'AH_CONFLICT_LIFT'; end if;
    return next;
  end loop;
  if planned<>ceil(hours::numeric*60-0.00000001) then raise exception 'AH_CONFLICT_LIFT'; end if;
end $$;
revoke all on function ah_core.lift_periods(jsonb) from public,anon,authenticated;

-- Im selben Schreibvorgang prüfen. Bei zwei Geräten, Terminverschiebung oder einer
-- Rücknahme darf auch bei gleicher Revision kein zweites Zeitfenster entstehen.
create function ah_core.verify_lifts() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='UPDATE' and old.document->'auftraege' is not distinct from new.document->'auftraege' then return new; end if;
  if not jsonb_path_exists(new.document,'$.auftraege[*].hebebuehne ? (@ != null)') and
    (tg_op='INSERT' or not jsonb_path_exists(old.document,'$.auftraege[*].hebebuehne ? (@ != null)')) then return new; end if;
  -- Nur bei einer tatsächlichen Änderung der Zuteilung die Rolle prüfen.
  -- Die Terminwahl eines Kunden ändert ausschliesslich die bestehende Zeit.
  if tg_op='INSERT' or
    (select jsonb_object_agg(a->>'id',a->'hebebuehne') from jsonb_array_elements(new.document->'auftraege') a
      where a->>'hebebuehne' is not null) is distinct from
    (select jsonb_object_agg(a->>'id',a->'hebebuehne') from jsonb_array_elements(old.document->'auftraege') a
      where a->>'hebebuehne' is not null) then
    if public._ah_context()->>'admin' is distinct from 'true' then
      raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';
    end if;
  end if;
  if exists (
    select 1 from (
      select p.begins, lag(p.ends) over (partition by p.lift,p.workday order by p.begins,p.ends) as prior_end
      from jsonb_array_elements(new.document->'auftraege') a
        cross join lateral ah_core.lift_periods(a) p
      where a->>'hebebuehne' is not null
    ) booked where begins<prior_end
  ) then raise exception 'AH_CONFLICT_LIFT'; end if;
  return new;
end $$;
revoke all on function ah_core.verify_lifts() from public,anon,authenticated;
create trigger verify_workshop_lifts after insert or update of document on public.ah_workshops
  for each row execute function ah_core.verify_lifts();

-- Bestehende Terminlinks zeigen nur weiterhin buchbare Zeiten. Die Funktion
-- wird beim Auswählen unter der bestehenden Garagensperre erneut aufgerufen.
do $lifts$
declare def text; needle text;
begin
  def:=pg_get_functiondef('ah_approvals.available(jsonb,jsonb,text,numeric,jsonb)'::regprocedure);
  needle:=$n$  machine:=ah_approvals.needs_tire_machine(a);$n$;
  if strpos(def,needle)=0 then raise exception 'AH_LIFT_BOOK_REVIEW'; end if;
  execute replace(def,needle,$r$  if a->>'hebebuehne' is not null then
    start_time:=450+first_min+case when first_min>=270 then 60 else 0 end;
    finish_time:=start_time+total+case when first_min<270 and first_min+total>270 then 60 else 0 end;
    if exists (
      select from jsonb_array_elements(doc->'auftraege') j cross join lateral ah_core.lift_periods(j) p
      where j->>'id'<>a->>'id' and j->>'hebebuehne'=a->>'hebebuehne'
        and p.workday=day::date and p.begins<finish_time and start_time<p.ends
    ) then return false; end if;
  end if;
$r$||needle);
end $lifts$;
commit;
