-- Gemeinsame Prüfung vor manueller Kontaktübergabe. Keine Versandfunktion,
-- kein externer Aufruf und keine automatische Übernahme gerätelokaler Altwerte.
begin;
create schema ah_contacts;
revoke all on schema ah_contacts from public,anon,authenticated;
grant usage on schema ah_contacts to authenticated;
create table ah_contacts.dues(
  id uuid primary key default gen_random_uuid(),garage text not null references public.ah_workshops(garage_id),
  customer bigint not null,vehicle bigint not null,topic text not null check(topic in ('service','mfk','wheels')),
  set_key bigint not null default 0 check(set_key>=0),rev bigint not null default 1,
  state text not null check(state in ('date','none','unknown')),due_date date,
  source text not null check(source in ('manual','legacy_reviewed')),owner_basis jsonb not null,
  done_basis jsonb not null default '[]'::jsonb check(jsonb_typeof(done_basis)='array'),
  actor uuid not null,changed timestamptz not null default clock_timestamp(),
  unique(garage,customer,vehicle,topic,set_key),check((state='date')=(due_date is not null))
);
create table ah_contacts.consents(
  id uuid primary key default gen_random_uuid(),garage text not null references public.ah_workshops(garage_id),
  customer bigint not null,purpose text not null check(purpose in ('appointment_invite','appointment_reminder','marketing','job_message')),
  channel text not null check(channel in ('wa','mail')),rev bigint not null default 1,
  state text not null check(state in ('ok','stop','unknown')),dest text not null,source text not null,
  actor uuid not null,changed timestamptz not null default clock_timestamp(),unique(garage,customer,purpose,channel)
);
create table ah_contacts.settings(
  garage text primary key references public.ah_workshops(garage_id),rev bigint not null,
  value jsonb not null,actor uuid not null,changed timestamptz not null default clock_timestamp()
);
create table ah_contacts.proposals(
  id uuid primary key default gen_random_uuid(),garage text not null references public.ah_workshops(garage_id),
  occurrence text not null,rev bigint not null default 1,
  status text not null check(status in ('proposal','review','suppressed','draft','approved','invalidated','claimed','confirmed','deferred','rejected')),
  payload jsonb not null,basis jsonb not null,reason text not null,
  approved_basis jsonb,approved_by uuid,approved_at timestamptz,
  claim uuid unique,claimed_at timestamptz,confirmed_at timestamptz,defer_until date,
  actor uuid,changed timestamptz not null default clock_timestamp(),unique(garage,occurrence)
);
create table ah_contacts.days(
  garage text not null references public.ah_workshops(garage_id),day date not null,dirty boolean not null default false,
  created timestamptz not null default clock_timestamp(),primary key(garage,day)
);
create table ah_contacts.events(
  id bigint generated always as identity primary key,garage text not null references public.ah_workshops(garage_id),
  proposal uuid,action text not null,actor uuid,at timestamptz not null default clock_timestamp(),details jsonb not null
);
create table ah_contacts.requests(
  garage text not null references public.ah_workshops(garage_id),request uuid not null,
  actor uuid not null,arguments jsonb not null,result jsonb not null,
  created timestamptz not null default clock_timestamp(),primary key(garage,request)
);
create index ah_contact_open on ah_contacts.proposals(garage,status);
create index ah_contact_history on ah_contacts.proposals(garage,(payload->>'customer'),(payload->>'purpose'))
  where claim is not null or status in ('rejected','deferred');
do $private$
declare t text;
begin
  foreach t in array array['dues','consents','settings','proposals','days','events','requests'] loop
    execute format('alter table ah_contacts.%I enable row level security',t);
    execute format('revoke all on ah_contacts.%I from public,anon,authenticated',t);
  end loop;
end $private$;
create function ah_contacts.defaults() returns jsonb language sql immutable set search_path='' as $$
  select '{"appointmentReminders":false,"reminderLeadDays":1,"contactDays":{"appointment_invite":30,"appointment_reminder":0,"marketing":30,"job_message":0}}'::jsonb
$$;
create function ah_contacts.date_value(v text) returns date language plpgsql immutable set search_path='' as $$
begin
  if coalesce(v,'')!~'^\d{4}-\d\d-\d\d$' then return null;end if;
  begin return v::date;exception when datetime_field_overflow or invalid_datetime_format then return null;end;
end $$;
create function ah_contacts.destination(k jsonb,ch text) returns text language plpgsql immutable set search_path='' as $$
declare s text;
begin
  if ch='mail' then
    s:=lower(btrim(coalesce(k->>'email','')));
    return case when s~'^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$' then s else '' end;
  elsif ch='wa' then
    s:=regexp_replace(btrim(coalesce(k->>'mobile','')),'[[:space:].()-]','','g');
    s:=regexp_replace(s,'^00','+');
    if s~'^0?7[5-9][0-9]{7}$' then s:='+41'||regexp_replace(s,'^0','');end if;
    if s~'^417[5-9][0-9]{7}$' then s:='+'||s;end if;
    return case when (s like '+41%' and s~'^\+417[5-9][0-9]{7}$') or
      (s not like '+41%' and s~'^\+[1-9][0-9]{7,14}$') then substr(s,2) else '' end;
  end if;
  return '';
end $$;
create function ah_contacts.owner_basis(f jsonb) returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('id',f->'id','customer',f->'kundeId','vin',f->'vin','history',f->'besitzHistory')
$$;
create function ah_contacts.canonical_destination(v text,ch text) returns text language plpgsql immutable set search_path='' as $$
declare result text;s text;
begin
  result:=ah_contacts.destination(jsonb_build_object(case when ch='mail' then 'email' else 'mobile' end,v),ch);
  -- Alte WhatsApp-Profile speichern E.164 teilweise ohne das Pluszeichen.
  s:=regexp_replace(btrim(coalesce(v,'')),'[^0-9+]','','g');
  if result='' and ch='wa' then result:=ah_contacts.destination(jsonb_build_object('mobile',s),ch);end if;
  if result='' and ch='wa' and s~'^(0041|[+]41|41)07[5-9][0-9]{7}$' then result:='41'||right(s,9);end if;
  if result='' and ch='wa' and s~'^[1-9][0-9]{7,14}$' then
    result:=ah_contacts.destination(jsonb_build_object('mobile','+'||s),ch);end if;
  return result;
end $$;
create function ah_contacts.timestamp_value(v text) returns timestamptz language plpgsql immutable set search_path='' as $$
begin
  if coalesce(v,'')!~'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.[0-9]+)?(Z|[+-]\d\d:\d\d)$' then return null;end if;
  begin return v::timestamptz;exception when datetime_field_overflow or invalid_datetime_format then return null;end;
end $$;
-- Kombiarbeiten getrennt bewerten; Klimaservice, Reset und abgelehnte Arbeiten
-- erfüllen keinen Fahrzeugservice. Eine Absage gilt für die ganze Schrägstrichklausel.
create function ah_contacts.has_topic(a jsonb,topic text) returns boolean language plpgsql immutable set search_path='' as $$
declare line text;clause text;part text;task text;negative boolean;gearbox boolean;
begin
  if topic='service' and a->'service'='true'::jsonb then return true;end if;
  if topic='mfk' and ah_contacts.date_value(a->>'mfkDatum') is not null then return true;end if;
  if topic='wheels' and a->'quickService'->>'kind' in ('rad','reifen') and
    a->'quickService'->'job'=a->'id' and a->'quickService'->'kid'=a->'kundeId' and
    a->'quickService'->'fid'=a->'fahrzeugId' and a->'quickService'->'text'=a->'beschreibung' then return true;end if;
  for line in select a->>'beschreibung' union all
    select p->>'beschreibung' from jsonb_array_elements(case when jsonb_typeof(a->'positionen')='array' then a->'positionen' else '[]'::jsonb end) p
    where p->>'typ'='arbeit'
  loop
    line:=replace(replace(replace(lower(coalesce(line,'')),'ä','ae'),'ö','oe'),'ü','ue');
    for clause in select regexp_split_to_table(line,E'[,;+&\\n]|\\mund\\M') loop
      negative:=clause~'kein|nicht|abgelehnt|verschoben|offert|empfohlen|wunsch|storniert|entfaellt|anzeige|reset|zuruecksetz';
      for part in select regexp_split_to_table(clause,'/') loop
        if part~'kein|nicht|abgelehnt|verschoben|offert|empfohlen|wunsch|storniert|entfaellt|anzeige|reset|zuruecksetz'
          or negative and part!~'\m(ausgefuehrt|durchgefuehrt|erledigt|gemacht)\M' then continue;end if;
        gearbox:=part~'getriebe|dsg';
        for task in select regexp_split_to_table(part,'[[:space:]]+(inklusive|inkl\.?|mit|plus)[[:space:]]+') loop
          if topic='service' and not (gearbox and btrim(task)~'^oel(wechsel|service)\M') and
            task~'\m(service|wartung|inspektion|jahresservice|fahrzeugservice|motoroelwechsel|oelwechsel|oelservice|maintenance)\M'
            and task!~'klima|getriebe|reifen|bremse|dsg' then return true;end if;
          if topic='mfk' and task~'\m(mfk|motorfahrzeugkontrolle)\M' then return true;end if;
          if topic='wheels' and task~'\m((komplett|sommer|winter|ganzjahres|allwetter)?(rad|raeder|reifen|pneus?)(wechsel|tausch)|umstecken|(komplett|sommer|winter|ganzjahres|allwetter)?(raeder|reifen|pneus?) (wechseln?|tauschen?|montieren|umstecken)|(wechsel|montage) (der |von )?(sommer|winter|ganzjahres|allwetter)?(raeder|reifen|pneus?))\M'
            then return true;end if;
        end loop;
      end loop;
    end loop;
  end loop;
  return false;
end $$;
-- Kundenbuchungen besitzen eine führende Planbasis. Manuelle Bestätigungen
-- müssen genau die bewusst geprüfte Planung mitführen; keine stille Übernahme.
create function ah_contacts.confirmation(g text,a jsonb) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t timestamptz;b ah_approvals.bookings;
begin
  t:=ah_contacts.timestamp_value(a->>'kundenBuchungAm');
  if t is not null and t<=clock_timestamp() then
    select * into b from ah_approvals.bookings where garage=g and job=(a->>'id')::bigint and booked=t and revoked is null and
      chosen=(a->>'datum')||' '||(a->>'ankunft') and basis=ah_approvals.plan(a) order by created desc limit 1;
    if b.id is not null then return jsonb_build_object('source','customer_booking','id',b.id,'at',b.booked,'plan',b.basis);end if;
  end if;
  t:=ah_contacts.timestamp_value(a->>'terminBestaetigtAm');
  if t is not null and t<=clock_timestamp() and a->'terminBestaetigtPlan'=ah_approvals.plan(a) then
    return jsonb_build_object('source','manual','at',t,'plan',a->'terminBestaetigtPlan');end if;
  return null;
end $$;
-- Erledigung ist ein eigener Nachweis: das geplante Arbeitsdatum darf vor
-- der Fälligkeit liegen. Ein neuer Datumszyklus oder die ausdrückliche
-- Prüfung vorhandener Erledigungen bestätigt diese Basis, kein Zeitfenster.
create function ah_contacts.completed_proofs(doc jsonb,kid bigint,fid bigint,topic text,setkey bigint) returns jsonb
language sql immutable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('job',x->'id','date',x->'datum','mfkDate',x->'mfkDatum') order by x->>'id'),'[]'::jsonb)
  from jsonb_array_elements(case when jsonb_typeof(doc->'auftraege')='array' then doc->'auftraege' else '[]'::jsonb end) x
  where x->>'kundeId'=kid::text and x->>'fahrzeugId'=fid::text and x->>'geloescht' is distinct from 'true' and
    x->>'schnellinfo' is null and coalesce(x->>'auftragstyp','')<>'intern' and coalesce(x->>'typ','')<>'intern' and
    x->>'status' in ('erledigt','freigegeben','fakturiert') and ah_contacts.has_topic(x,topic) and
    (topic<>'wheels' or setkey=0 or x->'quickService'->>'setId'=setkey::text)
$$;
create function ah_contacts.evaluate(g text,p jsonb,ignored uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $evaluate$
#variable_conflict use_variable
declare
  doc jsonb;k jsonb;f jsonb;a jsonb;profile jsonb;cons ah_contacts.consents;due ah_contacts.dues;
  opts jsonb;reason text:='';classification text:='review';dest text;proof jsonb;plan jsonb;confirmation jsonb;done jsonb;stock jsonb;wheel jsonb;log jsonb;
  kid bigint:=(p->>'customer')::bigint;fid bigint:=(p->>'vehicle')::bigint;
  topic text:=p->>'topic';purpose text:=p->>'purpose';ch text:=p->>'channel';
  today date:=(clock_timestamp() at time zone 'Europe/Zurich')::date;day date;spacing integer;
  nk integer;nf integer;history jsonb;owner jsonb;possible boolean;plate text;last_contact timestamptz;
  prior ah_contacts.proposals;
begin
  select w.document into doc from public.ah_workshops w where w.garage_id=g;
  opts:=ah_contacts.defaults()||coalesce((select s.value from ah_contacts.settings s where s.garage=g),'{}'::jsonb);
  if doc is null or jsonb_typeof(doc->'auftraege') is distinct from 'array' or
    jsonb_typeof(doc->'fahrzeuge') is distinct from 'array' or jsonb_typeof(doc->'kunden') is distinct from 'array' then
    reason:='Kalender nicht verfügbar';doc:='{"kunden":[],"fahrzeuge":[],"auftraege":[]}'::jsonb;
  end if;
  select count(*),jsonb_agg(x)->0 into nk,k from jsonb_array_elements(doc->'kunden') x where x->>'id'=kid::text;
  select count(*),jsonb_agg(x)->0 into nf,f from jsonb_array_elements(doc->'fahrzeuge') x where x->>'id'=fid::text;
  if reason='' and (nk<>1 or nf<>1 or f->>'kundeId' is distinct from kid::text or k->>'geloescht'='true' or
    f->>'geloescht'='true' or k->>'status'='inaktiv' or f->>'status'='inaktiv') then reason:='Kunde und Fahrzeug zuordnen';end if;
  if reason='' and nullif(regexp_replace(upper(coalesce(f->>'vin','')),'[[:space:]]','','g'),'') is not null and exists(
    select from jsonb_array_elements(doc->'fahrzeuge') x where x->>'id'<>fid::text and x->>'geloescht' is distinct from 'true' and
    regexp_replace(upper(coalesce(x->>'vin','')),'[[:space:]]','','g')=regexp_replace(upper(f->>'vin'),'[[:space:]]','','g')) then
    reason:='Fahrzeugidentität (VIN) prüfen';end if;
  history:=f->'besitzHistory';
  if reason='' and history is not null and history<>'null'::jsonb and history<>'[]'::jsonb then
    if jsonb_typeof(history)<>'array' then reason:='Halterverlauf prüfen';
    else
      select count(*),jsonb_agg(x)->0 into nk,owner from jsonb_array_elements(history) x where nullif(x->>'bis','') is null;
      if nk<>1 or owner->>'kundeId' is distinct from kid::text or (owner->>'von' is not null and
        (ah_contacts.date_value(owner->>'von') is null or ah_contacts.date_value(owner->>'von')>today)) then reason:='Halterverlauf prüfen';end if;
    end if;
  end if;
  dest:=ah_contacts.destination(k,ch);
  select s.data into profile from public.ah_sales s where s.garage_id=g and s.key='a:'||kid;
  select * into cons from ah_contacts.consents c where c.garage=g and c.customer=kid and c.purpose=purpose and c.channel=ch;
  if cons.id is not null then proof:=jsonb_build_object('id',cons.id,'rev',cons.rev,'state',cons.state,'dest',cons.dest,'source',cons.source);end if;
  if cons.state='ok' and cons.dest=dest then null;
  elsif purpose='marketing' and cons.id is null and profile->ch->>'state'='ok' and profile->ch->>'dest'=dest and
    nullif(btrim(profile->ch->>'source'),'') is not null and ah_contacts.date_value(left(profile->ch->>'at',10)) is not null and
    ah_contacts.date_value(left(profile->ch->>'at',10))<=today then proof:=jsonb_build_object('legacy',profile->ch);
  elsif reason='' then reason:='Kontaktberechtigung für Zweck und Adresse prüfen';end if;
  if dest='' and reason='' then reason:='Keine gültige Kontaktadresse';end if;
  if exists(select from ah_contacts.consents c where c.garage=g and c.channel=ch and c.state='stop' and
      (c.customer=kid or ah_contacts.canonical_destination(c.dest,ch)=dest and dest<>'')) or
    exists(select from public.ah_sales s where s.garage_id=g and s.data->ch->>'state'='stop' and
      (s.key='a:'||kid or ah_contacts.canonical_destination(s.data->ch->>'dest',ch)=dest and dest<>'')) then
    reason:='Kontakt gesperrt (STOP)';end if;
  if reason='' and exists(select from jsonb_array_elements(doc->'kunden') x where x->>'id'<>kid::text and
    x->>'geloescht' is distinct from 'true' and x->>'status' is distinct from 'inaktiv' and
    ah_contacts.destination(x,ch)=dest and dest<>'') then reason:='Kontaktadresse ist mehreren Kunden zugeordnet';end if;
  if nullif(profile->>'recallAfter','') is not null then
    if ah_contacts.date_value(profile->>'recallAfter') is null then
      if reason='' then reason:='Wiedervorlage prüfen';end if;
    elsif ah_contacts.date_value(profile->>'recallAfter')>today and purpose in ('appointment_invite','marketing') and reason='' then
      reason:='Zurückgestellt bis '||(profile->>'recallAfter');end if;
  end if;
  if purpose='appointment_invite' then
    if nullif(p->>'dueId','') is not null then select * into due from ah_contacts.dues d where d.garage=g and d.id=(p->>'dueId')::uuid;end if;
    if due.id is null or due.customer<>kid or due.vehicle<>fid or due.topic<>topic or due.state<>'date' then
      if reason='' then reason:='Bestätigte Fälligkeit fehlt';end if;
    elsif due.owner_basis is distinct from ah_contacts.owner_basis(f) then
      if reason='' then reason:='Halter oder Fahrzeug seit Fälligkeitsprüfung geändert';end if;
    elsif due.due_date>today+30 then
      if reason='' then reason:='Erinnerung noch nicht fällig';end if;
    elsif p->>'due' is distinct from due.due_date::text then
      if reason='' then reason:='Fälligkeit geändert';end if;
    elsif nullif(p->>'setId','') is distinct from nullif(due.set_key,0)::text then
      if reason='' then reason:='Radsatz der bestätigten Fälligkeit prüfen';end if;
    else
      done:=ah_contacts.completed_proofs(doc,kid,fid,topic,due.set_key);
      if exists(select from jsonb_array_elements(done) x where not due.done_basis @> jsonb_build_array(x)) then
        if reason='' then reason:='Anlass erledigt: Fälligkeit aktualisieren';end if;
      end if;
      for a in select x from jsonb_array_elements(doc->'auftraege') x where x->>'geloescht' is distinct from 'true' and
        coalesce(x->>'auftragstyp','')<>'intern' and coalesce(x->>'typ','')<>'intern' and coalesce(x->>'status','')<>'storniert'
      loop
        if a->>'status' not in ('geplant','offen','in_arbeit','fertig') then continue;end if;
        plate:=regexp_replace(upper(coalesce(f->>'kennzeichen','')),'[^A-Z0-9]','','g');
        possible:=a->>'fahrzeugId'=fid::text or (nullif(a->>'fahrzeugId','') is null and
          (a->>'kundeId'=kid::text or plate<>'' and position(plate in regexp_replace(upper(coalesce(a->>'schnellinfo','')),'[^A-Z0-9]','','g'))>0));
        if not possible then continue;end if;
        if a->>'schnellinfo' is not null or a->>'kundeId' is distinct from kid::text or a->>'fahrzeugId' is distinct from fid::text then
          if reason='' then reason:='Gasttermin oder Halterzuordnung prüfen';end if;continue;end if;
        if not ah_contacts.has_topic(a,topic) then continue;end if;
        if topic='wheels' and due.set_key>0 and a->'quickService'->>'setId' is distinct from due.set_key::text then
          if a->'quickService'->>'setId' is not null then continue;end if;
          if reason='' then reason:='Radsatz für den bestehenden Termin prüfen';end if;continue;end if;
        if a->>'status' in ('offen','in_arbeit','fertig') or ah_contacts.date_value(a->>'datum')>=today then
          classification:='suppressed';reason:='Passender Termin oder laufender Auftrag vorhanden';
          plan:=coalesce(plan,'[]'::jsonb)||jsonb_build_array(ah_approvals.plan(a));
        elsif reason='' then reason:='Überholten oder undatierten Kalendertermin prüfen';end if;
      end loop;
    end if;
  elsif purpose in ('appointment_reminder','job_message') or p->>'job' is not null then
    select count(*),jsonb_agg(x)->0 into nk,a from jsonb_array_elements(doc->'auftraege') x where x->>'id'=p->>'job';
    if a is not null then
      plan:=ah_approvals.plan(a)||jsonb_build_array(a->'kundenBuchungAm',a->'terminBestaetigtAm',a->'eingetroffenAm',a->'abgeholtAm');
      confirmation:=ah_contacts.confirmation(g,a);
    end if;
    if nk<>1 or a->>'kundeId' is distinct from kid::text or a->>'fahrzeugId' is distinct from fid::text or
      a->>'geloescht'='true' or a->>'status'='storniert' or a->>'schnellinfo' is not null or
      coalesce(a->>'auftragstyp','')='intern' or coalesce(a->>'typ','')='intern' then
      if reason='' then reason:='Gültigen Kundenauftrag prüfen';end if;
    elsif purpose='appointment_reminder' then
      day:=ah_contacts.date_value(a->>'datum');
      if opts->'appointmentReminders'<>'true'::jsonb then reason:='Terminhinweise sind nicht aktiviert';
      elsif a->>'status' not in ('geplant','offen') or day is null or day<today or day>today+(opts->>'reminderLeadDays')::integer or
        coalesce(a->>'ankunft','')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$' or nullif(a->>'eingetroffenAm','') is not null or
        nullif(a->>'abgeholtAm','') is not null or ah_contacts.confirmation(g,a) is null then
        if reason='' then reason:='Konkreten bestätigten und fälligen Termin prüfen';end if;
      elsif ((a->>'datum')||' '||(a->>'ankunft'))::timestamp<=(clock_timestamp() at time zone 'Europe/Zurich') then
        if reason='' then reason:='Terminzeit ist bereits verstrichen';end if;
      elsif p->>'due' is distinct from (a->>'datum')||' '||(a->>'ankunft') then
        if reason='' then reason:='Termin verschoben: Nachricht neu prüfen';end if;
      end if;
    end if;
  elsif purpose<>'marketing' and reason='' then reason:='Unbekannter Kontaktzweck';end if;
  if nullif(p->>'setId','') is not null then
    select r.content->'rows' into stock from ah_core.resources r where r.garage=g and r.area='tires';
    select count(*),jsonb_agg(x)->0 into nk,wheel from jsonb_array_elements(coalesce(stock,'[]')) x where x->>'id'=p->>'setId';
    if nk<>1 or wheel->>'kundeId' is distinct from kid::text or wheel->>'fahrzeugId' is distinct from fid::text or
      wheel->>'geloescht'='true' or wheel->>'status'='inaktiv' then
      if reason='' then reason:='Radsatz zuordnen';end if;
    elsif topic='tire_damage' and (ah_contacts.date_value(wheel->>'pruefDatum') is null or
      ah_contacts.date_value(wheel->>'pruefDatum')>today or (wheel->>'zustand' is distinct from 'nok' and
      nullif(btrim(wheel->>'handlungsbedarf'),'') is null)) then
      if reason='' then reason:='Dokumentierten Reifenbefund prüfen';end if;
    end if;
  elsif topic='tire_damage' and reason='' then reason:='Betroffenen Radsatz wählen';end if;
  spacing:=(opts->'contactDays'->>purpose)::integer;
  for prior in select * from ah_contacts.proposals q where q.garage=g and q.id is distinct from ignored and
    (q.claim is not null or q.status='rejected' or q.status='deferred' and q.defer_until>today) and
    q.payload->>'customer'=kid::text and q.payload->>'purpose'=purpose
  loop
    possible:=(purpose='marketing' and (prior.status not in ('rejected','deferred') or
      prior.payload->>'vehicle'=fid::text and prior.payload->>'topic'=topic and
      coalesce(prior.payload->>'setId','')=coalesce(p->>'setId','') and coalesce(prior.payload->>'job','')=coalesce(p->>'job',''))) or
      (prior.payload->>'vehicle'=fid::text and prior.payload->>'topic'=topic and
      (purpose='appointment_invite' and prior.payload->>'dueId'=p->>'dueId' and prior.payload->>'due'=p->>'due' or
       purpose in ('appointment_reminder','job_message') and prior.payload->>'job'=p->>'job' and
         (purpose='job_message' or prior.payload->>'due'=p->>'due')));
    if possible and prior.status in ('rejected','deferred') and reason='' then
      reason:=case when prior.status='rejected' then 'Dieser Anlass wurde verworfen' else 'Dieser Anlass ist zurückgestellt' end;end if;
    if possible and (prior.confirmed_at is null or
      purpose not in ('marketing','job_message') or
      purpose='job_message' and prior.payload->>'text'=p->>'text' and
        coalesce(prior.payload->>'subject','')=coalesce(p->>'subject','') and prior.payload->>'channel'=ch or
      prior.confirmed_at>clock_timestamp()-make_interval(days=>spacing)) then
      if reason='' then reason:='Dieser Kontakt wurde bereits übergeben oder bestätigt';end if;end if;
    if prior.confirmed_at is not null and (purpose='marketing' or prior.payload->>'vehicle'=fid::text and prior.payload->>'topic'=topic) and
      prior.confirmed_at>clock_timestamp()-make_interval(days=>spacing) then last_contact:=greatest(last_contact,prior.confirmed_at);end if;
  end loop;
  if purpose='marketing' then
    for log in select x from jsonb_array_elements(case when jsonb_typeof(profile->'log')='array' then profile->'log' else '[]'::jsonb end) x
      where x->>'purpose' is null or x->>'purpose'='marketing' loop
      begin
        if (log->>'at')::timestamptz>clock_timestamp() then
          if reason='' then reason:='Kontaktdatum prüfen';end if;
        elsif (log->>'at')::timestamptz>clock_timestamp()-make_interval(days=>spacing) then last_contact:=greatest(last_contact,(log->>'at')::timestamptz);end if;
      exception when others then if reason='' then reason:='Kontaktdatum prüfen';end if;end;
    end loop;
  end if;
  if last_contact is not null and reason='' then reason:='Kontaktabstand für diesen Zweck noch nicht erreicht';end if;
  if reason='' then classification:='ready';end if;
  return jsonb_build_object('eligible',reason='','classification',classification,'reason',case when reason='' then 'Zur Prüfung bereit' else reason end,
    'destination',dest,'basis',jsonb_build_object('customer',jsonb_build_array(k->'id',k->'vorname',k->'nachname',k->'firma',k->'email',k->'mobile',k->'status',k->'geloescht'),
      'vehicle',jsonb_build_array(ah_contacts.owner_basis(f),f->'marke',f->'modell',f->'kennzeichen',f->'status',f->'geloescht'),
      'due',case when due.id is not null then to_jsonb(due)-array['garage','actor','changed'] end,'completed',done,'permission',proof,'destination',dest,
      'plan',plan,'confirmation',confirmation,'set',wheel,'settings',opts,'recallAfter',profile->'recallAfter','lastContact',last_contact,'reason',reason,'payload',p));
end $evaluate$;

create function ah_contacts.invalidate(g text) returns void language plpgsql security definer set search_path='' as $invalidate$
declare q ah_contacts.proposals;e jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  for q in select * from ah_contacts.proposals where garage=g and status in ('draft','approved') for update loop
    e:=ah_contacts.evaluate(g,q.payload,q.id);
    if q.basis is distinct from e->'basis' or e->'eligible'<>'true'::jsonb then
      update ah_contacts.proposals set status='invalidated',rev=rev+1,reason=case when e->'eligible'='true'::jsonb
        then 'Grundlage geändert: Entwurf neu prüfen' else e->>'reason' end,
        approved_basis=null,approved_by=null,approved_at=null,changed=clock_timestamp() where id=q.id;
      insert into ah_contacts.events(garage,proposal,action,actor,details) values(g,q.id,'invalidate',auth.uid(),
        jsonb_build_object('before',q.basis,'current',e->'basis','reason',e->>'reason'));
    end if;
  end loop;
end $invalidate$;
create function ah_contacts.source_changed() returns trigger language plpgsql security definer set search_path='' as $source$
declare g text;
begin
  if tg_table_name in ('ah_workshops','ah_sales') then g:=to_jsonb(new)->>'garage_id';else g:=to_jsonb(new)->>'garage';end if;
  if tg_table_name='resources' and to_jsonb(new)->>'area'<>'tires' then return new;end if;
  update ah_contacts.days set dirty=true where garage=g and day=(clock_timestamp() at time zone 'Europe/Zurich')::date;
  perform ah_contacts.invalidate(g);
  return new;
end $source$;
create trigger ah_contact_workshop_changed after update of document on public.ah_workshops for each row execute function ah_contacts.source_changed();
create trigger ah_contact_sales_changed after insert or update on public.ah_sales for each row execute function ah_contacts.source_changed();
create trigger ah_contact_stock_changed after insert or update on ah_core.resources for each row execute function ah_contacts.source_changed();
create trigger ah_contact_due_changed after insert or update on ah_contacts.dues for each row execute function ah_contacts.source_changed();
create trigger ah_contact_consent_changed after insert or update on ah_contacts.consents for each row execute function ah_contacts.source_changed();
create trigger ah_contact_settings_changed after insert or update on ah_contacts.settings for each row execute function ah_contacts.source_changed();

-- Dieselbe bestehende Funktion ersetzen: kein alter, ungesperrter Schreibweg.
create or replace function ah_core.ah_sales_save(p_key text,p_rev integer,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $sales$
declare c jsonb:=public._ah_context();result integer;
begin
  if (c->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
  perform pg_advisory_xact_lock(hashtextextended(c->>'garage',0));
  if p_data is null or jsonb_typeof(p_data)<>'object' or
    octet_length(p_data::text)>(case when p_key='filaks' then 8000000 else 80000 end) or
    (p_key='filaks' and jsonb_typeof(p_data->'rows') is distinct from 'array') then raise exception 'AH_INVALID_SALES_DATA';end if;
  if p_rev=0 then
    insert into public.ah_sales(garage_id,key,data,updated_by) values(c->>'garage',p_key,p_data,auth.uid())
      on conflict do nothing returning rev into result;
  else
    update public.ah_sales set data=p_data,rev=rev+1,updated_by=auth.uid(),updated_at=clock_timestamp()
      where garage_id=c->>'garage' and key=p_key and rev=p_rev returning rev into result;
  end if;
  if result is null then raise exception 'AH_SALES_CONFLICT';end if;
  return jsonb_build_object('rev',result,'data',p_data);
end $sales$;
create function ah_contacts.proposal_view(q ah_contacts.proposals) returns jsonb
language plpgsql stable security definer set search_path='' as $view$
declare e jsonb;s text:=q.status;why text:=q.reason;current_case boolean:=true;opts jsonb;
begin
  e:=ah_contacts.evaluate(q.garage,q.payload,q.id);
  if q.payload->>'purpose'='appointment_invite' then
    current_case:=exists(select from ah_contacts.dues d where d.garage=q.garage and d.id=(q.payload->>'dueId')::uuid and
      d.state='date' and d.due_date::text=q.payload->>'due' and d.due_date<=(clock_timestamp() at time zone 'Europe/Zurich')::date+30);
  elsif q.payload->>'purpose'='appointment_reminder' then
    opts:=ah_contacts.defaults()||coalesce((select value from ah_contacts.settings where garage=q.garage),'{}'::jsonb);
    current_case:=opts->'appointmentReminders'='true'::jsonb and exists(select from public.ah_workshops w,
      lateral jsonb_array_elements(case when jsonb_typeof(w.document->'auftraege')='array' then w.document->'auftraege' else '[]'::jsonb end) a
      where w.garage_id=q.garage and a->>'id'=q.payload->>'job' and (a->>'datum')||' '||(a->>'ankunft')=q.payload->>'due' and
        a->>'status' in ('geplant','offen') and a->>'geloescht' is distinct from 'true' and
        ah_contacts.date_value(a->>'datum') between (clock_timestamp() at time zone 'Europe/Zurich')::date and
          (clock_timestamp() at time zone 'Europe/Zurich')::date+(opts->>'reminderLeadDays')::integer);
  end if;
  if s not in ('claimed','confirmed','rejected','deferred','invalidated') then
    if s in ('approved','draft') and (q.basis is distinct from e->'basis' or e->'eligible'<>'true'::jsonb) then
      s:='invalidated';why:=case when e->'eligible'='true'::jsonb then 'Grundlage geändert: Entwurf neu prüfen' else e->>'reason' end;
    elsif s not in ('approved','draft') then
      s:=case e->>'classification' when 'ready' then 'proposal' else e->>'classification' end;why:=e->>'reason';
    end if;
  end if;
  return q.payload||jsonb_build_object('id',q.id,'rev',q.rev,'status',s,'reason',why,
    'destination',case when q.status in ('claimed','confirmed') then q.approved_basis->>'destination' else e->>'destination' end,
    'currentDestination',e->>'destination','basisChanged',q.basis is distinct from e->'basis',
    'reviewBasis',jsonb_build_object('customer',e->'basis'->'customer','vehicle',e->'basis'->'vehicle','plan',e->'basis'->'plan','set',e->'basis'->'set'),
    'warning',case when q.status in ('claimed','confirmed') and q.approved_basis is distinct from e->'basis'
      then 'Seit der Übergabe geändert. Der Kontaktverlauf zeigt weiterhin die ursprünglich freigegebene Fassung.' end,
    'claim',q.claim,'confirmedAt',q.confirmed_at,'deferUntil',q.defer_until,'current',current_case);
end $view$;
create function ah_contacts.state(g text) returns jsonb
language plpgsql stable security definer set search_path='' as $state$
declare list jsonb;opts jsonb;settings_rev bigint;
begin
  select coalesce(jsonb_agg(ah_contacts.proposal_view(q) order by q.payload->>'due',q.id),'[]') into list
    from ah_contacts.proposals q where q.garage=g;
  select s.value,s.rev into opts,settings_rev from ah_contacts.settings s where s.garage=g;
  return jsonb_build_object('day',(clock_timestamp() at time zone 'Europe/Zurich')::date,
    'proposals',list,
    'dues',coalesce((select jsonb_agg(to_jsonb(d)-array['garage','actor','owner_basis','done_basis','changed']||
      jsonb_build_object('due',d.due_date,'setId',nullif(d.set_key,0)) order by d.vehicle,d.topic) from ah_contacts.dues d where d.garage=g),'[]'::jsonb),
    'consents',coalesce((select jsonb_agg(to_jsonb(c)-array['garage','actor'] order by c.customer,c.purpose,c.channel)
      from ah_contacts.consents c where c.garage=g),'[]'::jsonb),
    'settings',ah_contacts.defaults()||coalesce(opts,'{}'::jsonb)||jsonb_build_object('rev',coalesce(settings_rev,0),
      'scheduler',ah_contacts.scheduler(),'cronAvailable',exists(select from pg_extension where extname='pg_cron')),
    'stats',jsonb_build_object(
      'due',(select count(*) from jsonb_array_elements(list) x where x->'current'='true'::jsonb and x->>'purpose' in ('appointment_invite','appointment_reminder') and x->>'status' not in ('confirmed','rejected','deferred')),
      'suppressed',(select count(*) from jsonb_array_elements(list) x where x->'current'='true'::jsonb and x->>'status'='suppressed'),
      'review',(select count(*) from jsonb_array_elements(list) x where x->'current'='true'::jsonb and
        x->>'purpose' in ('appointment_invite','appointment_reminder') and x->>'status' in ('proposal','draft','review','invalidated','claimed'))));
end $state$;
create function ah_contacts.generated(g text,occ text,p jsonb) returns void
language plpgsql security definer set search_path='' as $generated$
declare q ah_contacts.proposals;e jsonb;s text;
begin
  select * into q from ah_contacts.proposals where garage=g and occurrence=occ for update;
  if q.id is not null and q.status in ('approved','draft','invalidated','claimed','confirmed','rejected') then return;end if;
  if q.status='deferred' and q.defer_until>(clock_timestamp() at time zone 'Europe/Zurich')::date then return;end if;
  e:=ah_contacts.evaluate(g,p,q.id);
  s:=case e->>'classification' when 'ready' then 'proposal' else e->>'classification' end;
  if q.id is null then
    insert into ah_contacts.proposals(garage,occurrence,status,payload,basis,reason,actor)
      values(g,occ,s,p,e->'basis',e->>'reason',auth.uid());
  elsif q.payload is distinct from p or q.basis is distinct from e->'basis' or q.status is distinct from s then
    update ah_contacts.proposals set payload=p,basis=e->'basis',reason=e->>'reason',status=s,rev=rev+1,
      defer_until=null,changed=clock_timestamp() where id=q.id;
  end if;
end $generated$;
create function ah_contacts.daily(g text) returns void
language plpgsql security definer set search_path='' as $daily$
declare d ah_contacts.dues;doc jsonb;k jsonb;f jsonb;a jsonb;p jsonb;opts jsonb;ch text;lang text;name text;car text;title text;body text;
  today date:=(clock_timestamp() at time zone 'Europe/Zurich')::date;
begin
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  insert into ah_contacts.days(garage,day) values(g,today) on conflict do nothing;
  perform ah_contacts.invalidate(g);
  select document into doc from public.ah_workshops where garage_id=g;
  opts:=ah_contacts.defaults()||coalesce((select value from ah_contacts.settings where garage=g),'{}'::jsonb);
  for d in select * from ah_contacts.dues where garage=g and state='date' and due_date<=today+30 loop
    select x into k from jsonb_array_elements(doc->'kunden') x where x->>'id'=d.customer::text;
    select x into f from jsonb_array_elements(doc->'fahrzeuge') x where x->>'id'=d.vehicle::text;
    ch:=case when exists(select from ah_contacts.consents c where c.garage=g and c.customer=d.customer and
      c.purpose='appointment_invite' and c.channel='wa' and c.state='ok') then 'wa' else 'mail' end;
    select coalesce(s.data->>'messageLang','de') into lang from public.ah_sales s where s.garage_id=g and s.key='a:'||d.customer;
    lang:=coalesce(lang,'de');name:=coalesce(nullif(k->>'firma',''),trim(concat_ws(' ',k->>'vorname',k->>'nachname')),'Kunde');
    car:=trim(concat_ws(' ',f->>'marke',f->>'modell',f->>'kennzeichen'));
    title:=case d.topic when 'service' then 'Service' when 'mfk' then 'MFK' else 'Radwechsel' end;
    body:=case lang when 'fr' then 'Bonjour '||name||E'\n\nPour votre véhicule '||car||', nous avons noté la date du '||d.due_date||' pour '||title||'. Souhaitez-vous convenir d’un rendez-vous ?'
      when 'it' then 'Buongiorno '||name||E'\n\nPer il suo veicolo '||car||' abbiamo annotato il '||d.due_date||' per '||title||'. Desidera fissare un appuntamento?'
      else 'Grüezi '||name||E'\n\nFür Ihr Fahrzeug '||car||' ist für '||title||' der '||d.due_date||' vermerkt. Möchten Sie einen Termin vereinbaren?' end;
    p:=jsonb_strip_nulls(jsonb_build_object('purpose','appointment_invite','customer',d.customer,'vehicle',d.vehicle,
      'topic',d.topic,'dueId',d.id,'due',d.due_date,'setId',nullif(d.set_key,0),'channel',ch,'language',lang,
      'subject',title||' · '||car,'text',body));
    perform ah_contacts.generated(g,'due:'||d.id||':'||d.due_date,p);
  end loop;
  if opts->'appointmentReminders'='true'::jsonb and jsonb_typeof(doc->'auftraege')='array' then
    for a in select x from jsonb_array_elements(doc->'auftraege') x where x->>'status' in ('geplant','offen') and
      ah_contacts.date_value(x->>'datum') between today and today+(opts->>'reminderLeadDays')::integer and
      (nullif(x->>'kundenBuchungAm','') is not null or nullif(x->>'terminBestaetigtAm','') is not null)
    loop
      ch:=case when exists(select from ah_contacts.consents c where c.garage=g and c.customer=(a->>'kundeId')::bigint and
        c.purpose='appointment_reminder' and c.channel='wa' and c.state='ok') then 'wa' else 'mail' end;
      p:=jsonb_build_object('purpose','appointment_reminder','customer',a->'kundeId','vehicle',a->'fahrzeugId',
        'topic','appointment','job',a->'id','due',(a->>'datum')||' '||(a->>'ankunft'),'channel',ch,'language','de',
        'subject',case when ah_contacts.confirmation(g,a) is null then 'Terminbestätigung prüfen' else 'Ihr Werkstatttermin' end,
        'text',case when ah_contacts.confirmation(g,a) is null then 'Terminbestätigung prüfen. Für diesen Termin wird noch keine Nachricht freigegeben.'
          else 'Ihr bestätigter Werkstatttermin ist am '||(a->>'datum')||' um '||(a->>'ankunft')||' Uhr.' end);
      perform ah_contacts.generated(g,'appointment:'||(a->>'id')||':'||(p->>'due'),p);
    end loop;
  end if;
  update ah_contacts.days set dirty=false where garage=g and day=today;
end $daily$;
create function ah_contacts.manage(p_action text,p_id uuid,p_rev bigint,p_data jsonb,p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $manage$
#variable_conflict use_variable
declare
  ctx jsonb:=public._ah_context();g text:=ctx->>'garage';actor uuid:=(ctx->>'actor')::uuid;
  args jsonb:=jsonb_build_object('action',p_action,'id',p_id,'rev',p_rev,'data',p_data);
  receipt ah_contacts.requests;q ah_contacts.proposals;d ah_contacts.dues;c ah_contacts.consents;
  doc jsonb;k jsonb;f jsonb;a jsonb;p jsonb;e jsonb;opts jsonb;oldopts jsonb;answer jsonb;entry jsonb;saved jsonb;owner jsonb;
  kid bigint;fid bigint;setkey bigint;topic text;purpose text;ch text;dest text;source text;
  today date:=(clock_timestamp() at time zone 'Europe/Zurich')::date;stamp timestamptz:=clock_timestamp();dt date;
  n integer;pos integer;settings_revision bigint;identity uuid;status text;profile jsonb;profile_rev integer;key text;v jsonb;
begin
  if (ctx->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>12000 or
    p_action not in ('state','read','daily','due','consent','settings','draft','approve','claim','confirm','defer','reject','confirm_appointment') or p_action is null then
    raise exception 'AH_CONTACT_ARGUMENTS' using errcode='22023';end if;
  if p_action in ('state','read') then
    if p_data<>'{}'::jsonb then raise exception 'AH_CONTACT_ARGUMENTS';end if;
    return ah_contacts.state(g);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  stamp:=clock_timestamp();today:=(stamp at time zone 'Europe/Zurich')::date;
  if p_action='daily' then
    if p_data<>'{}'::jsonb or p_id is not null or p_rev is not null then raise exception 'AH_CONTACT_ARGUMENTS';end if;
    perform ah_contacts.daily(g);return ah_contacts.state(g);
  end if;
  if p_request is null then raise exception 'AH_CONTACT_REQUEST_REQUIRED';end if;
  select * into receipt from ah_contacts.requests where garage=g and request=p_request;
  if receipt.request is not null then
    if receipt.actor<>actor or receipt.arguments is distinct from args then raise exception 'AH_CONTACT_REQUEST_REUSED';end if;
    -- Auch bei verlorener erster Antwort darf ein wiederholter Claim keine
    -- zweite externe Übergabe auslösen. Den unklaren Stand bewusst prüfen.
    return (receipt.result-'handoff')||jsonb_build_object('replayed',true);
  end if;
  if p_action in ('due','consent','draft') then
    kid:=(p_data->>'customer')::bigint;fid:=(p_data->>'vehicle')::bigint;
    select document into doc from public.ah_workshops where garage_id=g;
    if doc is null or jsonb_typeof(doc->'kunden') is distinct from 'array' or jsonb_typeof(doc->'fahrzeuge') is distinct from 'array' then raise exception 'AH_CONTACT_CALENDAR';end if;
    select count(*),jsonb_agg(x)->0 into n,k from jsonb_array_elements(doc->'kunden') x where x->>'id'=kid::text;
    if n<>1 or kid<1 or k->>'geloescht'='true' or k->>'status'='inaktiv' then raise exception 'AH_CONTACT_CUSTOMER';end if;
    if p_action<>'consent' then
      select count(*),jsonb_agg(x)->0 into n,f from jsonb_array_elements(doc->'fahrzeuge') x where x->>'id'=fid::text;
      if n<>1 or fid<1 or f->>'kundeId' is distinct from kid::text or f->>'geloescht'='true' or f->>'status'='inaktiv' then raise exception 'AH_CONTACT_VEHICLE';end if;
    end if;
  end if;
  if p_action='confirm_appointment' then
    if p_id is not null or p_rev is not null or p_data-array['job','plan','reviewed']<>'{}'::jsonb or
      p_data->'reviewed' is distinct from 'true'::jsonb or jsonb_typeof(p_data->'plan') is distinct from 'array' or
      coalesce(p_data->>'job','')!~'^[1-9][0-9]{0,17}$' then raise exception 'AH_CONTACT_ATTESTATION';end if;
    select document into doc from public.ah_workshops where garage_id=g for update;
    if doc is null or jsonb_typeof(doc->'kunden') is distinct from 'array' or jsonb_typeof(doc->'fahrzeuge') is distinct from 'array' or
      jsonb_typeof(doc->'auftraege') is distinct from 'array' then raise exception 'AH_CONTACT_CALENDAR';end if;
    select count(*),jsonb_agg(x)->0,min(ord)::integer-1 into n,a,pos
      from jsonb_array_elements(doc->'auftraege') with ordinality items(x,ord) where x->>'id'=p_data->>'job';
    if n<>1 or a->>'geloescht'='true' or coalesce(a->>'status','') not in ('geplant','offen') or a->>'schnellinfo' is not null or
      coalesce(a->>'auftragstyp','')='intern' or coalesce(a->>'typ','')='intern' or
      nullif(a->>'eingetroffenAm','') is not null or nullif(a->>'abgeholtAm','') is not null or
      ah_contacts.date_value(a->>'datum') is null or coalesce(a->>'ankunft','')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'AH_CONTACT_APPOINTMENT';end if;
    if ((a->>'datum')||' '||(a->>'ankunft'))::timestamp<=(stamp at time zone 'Europe/Zurich') then raise exception 'AH_CONTACT_APPOINTMENT';end if;
    if p_data->'plan' is distinct from ah_approvals.plan(a) then raise exception 'AH_CONTACT_CONFLICT';end if;
    kid:=(a->>'kundeId')::bigint;fid:=(a->>'fahrzeugId')::bigint;
    select count(*),jsonb_agg(x)->0 into n,k from jsonb_array_elements(doc->'kunden') x where x->>'id'=kid::text;
    if n<>1 or k->>'geloescht'='true' or k->>'status'='inaktiv' then raise exception 'AH_CONTACT_CUSTOMER';end if;
    select count(*),jsonb_agg(x)->0 into n,f from jsonb_array_elements(doc->'fahrzeuge') x where x->>'id'=fid::text;
    if n<>1 or f->>'kundeId' is distinct from kid::text or f->>'geloescht'='true' or f->>'status'='inaktiv' then raise exception 'AH_CONTACT_VEHICLE';end if;
    if f->'besitzHistory' is not null and f->'besitzHistory' not in ('null'::jsonb,'[]'::jsonb) then
      if jsonb_typeof(f->'besitzHistory')<>'array' then raise exception 'AH_CONTACT_VEHICLE';end if;
      select count(*),jsonb_agg(x)->0 into n,owner from jsonb_array_elements(f->'besitzHistory') x where nullif(x->>'bis','') is null;
      if n<>1 or owner->>'kundeId' is distinct from kid::text or owner->>'von' is not null and
        (ah_contacts.date_value(owner->>'von') is null or ah_contacts.date_value(owner->>'von')>today) then raise exception 'AH_CONTACT_VEHICLE';end if;
    end if;
    if ah_contacts.timestamp_value(a->>'terminBestaetigtAm') is null or
      ah_contacts.timestamp_value(a->>'terminBestaetigtAm')>stamp or a->'terminBestaetigtPlan' is distinct from p_data->'plan' then
      a:=a||jsonb_build_object('terminBestaetigtAm',stamp,'terminBestaetigtPlan',p_data->'plan');
      update public.ah_workshops set document=jsonb_set(doc,array['auftraege',pos::text],a),revision=revision+1,
        updated_at=stamp,updated_by=actor where garage_id=g;
    end if;
    answer:=jsonb_build_object('ok',true,'job',(a->>'id')::bigint);
  elsif p_action='due' then
    if p_data-array['customer','vehicle','topic','setId','state','due','source','attested','completedReviewed']<>'{}'::jsonb or
      p_data->'attested' is distinct from 'true'::jsonb or
      p_data ? 'completedReviewed' and jsonb_typeof(p_data->'completedReviewed') is distinct from 'boolean' then raise exception 'AH_CONTACT_ATTESTATION';end if;
    topic:=p_data->>'topic';setkey:=coalesce((p_data->>'setId')::bigint,0);source:=p_data->>'source';dt:=ah_contacts.date_value(p_data->>'due');
    if topic not in ('service','mfk','wheels') or topic is null or setkey<0 or (topic<>'wheels' and setkey<>0) or
      p_data->>'state' not in ('date','none','unknown') or p_data->>'state' is null or source not in ('manual','legacy_reviewed') or source is null or
      (p_data->>'state'='date') is distinct from (dt is not null) or (p_data->>'state'<>'date' and nullif(p_data->>'due','') is not null) then raise exception 'AH_CONTACT_DUE';end if;
    select * into d from ah_contacts.dues where garage=g and customer=kid and vehicle=fid and ah_contacts.dues.topic=topic and set_key=setkey for update;
    if coalesce(d.rev,0) is distinct from p_rev or p_id is not null and p_id is distinct from d.id then raise exception 'AH_CONTACT_CONFLICT';end if;
    if d.id is null then
      insert into ah_contacts.dues(garage,customer,vehicle,topic,set_key,state,due_date,source,owner_basis,done_basis,actor)
        values(g,kid,fid,topic,setkey,p_data->>'state',dt,source,ah_contacts.owner_basis(f),
          case when p_data->'completedReviewed'='true'::jsonb then ah_contacts.completed_proofs(doc,kid,fid,topic,setkey) else '[]'::jsonb end,actor) returning * into d;
    else
      update ah_contacts.dues set state=p_data->>'state',due_date=dt,source=source,owner_basis=ah_contacts.owner_basis(f),
        done_basis=case when p_data->'completedReviewed'='true'::jsonb or dt is distinct from d.due_date
          then ah_contacts.completed_proofs(doc,kid,fid,topic,setkey) else d.done_basis end,
        actor=actor,rev=rev+1,changed=stamp where id=d.id returning * into d;
    end if;
    answer:=jsonb_build_object('ok',true,'due',to_jsonb(d)-array['garage','actor','owner_basis','done_basis']);
  elsif p_action='consent' then
    if p_data-array['customer','purpose','channel','state','dest','source','attested']<>'{}'::jsonb or p_data->'attested' is distinct from 'true'::jsonb then raise exception 'AH_CONTACT_ATTESTATION';end if;
    purpose:=p_data->>'purpose';ch:=p_data->>'channel';dest:=ah_contacts.destination(k,ch);source:=btrim(p_data->>'source');
    if purpose not in ('appointment_invite','appointment_reminder','marketing','job_message') or purpose is null or
      ch not in ('wa','mail') or ch is null or p_data->>'state' not in ('ok','stop','unknown') or p_data->>'state' is null or
      coalesce(length(source),0) not between 1 and 500 or p_data->>'dest' is distinct from dest or
      (p_data->>'state'='ok' and dest='') then raise exception 'AH_CONTACT_CONSENT';end if;
    select * into c from ah_contacts.consents where garage=g and customer=kid and ah_contacts.consents.purpose=purpose and channel=ch for update;
    if coalesce(c.rev,0) is distinct from p_rev or p_id is not null and p_id is distinct from c.id then raise exception 'AH_CONTACT_CONFLICT';end if;
    if c.id is null then
      insert into ah_contacts.consents(garage,customer,purpose,channel,state,dest,source,actor)
        values(g,kid,purpose,ch,p_data->>'state',dest,source,actor) returning * into c;
    else
      update ah_contacts.consents set state=p_data->>'state',dest=dest,source=source,actor=actor,rev=rev+1,changed=stamp where id=c.id returning * into c;
    end if;
    answer:=jsonb_build_object('ok',true,'consent',to_jsonb(c)-array['garage','actor']);
  elsif p_action='settings' then
    select s.value,s.rev into oldopts,settings_revision from ah_contacts.settings s where s.garage=g for update;
    if coalesce(settings_revision,0) is distinct from p_rev or p_id is not null then raise exception 'AH_CONTACT_CONFLICT';end if;
    opts:=ah_contacts.defaults()||coalesce(oldopts,'{}'::jsonb)||p_data;
    opts:=jsonb_set(opts,'{contactDays}',(ah_contacts.defaults()->'contactDays')||coalesce(oldopts->'contactDays','{}'::jsonb)||coalesce(p_data->'contactDays','{}'::jsonb));
    if p_data-array['appointmentReminders','reminderLeadDays','contactDays']<>'{}'::jsonb or
      jsonb_typeof(opts->'appointmentReminders')<>'boolean' or coalesce(opts->>'reminderLeadDays','')!~'^[0-9]{1,2}$' or
      (opts->>'reminderLeadDays')::integer not between 0 and 30 or jsonb_typeof(opts->'contactDays') is distinct from 'object' or
      (opts->'contactDays')-array['appointment_invite','appointment_reminder','marketing','job_message']<>'{}'::jsonb then raise exception 'AH_CONTACT_SETTINGS';end if;
    for key,v in select * from jsonb_each(opts->'contactDays') loop
      if jsonb_typeof(v)<>'number' or v::text!~'^[0-9]{1,3}$' or (v::text)::integer>365 then raise exception 'AH_CONTACT_SETTINGS';end if;
    end loop;
    insert into ah_contacts.settings(garage,rev,value,actor) values(g,coalesce(settings_revision,0)+1,opts,actor)
      on conflict(garage) do update set rev=excluded.rev,value=excluded.value,actor=excluded.actor,changed=stamp;
    answer:=jsonb_build_object('ok',true,'settings',opts||jsonb_build_object('rev',coalesce(settings_revision,0)+1));
  elsif p_action='draft' then
    if p_data-array['purpose','customer','vehicle','topic','job','setId','dueId','due','channel','text','subject','language']<>'{}'::jsonb then raise exception 'AH_CONTACT_ARGUMENTS';end if;
    purpose:=p_data->>'purpose';ch:=p_data->>'channel';topic:=p_data->>'topic';
    if purpose not in ('appointment_invite','appointment_reminder','marketing','job_message') or purpose is null or
      ch not in ('wa','mail') or ch is null or coalesce(topic,'')!~'^[a-z][a-z0-9_]{0,63}$' or
      coalesce(length(btrim(p_data->>'text')),0) not between 1 and 1800 or coalesce(length(p_data->>'subject'),0)>140 or
      coalesce(p_data->>'subject','')~E'[\\r\\n]' or (coalesce(p_data->>'subject','')||coalesce(p_data->>'text',''))~'[{}]' or
      (ch='mail' and coalesce(length(btrim(p_data->>'subject')),0)<1) or coalesce(p_data->>'language','de') not in ('de','fr','it') then raise exception 'AH_CONTACT_DRAFT';end if;
    if p_id is not null then select * into q from ah_contacts.proposals where garage=g and id=p_id for update;end if;
    if (p_id is not null and q.id is null) or coalesce(q.rev,0) is distinct from p_rev then raise exception 'AH_CONTACT_CONFLICT';end if;
    if q.status in ('claimed','confirmed','rejected') or q.status='deferred' and q.defer_until>today then raise exception 'AH_CONTACT_CLOSED';end if;
    p:=jsonb_strip_nulls(p_data||jsonb_build_object('language',coalesce(p_data->>'language','de'),'subject',coalesce(p_data->>'subject','')));
    if q.id is not null and (q.payload-array['text','subject','language','channel']) is distinct from
      (p-array['text','subject','language','channel']) then raise exception 'AH_CONTACT_IDENTITY';end if;
    e:=ah_contacts.evaluate(g,p,q.id);status:=case when e->'eligible'='true'::jsonb then 'draft' else 'review' end;
    if q.id is null then
      identity:=gen_random_uuid();
      insert into ah_contacts.proposals(id,garage,occurrence,status,payload,basis,reason,actor)
        values(identity,g,'manual:'||identity,status,p,e->'basis',e->>'reason',actor) returning * into q;
    else
      update ah_contacts.proposals set payload=p,status=status,basis=e->'basis',reason=e->>'reason',rev=rev+1,
        approved_basis=null,approved_by=null,approved_at=null,defer_until=null,actor=actor,changed=stamp where id=q.id returning * into q;
    end if;
    answer:=jsonb_build_object('ok',true,'proposal',ah_contacts.proposal_view(q));
  else
    select * into q from ah_contacts.proposals where garage=g and id=p_id for update;
    if q.id is null then raise exception 'AH_CONTACT_NOT_FOUND';end if;
    if p_action='claim' and q.claim is not null then
      answer:=jsonb_build_object('ok',false,'reason','Kontakt bereits übergeben; Verlauf prüfen','proposal',ah_contacts.proposal_view(q));
    elsif p_action='confirm' and q.confirmed_at is not null then
      if p_data-array['sent','claim']<>'{}'::jsonb or p_data->'sent' is distinct from 'true'::jsonb or
        p_data->>'claim' is not null and p_data->>'claim' is distinct from q.claim::text then raise exception 'AH_CONTACT_CONFIRM';end if;
      answer:=jsonb_build_object('ok',true,'alreadyConfirmed',true,'proposal',ah_contacts.proposal_view(q));
    else
      if q.rev is distinct from p_rev then raise exception 'AH_CONTACT_CONFLICT';end if;
      if p_action in ('approve','claim') then
        if (p_action='approve' and (p_data<>'{"reviewed":true}'::jsonb)) or (p_action='claim' and p_data<>'{}'::jsonb) then raise exception 'AH_CONTACT_ATTESTATION';end if;
        e:=ah_contacts.evaluate(g,q.payload,q.id);
        if q.status not in ('draft','proposal','approved') or e->'eligible'<>'true'::jsonb or q.basis is distinct from e->'basis' or
          (p_action='claim' and (q.status<>'approved' or q.approved_basis is distinct from e->'basis' or not exists(
            select from public.profile pr where pr.id=q.approved_by and pr.rolle='admin' and pr.aktiv is not false and
              (pr.garage_id::text=g or exists(select from ah_core.operation_pairs op where op.live=g and
                op.base=pr.garage_id::text and op.owner_id=pr.id and op.configured_at is not null))))) then
          if q.status not in ('claimed','confirmed','rejected','deferred') then
            update ah_contacts.proposals set status='invalidated',rev=rev+1,reason=case when e->'eligible'='true'::jsonb
              then 'Grundlage geändert: Entwurf neu prüfen' else e->>'reason' end,
              approved_basis=null,approved_by=null,approved_at=null,changed=stamp where id=q.id returning * into q;
          end if;
          answer:=jsonb_build_object('ok',false,'reason',q.reason,'proposal',ah_contacts.proposal_view(q));
        elsif p_action='approve' then
          update ah_contacts.proposals set status='approved',rev=rev+1,approved_basis=e->'basis',approved_by=actor,
            approved_at=stamp,reason='Auswahl, Empfänger und Text freigegeben',changed=stamp where id=q.id returning * into q;
          answer:=jsonb_build_object('ok',true,'proposal',ah_contacts.proposal_view(q));
        else
          update ah_contacts.proposals set status='claimed',rev=rev+1,claim=gen_random_uuid(),claimed_at=stamp,
            reason='An App übergeben; tatsächlichen Versand bestätigen',changed=stamp where id=q.id returning * into q;
          answer:=jsonb_build_object('ok',true,'proposal',ah_contacts.proposal_view(q),'handoff',jsonb_build_object(
            'channel',q.payload->>'channel','dest',e->>'destination','text',q.payload->>'text','subject',q.payload->>'subject'));
        end if;
      elsif p_action='confirm' then
        if p_data-array['sent','claim']<>'{}'::jsonb or p_data->'sent' is distinct from 'true'::jsonb or q.claim is null or q.status<>'claimed' or
          p_data->>'claim' is not null and p_data->>'claim' is distinct from q.claim::text then raise exception 'AH_CONTACT_CONFIRM';end if;
        -- Den tatsächlich erfolgten Kontakt auch nach einer späteren Buchung
        -- historisch bestätigen; dabei keine neue Übergabe erzeugen.
        update ah_contacts.proposals set status='confirmed',confirmed_at=stamp,rev=rev+1,reason='Tatsächlicher Versand bestätigt',changed=stamp where id=q.id returning * into q;
        entry:=jsonb_strip_nulls(jsonb_build_object('at',stamp,'ch',q.payload->>'channel','topic',q.payload->>'topic',
          'purpose',q.payload->>'purpose','job',q.payload->'job','vehicle',q.payload->'vehicle','contactReviewId',q.id,
          'dest',q.approved_basis->>'destination'));
        select s.data,s.rev into profile,profile_rev from public.ah_sales s where s.garage_id=g and s.key='a:'||(q.payload->>'customer') for update;
        p:=coalesce(profile,'{}'::jsonb);
        p:=p||jsonb_build_object('log',(select jsonb_agg(x order by ord) from jsonb_array_elements(
          jsonb_build_array(entry)||case when jsonb_typeof(p->'log')='array' then p->'log' else '[]'::jsonb end
        ) with ordinality a(x,ord) where ord<=30));
        saved:=ah_core.ah_sales_save('a:'||(q.payload->>'customer'),coalesce(profile_rev,0),p);
        answer:=jsonb_build_object('ok',true,'proposal',ah_contacts.proposal_view(q),'profileRev',saved->'rev');
      elsif p_action in ('defer','reject') then
        if q.claim is not null or p_data-array['until','reason']<>'{}'::jsonb or coalesce(length(btrim(p_data->>'reason')),0) not between 1 and 500 then raise exception 'AH_CONTACT_CLOSED';end if;
        dt:=ah_contacts.date_value(p_data->>'until');
        if p_action='defer' and (dt is null or dt<=today) then raise exception 'AH_CONTACT_DEFER';end if;
        update ah_contacts.proposals set status=case when p_action='defer' then 'deferred' else 'rejected' end,
          defer_until=case when p_action='defer' then dt end,reason=btrim(p_data->>'reason'),rev=rev+1,
          approved_basis=null,approved_by=null,approved_at=null,changed=stamp where id=q.id returning * into q;
        answer:=jsonb_build_object('ok',true,'proposal',ah_contacts.proposal_view(q));
      end if;
    end if;
  end if;
  insert into ah_contacts.events(garage,proposal,action,actor,details) values(g,q.id,p_action,actor,
    jsonb_build_object('input',p_data,'result',answer,'basis',q.basis,'approvedBasis',q.approved_basis));
  insert into ah_contacts.requests(garage,request,actor,arguments,result) values(g,p_request,actor,args,answer);
  return answer;
end $manage$;
-- Optionaler, privater Systemlauf: kein Login wird nachgebildet und keine
-- Nachricht freigegeben. Neue Systemvorschläge haben bewusst keinen Benutzer.
create function ah_contacts.daily_all() returns void language plpgsql security definer set search_path='' as $all$
declare g text;today date:=(clock_timestamp() at time zone 'Europe/Zurich')::date;
begin
  for g in select w.garage_id from public.ah_workshops w where not exists(
    select from ah_contacts.days d where d.garage=w.garage_id and d.day=today and d.dirty=false) order by w.garage_id
  loop perform ah_contacts.daily(g);end loop;
end $all$;
create function ah_contacts.scheduler() returns text language plpgsql stable security definer set search_path='' as $scheduler$
declare active_job boolean:=false;
begin
  if exists(select from pg_extension where extname='pg_cron') and to_regclass('cron.job') is not null then
    execute 'select exists(select from cron.job where jobname=$1 and active and command=$2 and database=current_database())'
      into active_job using 'autohelfer-contact-review-daily','select ah_contacts.daily_all();';
  end if;
  return case when active_job then 'cron' else 'on_open' end;
end $scheduler$;
create function public.ah_contact_manage(p_action text,p_id uuid default null,p_rev bigint default null,p_data jsonb default '{}',p_request uuid default null)
returns jsonb language sql security invoker set search_path='' as $public$
  select ah_contacts.manage(p_action,p_id,p_rev,p_data,p_request)
$public$;
-- Bestehenden Dispatcher gezielt erweitern. Alle bisherigen Fachpfade und deren
-- Rechte bleiben in derselben geprüften Endfassung erhalten.
do $dispatcher$
declare def text:=pg_get_functiondef('public.ah_operation_rpc(text,uuid,text,jsonb)'::regprocedure);
  needle text:='when ''ah_workshop_snapshot'' then';
  addition text:=$case$when 'ah_contact_manage' then
      if p_args-array['p_action','p_id','p_rev','p_data','p_request']<>'{}'::jsonb or not p_args?'p_action' then
        raise exception 'AH_OPERATION_ARGUMENTS' using errcode='22023';
      end if;
      answer:=public.ah_contact_manage(
        p_action=>p_args->>'p_action',p_id=>(p_args->>'p_id')::uuid,p_rev=>(p_args->>'p_rev')::bigint,
        p_data=>case when p_args?'p_data' then nullif(p_args->'p_data','null'::jsonb) else '{}'::jsonb end,
        p_request=>(p_args->>'p_request')::uuid);
    when 'ah_workshop_snapshot' then$case$;
begin
  if strpos(def,needle)=0 or strpos(def,'ah_contact_manage')>0 then raise exception 'AH_CONTACT_DISPATCHER_REVIEW';end if;
  execute replace(def,needle,addition);
end $dispatcher$;
create function ah_contacts.audit_immutable() returns trigger language plpgsql set search_path='' as $audit$
begin raise exception 'AH_CONTACT_AUDIT_IMMUTABLE';end $audit$;
create trigger ah_contact_audit_immutable before update or delete on ah_contacts.events
  for each row execute function ah_contacts.audit_immutable();
-- Funktionen erhalten standardmässig PUBLIC EXECUTE. Auch bei Kenntnis von
-- Garagenschlüsseln darf kein privater Auswerte-/Tageslauf direkt aufrufbar sein.
do $acl$
declare fn record;
begin
  for fn in select oid::regprocedure as signature from pg_proc where pronamespace='ah_contacts'::regnamespace loop
    execute format('revoke all on function %s from public,anon,authenticated',fn.signature);
  end loop;
end $acl$;
revoke all on function public.ah_contact_manage(text,uuid,bigint,jsonb,uuid) from public,anon,authenticated;
grant execute on function ah_contacts.manage(text,uuid,bigint,jsonb,uuid),public.ah_contact_manage(text,uuid,bigint,jsonb,uuid) to authenticated;
-- Keine Erweiterung nachinstallieren. Nur eine bereits verfügbare pg_cron-
-- Installation verwenden. Der stündliche Wecker ist von der Cron-Zeitzone
-- unabhängig; daily_all verarbeitet nur neue Zürcher Tage oder Änderungen.
do $cron$
begin
  if exists(select from pg_extension where extname='pg_cron') and
    to_regprocedure('cron.schedule(text,text,text)') is not null and ah_contacts.scheduler()<>'cron' then
    execute 'select cron.schedule($1,$2,$3)' using 'autohelfer-contact-review-daily','7 * * * *','select ah_contacts.daily_all();';
  end if;
end $cron$;
notify pgrst,'reload schema';
commit;
