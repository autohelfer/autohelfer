begin;
-- One independent version per garage and area. No direct Data API table access.
create table ah_core.resources(
  garage text not null references public.ah_workshops(garage_id),
  area text not null check(area in ('cars','tires','vendors','team','capacity')),
  rev bigint not null, content jsonb not null,
  changed timestamptz not null default clock_timestamp(), actor uuid not null,
  primary key(garage,area)
);
alter table ah_core.resources enable row level security;
revoke all on table ah_core.resources from public,anon,authenticated;

create function ah_core.resources_check(k text,v jsonb) returns void
language plpgsql set search_path='' as $$
declare items jsonb; fleet jsonb; a jsonb;
begin
  if v is null or octet_length(v::text)>12000000 then raise exception 'AH_SHARED_SIZE'; end if;
  if k='capacity' then
    if jsonb_typeof(v)<>'object' or exists(select 1 from jsonb_each(v) where jsonb_typeof(value->'tage') is distinct from 'object'
        or key in ('__proto__','prototype','constructor')) then raise exception 'AH_SHARED_INVALID'; end if;
    return;
  end if;
  items:=case k when 'cars' then v->'ausgaben' when 'tires' then v->'rows' else v end;
  if jsonb_typeof(items) is distinct from 'array'
    or exists (select 1 from jsonb_array_elements(items) where jsonb_typeof(value->'id') is distinct from 'number' or (value->>'id')!~'^[1-9][0-9]{0,15}$')
    or exists (select 1 from jsonb_array_elements(items) group by value->>'id' having count(*)>1)
  then raise exception 'AH_SHARED_INVALID'; end if;
  if k='cars' then
    fleet:=v->'fahrzeuge';
    if jsonb_typeof(fleet) is distinct from 'array' or exists (
        select 1 from jsonb_array_elements(fleet) where jsonb_typeof(value->'id') is distinct from 'number' or (value->>'id')!~'^[1-9][0-9]{0,15}$')
        or exists(select 1 from jsonb_array_elements(fleet) group by value->>'id' having count(*)>1) then raise exception 'AH_SHARED_INVALID'; end if;
    if exists(select 1 from (select regexp_replace(upper(value->>'kennzeichen'),'[^A-Z0-9]','','g') as plate from jsonb_array_elements(fleet)) p
              where plate<>'' group by plate having count(*)>1) then raise exception 'AH_SHARED_PLATE'; end if;
    for a in select value from jsonb_array_elements(items) where value->'zurueck' is distinct from 'true'::jsonb loop
      if not exists(select 1 from jsonb_array_elements(fleet) f where f->'id'=a->'fahrzeugId')
         or coalesce(a->>'von','')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         or (nullif(a->>'bis','') is not null and a->>'bis'!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
         or (a->>'von')::date>coalesce(nullif(a->>'bis','')::date,'infinity'::date) then raise exception 'AH_SHARED_DATE'; end if;
    end loop;
    -- Both days inclusive. The largest previous end also catches nested reservations.
    if exists(select 1 from (
      select (r->>'von')::date as start_day,
        max(coalesce(nullif(r->>'bis','')::date,'infinity'::date)) over (
          partition by r->>'fahrzeugId' order by r->>'von',r->>'id' rows between unbounded preceding and 1 preceding) as prior_end
      from jsonb_array_elements(items) r where r->'zurueck' is distinct from 'true'::jsonb
    ) spans where prior_end>=start_day) then raise exception 'AH_SHARED_BUSY'; end if;
  elsif k='tires' then
    if exists(select 1 from jsonb_array_elements(items)
        where coalesce(value->>'status','')<>'ausgegeben'
        group by upper(trim(value->>'einlagerungsNr')) having count(*)>1 or coalesce(upper(trim(value->>'einlagerungsNr')),'')='')
    then raise exception 'AH_SHARED_NUMBER';end if;
    if exists(select 1 from jsonb_array_elements(items)
        where coalesce(value->>'status','')<>'ausgegeben' and trim(value->>'regal')<>''
        group by upper(trim(value->>'regal')) having count(*)>1)
    then raise exception 'AH_SHARED_SLOT';end if;
  elsif k='team' then
    if exists(select 1 from jsonb_array_elements(items) where jsonb_typeof(value->'text') is distinct from 'string'
      or (value?'fotos' and jsonb_typeof(value->'fotos')<>'array')
      or (value?'gelesen' and jsonb_typeof(value->'gelesen')<>'array')
      or coalesce(value->>'datum','')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or (value?'archiviertAm' and coalesce(value->>'archiviertAm','') not in ('') and value->>'archiviertAm'!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'))
    then raise exception 'AH_SHARED_INVALID';end if;
  end if;
end $$;
revoke execute on function ah_core.resources_check(text,jsonb) from public,anon,authenticated;

create function ah_core.ah_shared(p_seen jsonb,p_area text,p_rev bigint,p_value jsonb,p_job jsonb,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb:=public._ah_context();g text:=c->>'garage';boss boolean:=(c->>'admin')::boolean;
  current_rev bigint; result jsonb; snap jsonb;
begin
  if p_area is not null then
    if p_area not in ('cars','tires','vendors','team','capacity') or (not boss and p_area<>'team') then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501'; end if;
    perform pg_advisory_xact_lock(hashtextextended(g,0));
    select rev into current_rev from ah_core.resources where garage=g and area=p_area for update;
    if coalesce(current_rev,0) is distinct from p_rev then raise exception 'AH_SHARED_CHANGED'; end if;
    perform ah_core.resources_check(p_area,p_value);
    if p_job is not null then
      if p_area<>'cars' or p_request is null or p_job->>'status' is distinct from 'geplant'
        or not exists(select 1 from jsonb_array_elements(p_value->'ausgaben') r where r->'auftragId'=p_job->'id' and r->'kundeId'=p_job->'kundeId'
            and r->>'von'=p_job->>'datum' and r->>'bis'=p_job->>'abholDatum' and r->'zurueck'='false'::jsonb)
      then raise exception 'AH_SHARED_JOB';end if;
      snap:=ah_core.ah_workshop_patch(jsonb_build_array(jsonb_build_object('kind','auftraege','id',p_job->'id','before',null,'after',p_job)),p_request);
    end if;
    insert into ah_core.resources(garage,area,rev,content,actor) values(g,p_area,p_rev+1,p_value,(c->>'actor')::uuid)
      on conflict(garage,area) do update set rev=excluded.rev,content=excluded.content,actor=excluded.actor,changed=clock_timestamp();
    if snap is null then
      update public.ah_workshop_revisions set revision=revision where garage_id=g;
    end if;
  end if;
  select coalesce(jsonb_object_agg(area,jsonb_build_object('rev',rev,'value',content)),'{}'::jsonb) into result
    from ah_core.resources where garage=g and (boss or area='team') and
      ((p_area is null and (p_seen->>area) is distinct from rev::text) or area=p_area);
  return jsonb_build_object('garage',g,'areas',result,'snapshot',snap);
end $$;
create function public.ah_shared(p_seen jsonb default '{}',p_area text default null,p_rev bigint default null,p_value jsonb default null,p_job jsonb default null,p_request uuid default null)
returns jsonb language sql security invoker set search_path='' as $$
  select ah_core.ah_shared(p_seen,p_area,p_rev,p_value,p_job,p_request)
$$;
revoke all on function public.ah_shared(jsonb,text,bigint,jsonb,jsonb,uuid),ah_core.ah_shared(jsonb,text,bigint,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.ah_shared(jsonb,text,bigint,jsonb,jsonb,uuid),ah_core.ah_shared(jsonb,text,bigint,jsonb,jsonb,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
