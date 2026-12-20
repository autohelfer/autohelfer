begin;
-- Der bisherige Bestand bleibt die Stammgarage. Nur ausdrücklich eingerichtete
-- Paare haben einen zweiten, leeren Arbeitsbereich mit eigener Revision.
create table ah_core.operation_pairs (
  base text primary key references public.ah_workshops(garage_id),
  live text not null unique references public.ah_workshops(garage_id),
  owner_id uuid not null references public.profile(id),
  configured_at timestamptz,
  settings jsonb,
  check(base<>live and live ~ '^live-[0-9a-f-]{36}$'),
  check((configured_at is null)=(settings is null)),
  check(jsonb_typeof(settings)='object' and octet_length(settings::text)<=1048576)
);
create index operation_pairs_owner on ah_core.operation_pairs(owner_id);
alter table ah_core.operation_pairs enable row level security;
create policy operation_pairs_private on ah_core.operation_pairs as restrictive
  for all to anon,authenticated using(false) with check(false);
revoke all on ah_core.operation_pairs from public,anon,authenticated;

-- Nur über die Datenbankverwaltung, niemals aus dem Browser. Kein Kopieren von Bestandsdaten.
create function ah_core.operation_provision(p_base text,p_owner uuid) returns text
language plpgsql security invoker set search_path='' as $provision$
declare target text;
begin
  if p_base is null or p_owner is null or not exists(
      select from public.profile p join public.ah_workshops w on w.garage_id=p.garage_id::text
      where p.id=p_owner and p.garage_id::text=p_base and p.rolle='admin' and p.aktiv is true)
    then raise exception 'AH_OPERATION_OWNER' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_base,0));
  select live into target from ah_core.operation_pairs where base=p_base and owner_id=p_owner;
  if found then return target; end if;
  target:='live-'||gen_random_uuid()::text;
  insert into public.ah_workshops(garage_id,revision,document,updated_by)
    values(target,1,'{"kunden":[],"fahrzeuge":[],"auftraege":[],"mitarbeiter":[],"_c":{"k":0,"f":0,"a":0,"m":0}}'::jsonb,p_owner);
  insert into ah_billing.books(garage,legacy) values(target,false);
  insert into ah_core.operation_pairs(base,live,owner_id) values(p_base,target,p_owner);
  return target;
end $provision$;
revoke all on function ah_core.operation_provision(text,uuid) from public,anon,authenticated;

-- Die ursprüngliche Profilprüfung gilt unverändert. Ein fehlender oder ungültiger
-- Echtbetrieb darf nie einen Schreibvorgang in der Testgarage auslösen.
create function ah_core.operation_context() returns jsonb
language plpgsql stable security definer set search_path='' as $context$
declare p jsonb; g text; target text:=nullif(current_setting('autohelfer.live',true),'');
begin
  if auth.uid() is null then raise exception 'AH_LOGIN_REQUIRED' using errcode='42501'; end if;
  select to_jsonb(profile) into p from public.profile where id=auth.uid();
  g:=nullif(p->>'garage_id','');
  if p is null or g is null or coalesce((p->>'aktiv')::boolean,true)=false or coalesce(p->>'rolle','') not in ('admin','mechaniker') then
    raise exception 'AH_PROFILE_REQUIRED' using errcode='42501';
  end if;
  if target is not null then
    if p->>'rolle'<>'admin' or (p->>'aktiv')::boolean is not true or not exists(
      select from ah_core.operation_pairs o where o.base=g and o.live=target and o.owner_id=auth.uid() and o.configured_at is not null)
      then raise exception 'AH_OPERATION_SCOPE' using errcode='42501'; end if;
    g:=target;
  end if;
  return jsonb_build_object('garage',g,'actor',auth.uid(),'admin',p->>'rolle'='admin',
    'name',btrim(coalesce(p->>'vorname','')||' '||coalesce(p->>'nachname','')));
end $context$;
revoke all on function ah_core.operation_context() from public,anon,authenticated;
create or replace function public._ah_context() returns jsonb
language sql stable security invoker set search_path='' as $$select ah_core.operation_context()$$;
revoke all on function public._ah_context() from public,anon,authenticated;

create function ah_core.operation_bind(p_garage text,p_actor uuid) returns void
language plpgsql volatile security definer set search_path='' as $bind$
begin
  if p_actor is null or p_actor is distinct from auth.uid() or coalesce(p_garage,'') not like 'live-%' then
    raise exception 'AH_OPERATION_SCOPE' using errcode='42501';end if;
  perform set_config('autohelfer.live',p_garage,true);
  if public._ah_context()->>'garage' is distinct from p_garage then
    raise exception 'AH_OPERATION_SCOPE' using errcode='42501';end if;
end $bind$;

create function ah_core.operation_state(p_actor uuid,p_base text,p_live text)
returns jsonb language plpgsql stable security definer set search_path='' as $state$
declare c jsonb:=public._ah_context(); pair ah_core.operation_pairs; allowed boolean;
begin
  if p_actor is distinct from auth.uid() or p_base is distinct from (c->>'garage') or p_base like 'live-%' then
    raise exception 'AH_OPERATION_SCOPE' using errcode='42501';end if;
  select * into pair from ah_core.operation_pairs where base=p_base;
  if not found and p_live is null then return jsonb_build_object('mode','standard','base',p_base);end if;
  allowed:=coalesce(pair.owner_id=p_actor and (c->>'admin')::boolean and
    exists(select from public.profile p where id=p_actor and aktiv is true and garage_id::text=p_base),false);
  if p_live is null then
    return jsonb_build_object('mode','test','base',p_base,'allowed',allowed,
      'live',case when allowed then pair.live end,'configured',allowed and pair.configured_at is not null);
  end if;
  if not allowed or pair.live is distinct from p_live or pair.configured_at is null then
    raise exception 'AH_OPERATION_SCOPE' using errcode='42501';end if;
  return jsonb_build_object('mode','live','base',p_base,'allowed',true,'live',pair.live,'configured',true,'settings',pair.settings);
end $state$;
create function public.ah_operation_state(p_actor uuid,p_base text,p_live text default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  select ah_core.operation_state(p_actor,p_base,p_live)
$$;

-- Wie im Browser nur die einzelnen freigegebenen Felder annehmen. Insbesondere dürfen
-- Freitexte keine verschachtelten Daten aufnehmen und Vorlagen keine Vorgänge enthalten.
create function ah_core.operation_text(v jsonb,lim integer,generic boolean)
returns boolean language sql immutable security invoker set search_path='' as $text$
  select coalesce(jsonb_typeof(v)='string' and length(s) between 1 and lim
    and s !~ '^\s|\s$'
    and s !~* '[\x01-\x08\x0b\x0c\x0e-\x1f<>]|(javascript|data|vbscript):|sk-(ant|proj)-'
    and (not generic or s !~* '@|https?://|(\d[\s.-]?){7}|(CH|LI)\s*\d\d\s*\d{4}|\y[A-HJ-NPR-Z0-9]{17}\y|\y(kunde|auftrag|rechnung|fahrzeug|personal)(nr|nummer|id)\y'),false)
  from (select v#>>'{}' as s) src
$text$;
revoke all on function ah_core.operation_text(jsonb,integer,boolean) from public,anon,authenticated;

create function ah_core.operation_options(p jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $options$
declare
  section text; k text; v jsonb; txt text; item jsonb; point jsonb;
  days text[]:=array['1','2','3','4','5','6'];
  widgets text[]:=array['orders','calls','work','week','waiting','cash','bday','list','approvals'];
  ids text[]; view_data jsonb:=p->'layout';
begin
  foreach section in array array['g','f'] loop
    if p->section='{}'::jsonb then return false;end if;
    for k,v in select key,value from jsonb_each(p->section) loop
      if k in ('name','strasse','plz','ort','telefon','email','uid')
         or (section='g' and k in ('claim','tagline','web'))
         or (section='f' and k in ('rechtsform','nr','website')) then
        if not ah_core.operation_text(v,200,false)
          or (k='uid' and (v#>>'{}') !~* '^CHE-\d{3}\.\d{3}\.\d{3}(\s+(MWST|HR|TVA|IVA))?$') then return false;end if;
      elsif section='g' and k='logo' then
        txt:=v#>>'{}';
        if jsonb_typeof(v)<>'string' or length(txt)>905000 or length(split_part(txt,',',2))%4<>0
          or txt !~ '^data:image/(jpe?g|png|gif|webp);base64,[A-Za-z0-9+/]{18,}={0,2}$'
          or txt !~ '^data:image/(jpe?g;base64,/9j/|png;base64,iVBORw0KGgo|gif;base64,R0lGOD[ld]h|webp;base64,UklGR.{6}XRUJQ)' then return false;end if;
      elsif section='g' and k='zahlungsbedingungen' then
        if not ah_core.operation_text(v,1200,true) then return false;end if;
      elsif section='g' and k='zahlungsfrist' then
        if jsonb_typeof(v)<>'string' or (v#>>'{}') !~ '^\d{1,3}$' then return false;end if;
      elsif section='g' and k='mwstPflichtig' then
        if jsonb_typeof(v)<>'boolean' then return false;end if;
      elsif section='g' and k='stundenansatz' then
        if jsonb_typeof(v)<>'number' or v<='0'::jsonb or v>'99999'::jsonb then return false;end if;
      elsif (section='g' and k='mwstSatz') or (section='f' and k='mwst_satz') then
        if jsonb_typeof(v)<>'number' or v not between '0'::jsonb and '100'::jsonb then return false;end if;
      elsif section='f' and k in ('zahlungsfrist_tage','mahnung1_frist_tage','mahnung2_frist_tage','mahnung3_frist_tage') then
        if jsonb_typeof(v)<>'number' or v not between '0'::jsonb and '3650'::jsonb then return false;end if;
        if v::numeric<>trunc(v::numeric) then return false;end if;
      elsif section='f' and k in ('mahnung1_gebuehr','mahnung2_gebuehr','mahnung3_gebuehr') then
        if jsonb_typeof(v)<>'number' or v not between '0'::jsonb and '99999'::jsonb then return false;end if;
      else return false;
      end if;
    end loop;
  end loop;

  if p?'hours' then
    item:=p->'hours';
    if item-'tage'<>'{}'::jsonb or jsonb_typeof(item->'tage') is distinct from 'object' then return false;end if;
    v:=item->'tage';
    if v-days<>'{}'::jsonb or not (v ?& days)
      or exists(select from jsonb_each(v) e where jsonb_typeof(e.value)<>'number'
          or e.value not between '0'::jsonb and '12'::jsonb) then return false;end if;
  end if;

  if (p?'owner')<>(p?'layout' or p?'theme') then return false;end if;
  if p?'layout' then
    if view_data-array['order','off','sizes']<>'{}'::jsonb
      or jsonb_typeof(view_data->'order') is distinct from 'array'
      or jsonb_typeof(view_data->'off') is distinct from 'array'
      or jsonb_typeof(view_data->'sizes') is distinct from 'object' then return false;end if;
    if jsonb_array_length(view_data->'order') not between 1 and 9 or jsonb_array_length(view_data->'off')>9 then return false;end if;
    ids:=array(select distinct value from jsonb_array_elements_text(view_data->'order'));
    if not (ids <@ widgets) or cardinality(ids)<>jsonb_array_length(view_data->'order')
      or (view_data->'sizes')-ids<>'{}'::jsonb or not ((view_data->'sizes') ?& ids)
      or exists(select from jsonb_each_text(view_data->'sizes') e where coalesce(e.value,'') not in ('small','medium','full'))
      or view_data->'off'<>coalesce((select jsonb_agg(e.value order by e.n)
        from jsonb_array_elements_text(view_data->'order') with ordinality e(value,n)
        where (view_data->'off') ? e.value),'[]'::jsonb) then return false;end if;
  end if;

  for item in select value from jsonb_array_elements(p->'materials') loop
    if jsonb_typeof(item)<>'object' then return false;end if;
    if item-array['bezeichnung','preis']<>'{}'::jsonb or not ah_core.operation_text(item->'bezeichnung',180,true)
      or jsonb_typeof(item->'preis') is distinct from 'number'
      or item->'preis' not between '0'::jsonb and '9999999'::jsonb then return false;end if;
  end loop;
  for item in select value from jsonb_array_elements(p->'templates') loop
    if jsonb_typeof(item)<>'object' then return false;end if;
    if item-array['name','beschreibung','punkte']<>'{}'::jsonb or not ah_core.operation_text(item->'name',160,true)
      or ((item->'beschreibung') is distinct from '""'::jsonb and not ah_core.operation_text(item->'beschreibung',1000,true))
      or jsonb_typeof(item->'punkte') is distinct from 'array' then return false;end if;
    if jsonb_array_length(item->'punkte')>250 then return false;end if;
    for point in select value from jsonb_array_elements(item->'punkte') loop
      if jsonb_typeof(point)<>'object' then return false;end if;
      if point-'text'<>'{}'::jsonb or not ah_core.operation_text(point->'text',500,true) then return false;end if;
    end loop;
  end loop;
  if exists(select from jsonb_array_elements(p->'templates') group by normalize(lower(value->>'name')) having count(*)>1)
    or exists(select from jsonb_array_elements(p->'materials') group by normalize(lower(value->>'bezeichnung')) having count(*)>1)
    then return false;end if;
  return true;
end $options$;
revoke all on function ah_core.operation_options(jsonb) from public,anon,authenticated;

-- Auswahl einmalig speichern, keine Übernahme beliebiger Tabellen, Kennungen oder Nummernkreise.
create function ah_core.operation_start(p_actor uuid,p_base text,p_live text,p_settings jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $start$
declare st jsonb:=ah_core.operation_state(p_actor,p_base,null);
begin
  if st->>'mode'<>'test' or (st->>'allowed')::boolean is not true or p_live is distinct from st->>'live'
    then raise exception 'AH_OPERATION_SCOPE' using errcode='42501';end if;
  if jsonb_typeof(p_settings) is distinct from 'object' or octet_length(p_settings::text)>1048576
    or p_settings-array['g','f','materials','templates','hours','layout','theme','owner']<>'{}'::jsonb
    or (p_settings?'owner' and p_settings->>'owner' is distinct from p_actor::text)
    or (p_settings?'theme' and p_settings->>'theme' not in ('light','dark'))
    or exists(select from jsonb_each(p_settings) e where
          (e.key in ('g','f','hours','layout') and jsonb_typeof(e.value)<>'object') or
          (e.key in ('templates','materials') and jsonb_typeof(e.value)<>'array') or
          (e.key in ('theme','owner') and jsonb_typeof(e.value)<>'string'))
    then raise exception 'AH_OPERATION_SETTINGS' using errcode='22023';end if;
  if not ah_core.operation_options(p_settings) then raise exception 'AH_OPERATION_SETTINGS' using errcode='22023';end if;
  update ah_core.operation_pairs set configured_at=clock_timestamp(),settings=p_settings
    where base=p_base and live=p_live and owner_id=p_actor and configured_at is null;
  if not found then raise exception 'AH_OPERATION_CONFIGURED';end if;
  return ah_core.operation_state(p_actor,p_base,p_live);
end $start$;
create function public.ah_operation_start(p_actor uuid,p_base text,p_live text,p_settings jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select ah_core.operation_start(p_actor,p_base,p_live,p_settings)
$$;
revoke all on function ah_core.operation_state(uuid,text,text),ah_core.operation_bind(text,uuid),
  ah_core.operation_start(uuid,text,text,jsonb),public.ah_operation_state(uuid,text,text),
  public.ah_operation_start(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function ah_core.operation_state(uuid,text,text),ah_core.operation_bind(text,uuid),
  ah_core.operation_start(uuid,text,text,jsonb),public.ah_operation_state(uuid,text,text),
  public.ah_operation_start(uuid,text,text,jsonb) to authenticated;

-- Die Buchungsfreigabe und der Archivexport prüfen zusätzlich den Login des Inhabers.
-- Nur dieser gehört auch zur zweiten Garage. Bestehende Abfragen bleiben für andere Profile identisch.
do $profiles$
declare fn regprocedure; def text;
begin
  foreach fn in array array['ah_billing.archive_base()'::regprocedure,'ah_approvals.book_customer(text,text)'::regprocedure] loop
    def:=pg_get_functiondef(fn);
    if strpos(def,'p.garage_id::text=g')=0 then raise exception 'AH_OPERATION_PROFILE_CHECK';end if;
    execute replace(def,'p.garage_id::text=g',
      '(p.garage_id::text=g or (p.rolle=''admin'' and p.aktiv is true and exists(select from ah_core.operation_pairs op where op.base=p.garage_id::text and op.live=g and op.owner_id=p.id and op.configured_at is not null)))');
  end loop;
end $profiles$;

-- Der aufrufende Benutzer behält seine Rechte. Nur fest benannte Fachfunktionen sind zugelassen.
-- Der Kontext gilt höchstens für die Transaktion. Bei Erfolg setzen wir ihn direkt
-- zurück, bei einem Fehler nimmt PostgreSQL die gesamte Anweisung zurück.
create function public.ah_operation_rpc(p_garage text,p_actor uuid,p_rpc text,p_args jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $operation$
declare previous_scope text:=coalesce(current_setting('autohelfer.live',true),''); answer jsonb;
begin
  if jsonb_typeof(p_args) is distinct from 'object' then
    raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
  end if;
  perform ah_core.operation_bind(p_garage,p_actor);
  if nullif(p_garage,'') is null or p_actor is null or auth.uid() is distinct from p_actor
     or current_setting('autohelfer.live',true) is distinct from p_garage then
    raise exception 'AH_OPERATION_SCOPE' using errcode='42501';
  end if;
  -- Fehlende Parameter behalten ihre Standardwerte, explizites null bleibt SQL NULL.
  case p_rpc
    when 'ah_workshop_snapshot' then
      if p_args <> '{}'::jsonb then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_workshop_snapshot();
    when 'ah_workshop_command_status' then
      if p_args - array['p_request_id'] <> '{}'::jsonb
         or not (p_args ?& array['p_request_id']) then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_workshop_command_status(
        p_request_id => (p_args->>'p_request_id')::uuid);
    when 'ah_workshop_import' then
      if p_args - array['p_data','p_request_id'] <> '{}'::jsonb
         or not (p_args ?& array['p_data','p_request_id']) then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_workshop_import(
        p_data => nullif(p_args->'p_data','null'::jsonb),
        p_request_id => (p_args->>'p_request_id')::uuid);
    when 'ah_workshop_reserve_ids' then
      if p_args - array['p_request_id','p_size'] <> '{}'::jsonb
         or not (p_args ?& array['p_request_id']) then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_workshop_reserve_ids(
        p_request_id => (p_args->>'p_request_id')::uuid,
        p_size => case when p_args ? 'p_size' then (p_args->>'p_size')::integer else 16::integer end);
    when 'ah_workshop_patch' then
      if p_args - array['p_operations','p_request_id'] <> '{}'::jsonb
         or not (p_args ?& array['p_operations','p_request_id']) then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_workshop_patch(
        p_operations => nullif(p_args->'p_operations','null'::jsonb),
        p_request_id => (p_args->>'p_request_id')::uuid);
    when 'ah_workshop_time' then
      if p_args - array['p_action','p_order_id','p_request_id','p_mechanic_name','p_reason','p_minutes','p_session_id'] <> '{}'::jsonb
         or not (p_args ?& array['p_action','p_order_id','p_request_id']) then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_workshop_time(
        p_action => p_args->>'p_action',
        p_order_id => (p_args->>'p_order_id')::bigint,
        p_request_id => (p_args->>'p_request_id')::uuid,
        p_mechanic_name => p_args->>'p_mechanic_name',
        p_reason => p_args->>'p_reason',
        p_minutes => (p_args->>'p_minutes')::integer,
        p_session_id => (p_args->>'p_session_id')::uuid);
    when 'ah_workshop_reassign' then
      if p_args - array['p_order_id','p_from','p_to','p_day','p_revision','p_request_id','p_capacity_revision'] <> '{}'::jsonb
         or not (p_args ?& array['p_order_id','p_from','p_to','p_day','p_revision','p_request_id']) then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_workshop_reassign(
        p_order_id => (p_args->>'p_order_id')::bigint,
        p_from => p_args->>'p_from',
        p_to => p_args->>'p_to',
        p_day => p_args->>'p_day',
        p_revision => (p_args->>'p_revision')::bigint,
        p_request_id => (p_args->>'p_request_id')::uuid,
        p_capacity_revision => case when p_args ? 'p_capacity_revision' then (p_args->>'p_capacity_revision')::bigint else 0::bigint end);
    when 'ah_workshop_tire_change' then
      if p_args - array['p_order_id','p_data','p_request_id'] <> '{}'::jsonb
         or not (p_args ?& array['p_order_id']) then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_workshop_tire_change(
        p_order_id => (p_args->>'p_order_id')::bigint,
        p_data => nullif(p_args->'p_data','null'::jsonb),
        p_request_id => (p_args->>'p_request_id')::uuid);
    when 'ah_vehicle_intake' then
      if p_args - array['p_job','p_data','p_request'] <> '{}'::jsonb
         or not (p_args ?& array['p_job']) then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_vehicle_intake(
        p_job => (p_args->>'p_job')::bigint,
        p_data => nullif(p_args->'p_data','null'::jsonb),
        p_request => (p_args->>'p_request')::uuid);
    when 'ah_shared' then
      if p_args - array['p_seen','p_area','p_rev','p_value','p_job','p_request'] <> '{}'::jsonb then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_shared(
        p_seen => case when p_args ? 'p_seen' then nullif(p_args->'p_seen','null'::jsonb) else '{}'::jsonb end,
        p_area => p_args->>'p_area',
        p_rev => (p_args->>'p_rev')::bigint,
        p_value => nullif(p_args->'p_value','null'::jsonb),
        p_job => nullif(p_args->'p_job','null'::jsonb),
        p_request => (p_args->>'p_request')::uuid);
    when 'ah_sales_read' then
      if p_args - array['p_key'] <> '{}'::jsonb then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_sales_read(
        p_key => p_args->>'p_key');
    when 'ah_sales_save' then
      if p_args - array['p_key','p_rev','p_data'] <> '{}'::jsonb
         or not (p_args ?& array['p_key','p_rev','p_data']) then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_sales_save(
        p_key => p_args->>'p_key',
        p_rev => (p_args->>'p_rev')::integer,
        p_data => nullif(p_args->'p_data','null'::jsonb));
    when 'ah_invoice_state' then
      if p_args - array['p_revision'] <> '{}'::jsonb then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_invoice_state(
        p_revision => case when p_args ? 'p_revision' then (p_args->>'p_revision')::bigint else -1::bigint end);
    when 'ah_invoice_commit' then
      if p_args - array['p_request_id','p_payload'] <> '{}'::jsonb
         or not (p_args ?& array['p_request_id','p_payload']) then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_invoice_commit(
        p_request_id => (p_args->>'p_request_id')::uuid,
        p_payload => nullif(p_args->'p_payload','null'::jsonb));
    when 'ah_camt_reconcile' then
      if p_args - array['p_entries','p_since'] <> '{}'::jsonb
         or not (p_args ?& array['p_entries']) then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_camt_reconcile(
        p_entries => nullif(p_args->'p_entries','null'::jsonb),
        p_since => case when p_args ? 'p_since' then (p_args->>'p_since')::bigint else -1::bigint end);
    when 'ah_cost_sheet' then
      if p_args - array['p_job','p_revision','p_values'] <> '{}'::jsonb then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_cost_sheet(
        p_job => (p_args->>'p_job')::bigint,
        p_revision => case when p_args ? 'p_revision' then (p_args->>'p_revision')::integer else 0::integer end,
        p_values => nullif(p_args->'p_values','null'::jsonb));
    when 'ah_approval_manage' then
      if p_args - array['p_action','p_job','p_data'] <> '{}'::jsonb
         or not (p_args ?& array['p_action','p_job']) then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_approval_manage(
        p_action => p_args->>'p_action',
        p_job => (p_args->>'p_job')::bigint,
        p_data => case when p_args ? 'p_data' then nullif(p_args->'p_data','null'::jsonb) else '{}'::jsonb end);
    when 'ah_book_manage' then
      if p_args - array['p_action','p_job','p_data'] <> '{}'::jsonb
         or not (p_args ?& array['p_action','p_job']) then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_book_manage(
        p_action => p_args->>'p_action',
        p_job => (p_args->>'p_job')::bigint,
        p_data => case when p_args ? 'p_data' then nullif(p_args->'p_data','null'::jsonb) else '{}'::jsonb end);
    when 'ah_callbacks' then
      if p_args - array['p_action','p_id','p_rev','p_data'] <> '{}'::jsonb then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_callbacks(
        p_action => case when p_args ? 'p_action' then p_args->>'p_action' else 'list'::text end,
        p_id => (p_args->>'p_id')::uuid,
        p_rev => case when p_args ? 'p_rev' then (p_args->>'p_rev')::integer else 0::integer end,
        p_data => nullif(p_args->'p_data','null'::jsonb));
    when 'ah_callbacks_v2' then
      if p_args - array['p_action','p_id','p_rev','p_data'] <> '{}'::jsonb then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_callbacks_v2(
        p_action => case when p_args ? 'p_action' then p_args->>'p_action' else 'list'::text end,
        p_id => (p_args->>'p_id')::uuid,
        p_rev => case when p_args ? 'p_rev' then (p_args->>'p_rev')::integer else 0::integer end,
        p_data => nullif(p_args->'p_data','null'::jsonb));
    when 'ah_dashboard_layout' then
      if p_args - array['p_garage','p_actor','p_rev','p_layout'] <> '{}'::jsonb
         or not (p_args ?& array['p_garage','p_actor','p_rev','p_layout']) then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_dashboard_layout(
        p_garage => p_args->>'p_garage',
        p_actor => (p_args->>'p_actor')::uuid,
        p_rev => (p_args->>'p_rev')::bigint,
        p_layout => nullif(p_args->'p_layout','null'::jsonb));
    when 'ah_fleet_import' then
      if p_args - array['p_rows','p_request'] <> '{}'::jsonb
         or not (p_args ?& array['p_rows','p_request']) then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_fleet_import(
        p_rows => nullif(p_args->'p_rows','null'::jsonb),
        p_request => (p_args->>'p_request')::uuid);
    when 'ah_garage_archive' then
      if p_args <> '{}'::jsonb then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_garage_archive();
    else
      raise exception 'AH_OPERATION_RPC' using errcode='42501';
  end case;
  perform set_config('autohelfer.live',previous_scope,true);
  return answer;
end $operation$;
revoke all on function public.ah_operation_rpc(text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.ah_operation_rpc(text,uuid,text,jsonb) to authenticated;
commit;
