begin;
-- Eigene Revision für Firma und Garage. Kein automatischer Import von Gerätedaten.
create table ah_core.garage_settings (
  garage text primary key references public.ah_workshops(garage_id),
  rev bigint not null check (rev>0),
  data jsonb not null check (jsonb_typeof(data)='object' and octet_length(data::text)<=32768)
);
-- Die Historie speichert nur die geänderten Feldnamen, nie frühere Kontodaten.
create table ah_core.garage_settings_history (
  garage text not null references ah_core.garage_settings(garage),
  rev bigint not null check (rev>0),
  actor uuid not null,
  actor_name text not null,
  changed_at timestamptz not null default clock_timestamp(),
  fields text[] not null check (cardinality(fields)>0),
  primary key (garage,rev)
);
alter table ah_core.garage_settings enable row level security;
alter table ah_core.garage_settings_history enable row level security;
create policy garage_settings_private on ah_core.garage_settings as restrictive
  for all to anon,authenticated using(false) with check(false);
create policy garage_settings_history_private on ah_core.garage_settings_history as restrictive
  for all to anon,authenticated using(false) with check(false);
revoke all on ah_core.garage_settings,ah_core.garage_settings_history from public,anon,authenticated;

-- Realtime hat keinen je Browserfenster gesetzten Betriebskontext. Pro berechtigtem
-- Admin und Betriebsart nur einen Weckruf senden, niemals Inhalte oder Versionsstände.
create table public.ah_settings_signals (
  actor uuid not null,
  live boolean not null,
  primary key(actor,live)
);
alter table public.ah_settings_signals enable row level security;
revoke all on public.ah_settings_signals from public,anon,authenticated;
grant select on public.ah_settings_signals to authenticated;
create policy settings_signal_self on public.ah_settings_signals for select to authenticated
  using (actor=(select auth.uid()) and exists(
    select from public.profile where id=(select auth.uid()) and aktiv is true and rolle='admin'
  ));
do $$ begin
  if exists(select from pg_publication where pubname='supabase_realtime' and not puballtables) then
    alter publication supabase_realtime add table public.ah_settings_signals;
  end if;
end $$;

-- Kontoprüfung analog zur Eingabemaske. Leere Konten sind bei der Einrichtung zulässig.
create function ah_core.settings_iban(raw text,qr boolean) returns boolean
language plpgsql immutable strict security invoker set search_path='' as $iban$
declare
  account text:=upper(regexp_replace(raw,'\s+','','g'));
  digits text:='';
  c text;
begin
  if raw='' then return true; end if;
  if account !~ '^(CH|LI)[0-9]{7}[0-9A-Z]{12}$' then return false; end if;
  if qr and substr(account,5,5)::int not between 30000 and 31999 then return false; end if;
  foreach c in array string_to_array(substr(account,5)||left(account,4),null) loop
    digits:=digits||case when c between '0' and '9' then c else (ascii(c)-55)::text end;
  end loop;
  return mod(digits::numeric,97)=1;
end $iban$;
revoke all on function ah_core.settings_iban(text,boolean) from public,anon,authenticated;

-- Nur vollständige, ausdrücklich zugelassene Abschnitte. Nie API-Schlüssel,
-- Logos, Kunden, Aufträge oder sonstige zusätzliche Gerätewerte speichern.
create function ah_core.settings_valid(change_set jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $valid$
declare
  common constant text[]:=array['name','strasse','plz','ort','uid','telefon','email','iban'];
  company constant text[]:=common||array['rechtsform','nr','qr_iban','bank','website','mwst_satz','zahlungsfrist_tage',
    'mahnung1_frist_tage','mahnung2_frist_tage','mahnung3_frist_tage','mahnung1_gebuehr','mahnung2_gebuehr','mahnung3_gebuehr'];
  header constant text[]:=common||array['claim','tagline','web','zahlungsbedingungen','zahlungsfrist','stundenansatz','mwstPflichtig','mwstSatz'];
  section text; obj jsonb; keys text[]; k text; v jsonb; s text; n numeric;
begin
  if jsonb_typeof(change_set) is distinct from 'object' or octet_length(change_set::text)>32768 then return false; end if;
  if change_set='{}'::jsonb or change_set-array['f','g']<>'{}'::jsonb then return false; end if;
  for section,obj in select key,value from jsonb_each(change_set) loop
    keys:=case when section='f' then company else header end;
    if jsonb_typeof(obj)<>'object' then return false; end if;
    if not (obj ?& keys) or obj-keys<>'{}'::jsonb then return false; end if;
    for k,v in select key,value from jsonb_each(obj) loop
      if k='mwstPflichtig' then
        if jsonb_typeof(v)<>'boolean' then return false; end if;
      elsif k in ('mwst_satz','mwstSatz','zahlungsfrist_tage','stundenansatz') or k like 'mahnung%' then
        if jsonb_typeof(v)<>'number' then return false; end if;
        n:=v::numeric;
        if n<0 or n>99999 or round(n,2)<>n
           or (k in ('mwst_satz','mwstSatz') and n>100)
           or (k='stundenansatz' and n=0)
           or (k='zahlungsfrist_tage' and (n not between 1 and 365 or trunc(n)<>n))
           or (k like 'mahnung%frist_tage' and (n>3650 or trunc(n)<>n)) then return false; end if;
      else
        if jsonb_typeof(v)<>'string' then return false; end if;
        s:=v#>>'{}';
        if s<>'' and (not ah_core.operation_text(v,case when k='zahlungsbedingungen' then 1200 else 200 end,false)
            or (k<>'zahlungsbedingungen' and s ~ '[[:cntrl:]]')) then return false; end if;
        if (k='name' and s='') or (k='rechtsform' and s<>'')
           or (k='zahlungsfrist' and s !~ '^([1-9]|[1-8][0-9]|90)$')
           or (k='uid' and s<>'' and s !~* '^CHE-\d{3}\.\d{3}\.\d{3}(\s+(MWST|HR|TVA|IVA))?$')
           or (k in ('website','web') and s ~ ':' and s !~* '^https?://')
           or (k in ('iban','qr_iban') and not ah_core.settings_iban(s,k='qr_iban')) then return false; end if;
      end if;
    end loop;
  end loop;
  return true;
end $valid$;
revoke all on function ah_core.settings_valid(jsonb) from public,anon,authenticated;

create function ah_core.ah_garage_settings(p_garage text,p_actor uuid,p_rev bigint,p_change jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $settings$
declare
  previous_scope text:=coalesce(current_setting('autohelfer.live',true),'');
  ctx jsonb; version bigint; current_data jsonb; changed text[]; history jsonb;
begin
  if p_actor is null or p_actor is distinct from auth.uid() or nullif(p_garage,'') is null
     or (previous_scope<>'' and previous_scope<>p_garage) then
    raise exception 'AH_SETTINGS_DENIED' using errcode='42501';
  end if;
  -- Dieselbe Inhaberprüfung wie für den Werkstattbestand. Den Kontext bereits
  -- nach der Prüfung zurücksetzen. Bei einem Fehler rollt die Anweisung zurück.
  if p_garage like 'live-%' then
    perform ah_core.operation_bind(p_garage,p_actor);
  end if;
  ctx:=public._ah_context();
  if p_garage like 'live-%' then
    perform set_config('autohelfer.live',previous_scope,true);
  end if;
  if ctx->>'garage' is distinct from p_garage or (ctx->>'admin')::boolean is not true
     or not exists(select from public.profile where id=p_actor and aktiv is true) then
    raise exception 'AH_SETTINGS_DENIED' using errcode='42501';
  end if;
  if p_change is not null then
    -- Auch die allererste Speicherung serialisieren, wenn noch keine Zeile besteht.
    perform pg_advisory_xact_lock(hashtextextended(p_garage,52));
  end if;
  select rev,data into version,current_data from ah_core.garage_settings where garage=p_garage;
  version:=coalesce(version,0);
  current_data:=coalesce(current_data,'{}'::jsonb);
  if p_change is not null then
    if p_rev is distinct from version then raise exception 'AH_SETTINGS_CONFLICT'; end if;
    if not ah_core.settings_valid(p_change) then raise exception 'AH_SETTINGS_INVALID' using errcode='22023'; end if;
    select array_agg(s.key||'.'||f.key order by s.key,f.key) into changed
      from jsonb_each(p_change) s cross join lateral jsonb_each(s.value) f
      where current_data->s.key->f.key is distinct from f.value;
    if changed is not null then
      version:=version+1;
      current_data:=current_data||p_change;
      insert into ah_core.garage_settings(garage,rev,data) values(p_garage,version,current_data)
        on conflict(garage) do update set rev=excluded.rev,data=excluded.data;
      insert into ah_core.garage_settings_history(garage,rev,actor,actor_name,fields)
        values(p_garage,version,p_actor,coalesce(nullif(left(ctx->>'name',200),''),'Administration'),changed);
      -- Nur das bereits geprüfte Inhaberkonto empfängt Signale des Echtbetriebs.
      insert into public.ah_settings_signals(actor,live)
        select id,p_garage like 'live-%' from public.profile
        where aktiv is true and rolle='admin' and
          (case when p_garage like 'live-%' then id=p_actor else garage_id::text=p_garage end)
        order by id
      on conflict(actor,live) do update set live=excluded.live;
    end if;
  elsif p_rev=version then
    return jsonb_build_object('garage',p_garage,'rev',version);
  end if;
  select jsonb_agg(to_jsonb(h) order by h.rev desc) into history from (
    select rev,actor_name as actor,changed_at as "at",fields
      from ah_core.garage_settings_history where garage=p_garage and rev<=version
      order by rev desc limit 10
  ) h;
  return jsonb_build_object('garage',p_garage,'rev',version,'data',current_data,'history',coalesce(history,'[]'::jsonb));
end $settings$;

create function public.ah_garage_settings(p_garage text,p_actor uuid,p_rev bigint,p_change jsonb default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select ah_core.ah_garage_settings(p_garage,p_actor,p_rev,p_change)
$$;
revoke all on function public.ah_garage_settings(text,uuid,bigint,jsonb),
  ah_core.ah_garage_settings(text,uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.ah_garage_settings(text,uuid,bigint,jsonb),
  ah_core.ah_garage_settings(text,uuid,bigint,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
