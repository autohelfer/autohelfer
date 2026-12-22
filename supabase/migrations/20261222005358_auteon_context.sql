begin;

-- Pro externem Schreibvorgang ein dauerhafter Beleg, auch bei einem Timeout.
-- Kein Token, kein externer Klartext und keine Kopie der Auftragsdaten.
create table ah_core.auteon_claims (
  garage text not null references public.ah_workshops(garage_id),
  job bigint not null,
  claim text not null check (claim ~ '^[0-9a-f]{64}$'),
  actor uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (garage,job,claim)
);
alter table ah_core.auteon_claims enable row level security;
create policy auteon_claims_private on ah_core.auteon_claims as restrictive
  for all to anon,authenticated using(false) with check(false);
revoke all on ah_core.auteon_claims from public,anon,authenticated;

create function ah_core.ah_auteon_context(p_actor uuid,p_garage text,p_job bigint,p_claim text,p_expected jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $context$
declare
  base_id text; mode_id text;
  doc jsonb; a jsonb; k jsonb; f jsonb; items jsonb; result jsonb;
begin
  if p_actor is null or p_actor is distinct from auth.uid() or nullif(p_garage,'') is null then
    raise exception 'AH_AUTEON_DENIED' using errcode='42501';
  end if;
  select garage_id::text into base_id from public.profile
    where id=p_actor and rolle='admin' and aktiv is true;
  if base_id is null or (p_garage<>base_id and p_garage not like 'live-%') then
    raise exception 'AH_AUTEON_DENIED' using errcode='42501';
  end if;
  -- Dieselbe Prüfung wie beim Betriebswechsel, inkl. Inhaber und Einrichtung.
  mode_id:=ah_core.operation_state(p_actor,base_id,case when p_garage<>base_id then p_garage end)->>'mode';
  if p_claim is not null and p_claim !~ '^[0-9a-f]{64}$' then
    raise exception 'AH_AUTEON_CLAIM' using errcode='22023';
  end if;

  if p_claim is null then
    select document into doc from public.ah_workshops where garage_id=p_garage;
  else
    -- Zuordnung und Reservierung gegen gleichzeitige Auftragsänderungen schützen.
    select document into doc from public.ah_workshops where garage_id=p_garage for share;
  end if;
  -- Mehrdeutige IDs sperren, selbst bei fehlerhaften alten Importen.
  begin
    select value into strict a from jsonb_array_elements(doc->'auftraege') where value->>'id'=p_job::text;
    select value into strict k from jsonb_array_elements(doc->'kunden') where value->>'id'=a->>'kundeId';
    select value into strict f from jsonb_array_elements(doc->'fahrzeuge') where value->>'id'=a->>'fahrzeugId';
  exception when no_data_found or too_many_rows then
    raise exception 'AH_AUTEON_ORDER' using errcode='22023';
  end;
  if p_job not between 1 and 9007199254740991 or a->'id' is distinct from to_jsonb(p_job)
    or jsonb_typeof(k->'id')<>'number' or jsonb_typeof(f->'id')<>'number'
    or k->>'id' !~ '^[1-9][0-9]*$' or f->>'id' !~ '^[1-9][0-9]*$'
    or (k->>'id')::numeric>9007199254740991 or (f->>'id')::numeric>9007199254740991
    or a->'kundeId' is distinct from k->'id' or a->'fahrzeugId' is distinct from f->'id'
    or f->'kundeId' is distinct from k->'id'
    or a->>'geloescht'='true' or k->>'geloescht'='true' or f->>'geloescht'='true'
    or k->>'status'='inaktiv' or f->>'status'='inaktiv'
    or a->>'auftragstyp'='intern' or a->>'typ'='intern' or nullif(a->>'schnellinfo','') is not null
    or coalesce(a->>'status','') not in ('offerte','geplant','offen','in_arbeit')
    or nullif(a->>'abgeholtAm','') is not null
    or jsonb_typeof(a->'updatedAt') not in ('string','null')
    or jsonb_typeof(a->'teileLogistik') not in ('object','null')
    or jsonb_typeof(a->'material') not in ('array','null') then
    raise exception 'AH_AUTEON_ORDER' using errcode='22023';
  end if;

  -- Keine Texte, Preise, Bilder oder Logistikreferenzen übernehmen. Die Reihenfolge
  -- muss erhalten bleiben. Bei separatem Logistikeintrag keine automatische Suche.
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'artNr',case when jsonb_typeof(item->'artNr') in ('string','number') then item->'artNr' end,
    'menge',case when jsonb_typeof(item->'menge') in ('string','number') then item->'menge' end,
    'bestellStatus',case when (a->'teileLogistik') ? ('material:'||(n-1)::text)
      or jsonb_typeof(item->'bestellStatus') not in ('string','null')
      or jsonb_typeof(item->'menge') not in ('string','number','null')
      then to_jsonb('check'::text) else item->'bestellStatus' end
  )) order by n),'[]'::jsonb) into items
  from jsonb_array_elements(nullif(a->'material','null'::jsonb)) with ordinality lines(item,n);
  result:=jsonb_build_object('garage',p_garage,'mode',mode_id,'job',p_job,
    'kid',k->'id','fid',f->'id','version',coalesce(a->>'updatedAt',''),'material',items);
  if p_claim is not null then
    -- Den zuerst gelesenen Kontext unter derselben Zeilensperre prüfen.
    -- Bei Änderungen bleibt der Vorgang für eine neue Vorschau verfügbar.
    if p_expected is distinct from result then
      raise exception 'AH_AUTEON_STALE' using errcode='22023';
    end if;
    insert into ah_core.auteon_claims(garage,job,claim,actor)
      values(p_garage,p_job,p_claim,p_actor) on conflict do nothing;
    result:=result||jsonb_build_object('claimed',found);
  end if;
  return result;
end $context$;

create function public.ah_auteon_context(p_actor uuid,p_garage text,p_job bigint,p_claim text default null,p_expected jsonb default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select ah_core.ah_auteon_context(p_actor,p_garage,p_job,p_claim,p_expected)
$$;
revoke all on function public.ah_auteon_context(uuid,text,bigint,text,jsonb),
  ah_core.ah_auteon_context(uuid,text,bigint,text,jsonb) from public,anon,authenticated;
grant execute on function public.ah_auteon_context(uuid,text,bigint,text,jsonb),
  ah_core.ah_auteon_context(uuid,text,bigint,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
