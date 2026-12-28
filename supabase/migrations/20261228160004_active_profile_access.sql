-- Aktuelle Serverberechtigung, keine Rollen aus Benutzermetadaten.
begin;
set local lock_timeout = '4s';

-- Kein Zugriff für die API-Rollen auf auth.sessions oder auf dieses Hilfsobjekt.
create function ah_core.current_login() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce((auth.jwt()->>'is_anonymous')='false' or not (auth.jwt() ? 'is_anonymous'),false)
    and exists (select from auth.sessions s
      where s.user_id=auth.uid() and s.id=nullif(auth.jwt()->>'session_id','')::uuid
        and (s.not_after is null or s.not_after>statement_timestamp()))
$$;
revoke all on function ah_core.current_login() from public,anon,authenticated;

-- Bestehende RLS-Regeln bleiben an den bisherigen Funktions-IDs gebunden.
create or replace function ah_core.meine_rolle() returns text
language sql stable security definer set search_path='' as $$
  select rolle from public.profile where id=auth.uid() and aktiv is true
    and rolle in ('admin','mechaniker') and ah_core.current_login()
$$;
create or replace function ah_core.meine_garage_id() returns uuid
language sql stable security definer set search_path='' as $$
  select garage_id from public.profile where id=auth.uid() and aktiv is true
    and rolle in ('admin','mechaniker') and ah_core.current_login()
$$;
revoke all on function ah_core.meine_rolle(),ah_core.meine_garage_id() from public,anon,authenticated;
grant execute on function ah_core.meine_rolle(),ah_core.meine_garage_id() to authenticated;

-- Aktives Pilotprofil ohne Garage darf weiterhin die bestätigte Einladung annehmen.
create policy ah_profile_current on public.profile as restrictive for all to authenticated
  using (id=(select auth.uid()) and aktiv is true and (select ah_core.meine_rolle()) is not null)
  with check (id=(select auth.uid()) and aktiv is true and (select ah_core.meine_rolle()) is not null);
create policy ah_workshop_sessions_current on public.ah_workshop_sessions as restrictive for select to authenticated
  using ((select ah_core.meine_rolle())='admin');

-- Die Clients verwenden die RPCs. Nur Revision und Garagenschlüssel bleiben direkt lesbar.
revoke insert on public.profile,public.garagen from authenticated;
revoke select on public.ah_workshops from public,authenticated,anon;
grant select(garage_id,revision) on public.ah_workshops to authenticated;
do $legacy$
declare tab text;
begin
  foreach tab in array array['profile','kunden','fahrzeuge','mechaniker','auftraege','rechnungen','reifenlager',
    'garagen','ah_workshops','ah_workshop_revisions','ah_workshop_sessions','ah_settings_signals','ah_workshop_requests'] loop
    if to_regclass('public.'||tab) is null then continue; end if;
    execute format('revoke all on public.%I from public, anon',tab);
    execute format('revoke truncate, references, trigger on public.%I from authenticated',tab);
    -- Nur die früheren Stammtabellen. Zugeordnete Arbeit bleibt über die Werkstatt-API verfügbar.
    if tab in ('kunden','fahrzeuge','mechaniker','auftraege','rechnungen','reifenlager') then
      execute format('create policy ah_legacy_admin on public.%I as restrictive for all to authenticated
        using ((select ah_core.meine_rolle())=''admin'' and garage_id=(select ah_core.meine_garage_id()))
        with check ((select ah_core.meine_rolle())=''admin'' and garage_id=(select ah_core.meine_garage_id()))',tab);
    end if;
  end loop;
end $legacy$;

-- Ein Widerruf beendet alle Sitzungen dieses Kontos. Der FK von auth.refresh_tokens
-- auf auth.sessions löscht die zugehörigen Erneuerungen, auch auf weiteren Geräten.
do $preflight$
begin
  if not exists (select from pg_constraint where conrelid='auth.refresh_tokens'::regclass
    and confrelid='auth.sessions'::regclass and contype='f' and confdeltype='c')
    then raise exception 'AH_SESSION_CASCADE_REQUIRED';end if;
end $preflight$;
create function ah_core.end_profile_sessions() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- Eine erstmalige Zuordnung des bisher garagenlosen aktiven Pilotprofils
  -- durch pilot_accept behält die gerade bestätigte Anmeldung.
  if tg_op='UPDATE' then
    if new.aktiv is not distinct from old.aktiv and new.rolle is not distinct from old.rolle
       and (new.garage_id is not distinct from old.garage_id or (
         old.garage_id is null and old.id=auth.uid() and old.aktiv is true and old.rolle='admin'
         and exists(select from ah_billing.pilots i where i.owner_id=old.id and i.tenant=new.garage_id
           and i.used>=transaction_timestamp() and i.cancelled is null)))
       and new.id is not distinct from old.id then return new;end if;
  end if;
  delete from auth.sessions where user_id=old.id;
  delete from auth.refresh_tokens where user_id=old.id::text and session_id is null;
  return null;
end $$;
revoke all on function ah_core.end_profile_sessions() from public,anon,authenticated;
create trigger ah_profile_sessions after update of id,aktiv,rolle,garage_id or delete on public.profile
  for each row execute function ah_core.end_profile_sessions();
delete from auth.sessions s using public.profile p where s.user_id=p.id and p.aktiv is not true;
delete from auth.refresh_tokens t using public.profile p
 where t.session_id is null and t.user_id=p.id::text and p.aktiv is not true;

-- Nur die zusätzliche Prüfung vor dem vorhandenen Betriebsartentscheid einsetzen.
do $scope$
declare def text:=pg_get_functiondef('ah_core.operation_context()'::regprocedure);
  needle constant text:='select to_jsonb(profile) into p from public.profile where id=auth.uid();';
begin
  if position(needle in def)=0 then raise exception 'AH_CONTEXT_BASE_CHANGED';end if;
  execute replace(def,needle,
    'select to_jsonb(profile) into p from public.profile where id=auth.uid() and aktiv is true and ah_core.current_login();');
end $scope$;

-- Öffentliche Links bleiben an eine berechtigte ausstellende Person gebunden.
create function ah_core.current_issuer(actor uuid,scope text) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select from public.profile p where p.id=actor and p.aktiv is true and p.rolle='admin'
    and (p.garage_id::text=scope or exists(select from ah_core.operation_pairs o
      where o.base=p.garage_id::text and o.live=scope and o.owner_id=p.id and o.configured_at is not null)))
$$;
revoke all on function ah_core.current_issuer(uuid,text) from public,anon,authenticated;
do $links$
declare target regprocedure; needle text; replacement text; def text;
begin
  for target,needle,replacement in values
    ('ah_approvals.customer(text,text)'::regprocedure,'or req.revoked is not null',
      'or not ah_core.current_issuer(req.actor,req.garage) or req.revoked is not null'),
    ('ah_approvals.book_customer(text,text)'::regprocedure,'coalesce(to_jsonb(p)->>''aktiv'',''true'')<>''false''',
      'p.aktiv is true'),
    ('ah_registration.check_invitation(text)'::regprocedure,'and p.used is null',
      'and ah_core.current_issuer(p.issuer,p.sponsor) and p.used is null'),
    ('ah_billing.pilot_accept(text,jsonb)'::regprocedure,'and p.used is null',
      'and ah_core.current_login() and ah_core.current_issuer(p.issuer,p.sponsor) and p.used is null'),
    ('ah_contacts.manage(text,uuid,bigint,jsonb,uuid)'::regprocedure,'pr.aktiv is not false','pr.aktiv is true')
  loop
    def:=pg_get_functiondef(target);
    if position(needle in def)=0 then raise exception 'AH_LINK_BASE_CHANGED %',target;end if;
    execute replace(def,needle,replacement);
  end loop;
end $links$;

-- Der dokumentierte Schlüssel ist der Name in der eigenen Garage. Ist eine
-- Personalnummer gespeichert, muss auch sie zur eindeutigen Zuteilung passen.
create function ah_core.staff_record(d jsonb, who text) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select jsonb_agg(m)->0 from jsonb_array_elements(d->'mitarbeiter') m
    where lower(btrim(concat_ws(' ',m->>'vorname',m->>'nachname')))=lower(nullif(btrim(who),''))
      and m->>'geloescht' is distinct from 'true' and m->>'aktiv' is distinct from 'false'
      and m->>'status' is distinct from 'inaktiv'
    having count(*)=1
$$;
create function ah_core.assigned(a jsonb,m jsonb,g text) returns boolean
language sql immutable security invoker set search_path='' as $$
  select coalesce(m is not null and a->>'geloescht' is distinct from 'true'
    and coalesce(a->>'garage_id',g)=g and coalesce(a->>'garageId',g)=g
    and coalesce(m->>'garage_id',g)=g and coalesce(m->>'garageId',g)=g
    and lower(coalesce(nullif(a->>'mechanikerName',''),case when a->>'auftragstyp'='intern'
        and a->>'kundeId' is null and a->>'fahrzeugId' is null then a->>'internMech' end))
      =lower(btrim(concat_ws(' ',m->>'vorname',m->>'nachname')))
    and (a->>'mechanikerId' is null or a->>'mechanikerId'=m->>'id'),false)
$$;
create function ah_core.employed(m jsonb,day text) returns boolean
language sql immutable security invoker set search_path='' as $$
  select exists(select from jsonb_array_elements(
    case when jsonb_typeof(m->'anstellungen')='array' and m->'anstellungen'<>'[]' then m->'anstellungen'
      else jsonb_build_array(m) end) e
    where day between coalesce(nullif(e->>'eintritt',''),'0001-01-01')
                    and coalesce(nullif(e->>'austritt',''),'9999-12-31'))
$$;
create function ah_core.clear_history_link(a jsonb,g text) returns boolean
language sql stable security invoker set search_path='' as $$
  select coalesce(a->>'datum'~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and pg_input_is_valid(a->>'datum','date')
    and a->>'schnellinfo' is distinct from 'true' and a->>'auftragstyp' is distinct from 'intern'
    and a->>'typ' is distinct from 'intern' and (a->>'fahrzeugannahme' is null or (
      a#>'{fahrzeugannahme,job}'=a->'id' and a#>'{fahrzeugannahme,kid}'=a->'kundeId'
      and a#>'{fahrzeugannahme,fid}'=a->'fahrzeugId'
      and coalesce(a#>>'{fahrzeugannahme,garage_id}',g)=g and coalesce(a#>>'{fahrzeugannahme,garageId}',g)=g)),false)
$$;
revoke all on function ah_core.clear_history_link(jsonb,text) from public,anon,authenticated;
-- Nur Stichwörter aus früheren technischen Prüfungen und Befunden freigeben.
create function ah_core.technical_topics(items jsonb,checked boolean,g text) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('text',label,'erledigt',checked) order by label),'[]')
    from (values ('Bremsen','brems'),('Kühlung','kuhlmittel|wasserpumpe|kuhler|kuhlung'),
      ('Klimaanlage','klima'),('Fahrwerk','fahrwerk|stossdampfer|radlager|lenkung'),
      ('Räder','reifen|pneu|radwechsel|rader'),('Batterie','batterie'),('Ölservice','olwechsel|olservice|olfilter'),
      ('Antrieb','antrieb|motor|getriebe|kupplung'),('Beleuchtung','scheinwerfer|beleuchtung|rucklicht'),
      ('Abgasanlage','partikelfilter|abgas|auspuff')) t(label,pattern)
    where exists(select from jsonb_array_elements(case when jsonb_typeof(items)='array' then items else '[]' end) e
      where (not checked or e->'erledigt'='true'::jsonb) and e->>'geloescht' is distinct from 'true'
        and coalesce(e->>'garageId',g)=g and coalesce(e->>'garage_id',g)=g
        and jsonb_typeof(e->'text')='string' and translate(lower(e->>'text'),'äöü','aou')~pattern)
$$;
revoke all on function ah_core.staff_record(jsonb,text),ah_core.assigned(jsonb,jsonb,text),
  ah_core.employed(jsonb,text),ah_core.technical_topics(jsonb,boolean,text) from public,anon,authenticated;

-- Dieselbe Identitätsprüfung gilt für die gesonderten Schreib- und Hinweiswege.
do $assignment$
declare target regprocedure; needle text; replacement text; def text;
begin
  for target,needle,replacement in values
    ('ah_core.ah_workshop_time(text,bigint,uuid,text,text,integer,uuid)'::regprocedure,
      $n$lower(coalesce(a->>'mechanikerName',''))<>lower(c->>'name')$n$,
      'not ah_core.assigned(a,ah_core.staff_record(d,c->>''name''),g)'),
    ('ah_core.ah_workshop_time(text,bigint,uuid,text,text,integer,uuid)'::regprocedure,
      'perform public._ah_mechanic(d,p_reason);',
      $n$perform public._ah_mechanic(d,p_reason);
    if a ? 'mechanikerId' then
      d:=jsonb_set(d,array['auftraege',pos::text,'mechanikerId'],coalesce(ah_core.staff_record(d,p_reason)->'id','null'));
    end if;$n$),
    ('ah_core.ah_workshop_reassign(bigint,text,text,text,bigint,uuid,bigint)'::regprocedure,
      $n$a:=a||jsonb_build_object('mechanikerName',p_to$n$,
      $n$if a ? 'mechanikerId' then a:=a||jsonb_build_object('mechanikerId',m->'id');end if;
  a:=a||jsonb_build_object('mechanikerName',p_to$n$),
    ('ah_core.ah_workshop_tire_change(bigint,jsonb,uuid)'::regprocedure,
      $n$a->>'mechanikerName' is distinct from ctx->>'name'$n$,
      $n$not ah_core.assigned(a-'geloescht',ah_core.staff_record(d,ctx->>'name'),g)$n$),
    ('ah_core.mounted_inspection(bigint,jsonb,uuid)'::regprocedure,
      $n$a->>'mechanikerName' is distinct from ctx->>'name'$n$,
      $n$not ah_core.assigned(a-'geloescht',ah_core.staff_record(d,ctx->>'name'),g)$n$),
    ('ah_vehicles.manage(text,bigint,uuid,bigint,jsonb,uuid)'::regprocedure,
      $n$a->>'mechanikerName' is distinct from c->>'name'$n$,
      $n$not ah_core.assigned(a,(select ah_core.staff_record(document,c->>'name') from public.ah_workshops where garage_id=g),g)$n$)
  loop
    def:=pg_get_functiondef(target);
    if position(needle in def)=0 then raise exception 'AH_ASSIGNMENT_BASE_CHANGED %',target;end if;
    execute replace(def,needle,replacement);
  end loop;
end $assignment$;

-- Alle Werkstattantworten verwenden denselben geschützten Auszug.
alter function public._ah_snapshot(text) rename to _ah_snapshot_source;
revoke all on function public._ah_snapshot_source(text) from public,anon,authenticated;

create function public._ah_snapshot(g text) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
  c jsonb:=public._ah_context();
  result jsonb;
  d jsonb;
  own_name text:=lower(nullif(btrim(c->>'name'),''));
  worker jsonb; today text:=(statement_timestamp() at time zone 'Europe/Zurich')::date::text;
  jobs jsonb;
  cars jsonb;
  people jsonb;
  team jsonb;
begin
  if g is distinct from c->>'garage' then raise exception 'AH_OPERATION_SCOPE' using errcode='42501';end if;
  result:=public._ah_snapshot_source(g);
  if (c->>'admin')::boolean is true or result is null then return result;end if;
  d:=result->'data';
  if own_name is null or (select count(*) from public.profile p where p.garage_id::text=g
     and p.rolle='mechaniker' and p.aktiv is true and lower(btrim(concat_ws(' ',p.vorname,p.nachname)))=own_name)<>1
    then raise exception 'AH_OWN_ORDER_REQUIRED' using errcode='42501';end if;

  -- Für die Werkstattplanung bleiben belegte Zeitfenster ohne Kundenbezug erhalten.
  worker:=ah_core.staff_record(d,own_name);
  with source as (
    select a,n,ah_core.assigned(a,worker,g) as mine,
      jsonb_strip_nulls(jsonb_build_object('nurPlanung',true,'id',a->'id','datum',a->'datum','status',a->'status',
       'ankunft',a->'ankunft','abholung',a->'abholung','abholDatum',a->'abholDatum','geplantH',a->'geplantH',
       'mechanikerName',a->'mechanikerName','internMech',a->'internMech','eingetroffenAm',a->'eingetroffenAm',
       'geloescht',a->'geloescht','zeiterfassung','[]'::jsonb)) as slot
      from jsonb_array_elements(d->'auftraege') with ordinality j(a,n)
  ), active as (
    select distinct a->>'kundeId' kid,a->>'fahrzeugId' fid,a->>'datum' active_day from source where mine
      and a->>'status' in ('geplant','in_arbeit','offen') and ah_core.employed(worker,today)
      and ah_core.employed(worker,a->>'datum') and ah_core.clear_history_link(a,g)
  )
  select coalesce(jsonb_agg(case
    when not mine then slot
    when a->>'status' in ('geplant','offen','in_arbeit') or
      (a->>'status' in ('fertig','erledigt') and a->>'datum'=today)
      then a-array['kosten','einkaufspreis','verkaufspreis','marge','gewinn','rechnung','rechnungId']
    -- Rückmeldung des heutigen Reifenwechsels bleibt auch bei überfälligen Aufträgen sichtbar.
    when a->>'status'='fertig' and case when pg_input_is_valid(a#>>'{reifenwechsel,at}','timestamptz')
      then ((a#>>'{reifenwechsel,at}')::timestamptz at time zone 'Europe/Zurich')::date::text=today else false end
      then slot||jsonb_build_object('reifenwechsel',a->'reifenwechsel')
    when a->>'status' in ('fertig','erledigt','freigegeben','fakturiert') and a->>'datum'<today
      and ah_core.clear_history_link(a,g) and ah_core.employed(worker,a->>'datum')
      and exists(select from active where kid=a->>'kundeId' and fid=a->>'fahrzeugId' and active_day>a->>'datum')
      then slot||jsonb_build_object('mechanikerId',a->'mechanikerId','kundeId',a->'kundeId',
        'fahrzeugId',a->'fahrzeugId','checkliste',ah_core.technical_topics(a->'checkliste',true,g),
        'maengel',ah_core.technical_topics(a->'maengel',false,g))
    else slot end order by n),'[]') into jobs from source;
  select coalesce(jsonb_agg((select jsonb_object_agg(key,value) from jsonb_each(f)
    where key in ('id','kundeId','marke','modell','typ','farbe','kennzeichen','vin','kmStand','km',
       'erstzulassung','motor','motorcode','treibstoff','naechsteMfk','naechsterService','status','geloescht',
       'raeder','reifen','reifengroesse','reifenGroesse','montierteReifen','montierterRadsatz')) order by n),'[]')
    into cars from jsonb_array_elements(d->'fahrzeuge') with ordinality v(f,n)
    where exists(select from jsonb_array_elements(jobs) j where j->'fahrzeugId'=f->'id' and j->'kundeId'=f->'kundeId');
  select coalesce(jsonb_agg((select jsonb_object_agg(key,value) from jsonb_each(k)
    where key in ('id','firma','vorname','nachname','kundenArt','status','geloescht')) order by n),'[]')
    into people from jsonb_array_elements(d->'kunden') with ordinality b(k,n)
    where exists(select from jsonb_array_elements(jobs) j where j->'kundeId'=k->'id');
  select coalesce(jsonb_agg((select jsonb_object_agg(key,value) from jsonb_each(m)
    where key in ('id','vorname','nachname','farbe','kuerzel','aktiv','status','geloescht','funktion','rolle')
      or (m=worker and key in ('eintritt','austritt')))||
      case when m=worker and jsonb_typeof(m->'anstellungen')='array' then
        jsonb_build_object('anstellungen',(select coalesce(jsonb_agg(jsonb_build_object(
          'eintritt',e->'eintritt','austritt',e->'austritt')),'[]') from jsonb_array_elements(m->'anstellungen') e))
      else '{}' end order by n),'[]')
    into team from jsonb_array_elements(d->'mitarbeiter') with ordinality t(m,n);
  return jsonb_set(result,'{data}',jsonb_build_object('kunden',people,'fahrzeuge',cars,
    'mitarbeiter',team,'auftraege',jobs,'_c',coalesce(d->'_c','{}')));
end $$;
revoke all on function public._ah_snapshot(text) from public,anon,authenticated;

-- Auftragszuordnung und Fahrzeugbezug auch im allgemeinen Schreibweg schützen.
alter function ah_core.ah_workshop_patch(jsonb,uuid) rename to workshop_patch_base;
revoke all on function ah_core.workshop_patch_base(jsonb,uuid) from public,anon,authenticated;
create function ah_core.ah_workshop_patch(p_operations jsonb,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c jsonb:=public._ah_context(); g text:=c->>'garage'; op jsonb; a jsonb; v jsonb; doc jsonb;
begin
  if (c->>'admin')::boolean is not true then
    perform pg_advisory_xact_lock(hashtextextended(g,0));
    select document into doc from public.ah_workshops where garage_id=g for update;
    -- Nach Antwortverlust eines abgeschlossenen Befehls nur den aktuellen, gefilterten Stand liefern.
    if exists(select from public.ah_workshop_requests r where r.garage_id=g and r.request_id=p_request_id
        and r.actor_id=auth.uid() and r.arguments=jsonb_build_object('action','patch','operations',p_operations))
      then return public._ah_snapshot(g);end if;
    if jsonb_typeof(p_operations) is distinct from 'array' or jsonb_array_length(p_operations)>200 then
      raise exception 'AH_INVALID_PATCH';end if;
    for op in select value from jsonb_array_elements(p_operations) loop
      v:=op->'after';
      select j into a from jsonb_array_elements(doc->'auftraege') j where j->>'id'=op->>'id';
      -- Das vorhandene Duplizieren benötigt eine eigene Reservierung und einen
      -- bereits berechtigten Ausgangsauftrag mit genau diesem Bezug.
      if a is null and op->>'kind'='auftraege' and nullif(op->'before','null') is null
         and v->>'status'='offen' and v->>'geloescht' is distinct from 'true'
         and not v ?| array['nurPlanung','kosten','einkaufspreis','verkaufspreis','marge','gewinn','rechnung','rechnungId']
         and jsonb_typeof(v->'id')='number' and v->>'id'=op->>'id'
         and exists(select from public.ah_workshop_requests r
           where r.garage_id=g and r.actor_id=auth.uid() and r.arguments->>'action'='reserve'
             and (v->>'id')::bigint between (r.arguments#>>'{blocks,a,next}')::bigint and (r.arguments#>>'{blocks,a,end}')::bigint)
         and exists(select from jsonb_array_elements(doc->'auftraege') j
           where ah_core.assigned(j,ah_core.staff_record(doc,c->>'name'),g) and j->>'status' in ('geplant','offen','in_arbeit')
             and lower(j->>'mechanikerName')=lower(c->>'name')
             and not exists(select from unnest(array['mechanikerName','mechanikerId','kundeId','fahrzeugId','typ',
               'auftragstyp','internMech','internFahrzeugId','internObjekt']) k where v->k is distinct from j->k))
         then continue;end if;
      if op->>'kind' is distinct from 'auftraege' or a is null or a->>'geloescht'='true'
         or not ah_core.assigned(a,ah_core.staff_record(doc,c->>'name'),g)
         or not coalesce(a->>'status' in ('geplant','offen','in_arbeit') or
              (a->>'status' in ('fertig','erledigt') and a->>'datum'=(statement_timestamp() at time zone 'Europe/Zurich')::date::text),false)
         or v->'mechanikerId' is distinct from a->'mechanikerId'
         or v->'id' is distinct from a->'id' or v->'mechanikerName' is distinct from a->'mechanikerName'
         or v->'kundeId' is distinct from a->'kundeId' or v->'fahrzeugId' is distinct from a->'fahrzeugId'
         or v ? 'nurPlanung'
         or exists(select from unnest(array['kosten','einkaufspreis','verkaufspreis','marge','gewinn',
             'rechnung','rechnungId','auftragstyp','typ','internMech','internFahrzeugId']) k
           where v->k is distinct from (op->'before'->k)) then
        raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';
      end if;
    end loop;
  end if;
  return ah_core.workshop_patch_base(p_operations,p_request_id);
end $$;
revoke all on function ah_core.ah_workshop_patch(jsonb,uuid) from public,anon,authenticated;
grant execute on function ah_core.ah_workshop_patch(jsonb,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
