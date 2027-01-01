begin;
-- Unverbindliche Anfragen bleiben ausserhalb von Werkstatt, Kalender, Kundenakten und Exporten.
create schema ah_inquiries;
revoke all on schema ah_inquiries from public,anon,authenticated;
grant usage on schema ah_inquiries to anon,authenticated;

-- Kein Eintrag oder kein Schlüssel bedeutet ausgeschaltet. Der freigegebene
-- Kontakt kommt ausschliesslich aus dieser Einstellung, nie aus dem Profil.
create table ah_inquiries.settings (
  garage text primary key references public.ah_workshops(garage_id),
  rev integer not null check (rev>0),
  actor uuid not null,
  public_key text unique check (public_key ~ '^[0-9a-f]{64}$'),
  name text not null,
  contact text not null,
  privacy text not null
);
create table ah_inquiries.items (
  garage text not null references ah_inquiries.settings(garage),
  id uuid not null default gen_random_uuid(),
  request_id uuid not null,
  rev integer not null default 1,
  state text not null default 'received' check (state in ('received','review','offered','booked','closed')),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  expires_at timestamptz not null,
  actor uuid,
  customer bigint,
  vehicle bigint,
  job bigint,
  data jsonb not null,
  notice jsonb not null,
  primary key (garage,id),
  unique (garage,request_id),
  check ((vehicle is null or customer is not null) and (job is null or vehicle is not null)
         and (state<>'booked' or job is not null))
);
create unique index inquiry_booking on ah_inquiries.items(garage,job) where state='booked';
create index inquiry_received on ah_inquiries.items(garage,created_at);
create index inquiry_expiry on ah_inquiries.items(expires_at);

-- Wiederholschutz für interne Befehle ohne Kopien der Eingaben oder des Links.
create table ah_inquiries.receipts (
  garage text not null references ah_inquiries.settings(garage),
  request_id uuid not null,
  actor uuid not null,
  digest bytea not null,
  expires_at timestamptz not null,
  primary key (garage,request_id)
);
create index inquiry_receipt_expiry on ah_inquiries.receipts(expires_at);
alter table ah_inquiries.settings enable row level security;
alter table ah_inquiries.items enable row level security;
alter table ah_inquiries.receipts enable row level security;
revoke all on all tables in schema ah_inquiries from public,anon,authenticated;

create function ah_inquiries.purge(g text) returns void
language plpgsql security invoker set search_path='' as $$
begin
  delete from ah_inquiries.items where (g is null or garage=g) and expires_at<=statement_timestamp();
  delete from ah_inquiries.receipts where (g is null or garage=g) and expires_at<=statement_timestamp();
end $$;

-- Auch alte Links sperren, sobald die Garage Testbetrieb ist, der Inhaber
-- wechselt oder die freigebende Person keine aktive Adminrolle mehr hat.
create function ah_inquiries.allowed(g text,u uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(
    select from public.profile p left join ah_core.operation_pairs pair on pair.base=p.garage_id::text
    where p.id=u and p.aktiv is true and p.rolle='admin' and
      ((pair.base is null and p.garage_id::text=g) or
       (pair.live=g and pair.owner_id=u and pair.configured_at is not null))
  )
$$;

create function ah_inquiries.notice(s ah_inquiries.settings) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select jsonb_build_object('name',coalesce(s.name,''),'contact',coalesce(s.contact,''),
    'privacy',coalesce(s.privacy,''),'version',coalesce(s.rev,0),
    'consent','Ich stimme der Bearbeitung meiner Angaben durch die Garage zur Klärung dieser Terminanfrage zu.')
$$;

create function ah_inquiries.phone(v text) returns boolean
language sql immutable security invoker set search_path='' as $$
  select length(v)<=32 and v~'^[+]?[0-9 /().-]+$' and length(regexp_replace(v,'[^0-9]','','g')) between 7 and 15
$$;
create function ah_inquiries.email(v text) returns boolean
language sql immutable security invoker set search_path='' as $$
  select length(v)<=160 and v~*'^[a-z0-9_+-]+([.][a-z0-9_+-]+)*@[a-z0-9]([a-z0-9-]*[a-z0-9])?([.][a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
$$;
create function ah_inquiries.field(d jsonb,k text,lim integer,required boolean) returns text
language plpgsql immutable security invoker set search_path='' as $$
declare v text:=coalesce(d->>k,'');
begin
  if (d?k and jsonb_typeof(d->k)<>'string') or length(v)>lim
     or (required and v!~'[^[:space:]]')
     or (case when k in ('note','privacy') then replace(v,E'\n','') else v end)~'[[:cntrl:]]'
     or v~U&'[\200B-\200F\2028-\202E\2066-\2069\FEFF]'
    then raise exception 'AH_INQUIRY_INVALID'; end if;
  return btrim(v);
end $$;

create function ah_inquiries.receive(p_key text,p_request uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  s ah_inquiries.settings;
  payload jsonb;
  old_data jsonb;
  stamp timestamptz;
  phone text;
  email text;
begin
  if p_key is null or length(p_key)<>64 or p_key!~'^[0-9a-f]{64}$'
    then raise exception 'AH_INQUIRY_DISABLED'; end if;
  if p_request is null then
    if p_data is not null then raise exception 'AH_INQUIRY_INVALID'; end if;
    select * into s from ah_inquiries.settings where public_key=p_key;
  else
    -- Prüfen und Einfügen mit Widerruf, Rotation und anderen Einsendungen serialisieren.
    select * into s from ah_inquiries.settings where public_key=p_key for update;
  end if;
  if s.garage is null or not ah_inquiries.allowed(s.garage,s.actor)
    then raise exception 'AH_INQUIRY_DISABLED'; end if;
  perform ah_inquiries.purge(s.garage);
  if p_request is null then return ah_inquiries.notice(s); end if;
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>8192
    then raise exception 'AH_INQUIRY_INVALID'; end if;
  if p_data-array['name','phone','email','vehicle','work','window','plate','alternative','note','loaner','consent','version']<>'{}'
     or p_data->'consent' is distinct from 'true'::jsonb
     or jsonb_typeof(p_data->'version') is distinct from 'number' or p_data->>'version' !~ '^[1-9][0-9]{0,8}$'
     or (p_data?'loaner' and jsonb_typeof(p_data->'loaner')<>'boolean')
    then raise exception 'AH_INQUIRY_INVALID'; end if;
  phone:=ah_inquiries.field(p_data,'phone',32,false);
  email:=ah_inquiries.field(p_data,'email',160,false);
  if (phone='' and email='') or (phone<>'' and not ah_inquiries.phone(phone))
     or (email<>'' and not ah_inquiries.email(email))
    then raise exception 'AH_INQUIRY_INVALID'; end if;
  payload:=jsonb_build_object(
    'name',ah_inquiries.field(p_data,'name',100,true),'phone',phone,'email',email,
    'vehicle',ah_inquiries.field(p_data,'vehicle',100,true),'work',ah_inquiries.field(p_data,'work',300,true),
    'window',ah_inquiries.field(p_data,'window',100,true),'plate',ah_inquiries.field(p_data,'plate',20,false),
    'alternative',ah_inquiries.field(p_data,'alternative',100,false),'note',ah_inquiries.field(p_data,'note',500,false),
    'loaner',coalesce(p_data->'loaner','false'::jsonb),'consent',true,'version',p_data->'version');
  select data into old_data from ah_inquiries.items where garage=s.garage and request_id=p_request;
  if found then
    if old_data<>payload then raise exception 'AH_INQUIRY_RETRY'; end if;
    return '{"ok":true}'::jsonb;
  end if;
  if payload->'version'<>to_jsonb(s.rev) then raise exception 'AH_INQUIRY_VERSION'; end if;
  stamp:=clock_timestamp();
  -- Ein gemeinsames Limit pro Garage verrät nichts über bekannte Kontakte.
  -- Kein Speichern von IP-Adressen oder Fingerabdrücken der Geräte.
  if (select count(*)>=80 or count(*) filter(where created_at>stamp-interval '10 minutes')>=10
      from ah_inquiries.items where garage=s.garage and created_at>stamp-interval '24 hours')
    then raise exception 'AH_INQUIRY_RATE'; end if;
  insert into ah_inquiries.items(garage,request_id,data,notice,created_at,updated_at,expires_at)
    values (s.garage,p_request,payload,ah_inquiries.notice(s),stamp,stamp,stamp+interval '2160 hours');
  return '{"ok":true}'::jsonb;
end $$;

-- Für die reine Fahrzeugzuordnung gelten dieselben Halterregeln wie bei
-- öffentlichen Terminlinks. Ein separat deaktivierter Eintrag bleibt gesperrt.
create function ah_inquiries.current_owner(g text,c bigint,v bigint) returns boolean
language sql stable strict security invoker set search_path='' as $$
  select ah_approvals.current_owner(g,jsonb_build_object('kundeId',c,'fahrzeugId',v,'status','offen'))
    and exists(select from public.ah_workshops w where w.garage_id=g
      and exists(select from jsonb_array_elements(w.document->'kunden') k where k->>'id'=c::text and k->>'aktiv' is distinct from 'false')
      and exists(select from jsonb_array_elements(w.document->'fahrzeuge') f where f->>'id'=v::text and f->>'aktiv' is distinct from 'false'))
$$;

-- Wie im Eingang mehrere ausgewählte Arbeiten getrennt erkennen. Ist
-- keine eindeutig, vor jeder Einladung für dieses Fahrzeug zuerst klären.
create function ah_inquiries.matches_topic(work text,topic text) returns boolean
language sql immutable security invoker set search_path='' as $$
  select coalesce(bool_or(case
    when part in ('service','entretien','servizio') then topic='service'
    when part in ('mfk','mfk-vorbereitung','mfk vorbereitung','expertise','collaudo') then topic='mfk'
    when part in ('radwechsel','räderwechsel','reifenwechsel','saisonwechsel','changement de roues','cambio ruote') then topic='wheels'
  end),true)
  from (select lower(translate(btrim(x),'Ä','ä')) part from unnest(string_to_array(work,',')) x) parts
$$;

-- Die Tagesprüfung und die Entwürfe bleiben unverändert. Der gemeinsame
-- Werkstattschlüssel serialisiert die Zuordnung mit Freigabe und Übergabe.
create index inquiry_invite on ah_inquiries.items(garage,customer,vehicle)
  where state in ('received','review','offered') and vehicle is not null;
create function ah_inquiries.guard_invite() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  c bigint:=(new.payload->>'customer')::bigint;
  v bigint:=(new.payload->>'vehicle')::bigint;
  topic text:=new.payload->>'topic';
begin
  if exists(select from ah_inquiries.items i where i.garage=new.garage and i.customer=c and i.vehicle=v
    and i.state in ('received','review','offered') and i.expires_at>clock_timestamp()
    and ah_inquiries.matches_topic(i.data->>'work',topic))
    and not exists(select from ah_core.operation_pairs where base=new.garage)
    and ah_inquiries.current_owner(new.garage,c,v)
    then raise exception 'AH_INQUIRY_OPEN'; end if;
  return new;
end $$;
create trigger ah_inquiry_invite before update of status on ah_contacts.proposals
for each row when (new.payload->>'purpose'='appointment_invite' and new.status in ('approved','claimed'))
execute function ah_inquiries.guard_invite();

-- Nur ein bereits geplanter, passender Auftrag kann als gebucht markiert werden.
-- Kein Schreibzugriff auf Kunden, Fahrzeuge, Aufträge oder Terminlinks.
create function ah_inquiries.check_links(g text,c bigint,v bigint,j bigint,book boolean,plan jsonb,confirmed boolean)
returns void language plpgsql security invoker set search_path='' as $$
declare doc jsonb; a jsonb; hours text;
begin
  if book and j is null then raise exception 'AH_INQUIRY_BOOKING'; end if;
  if c is null and v is null and j is null then return; end if;
  select document into doc from public.ah_workshops where garage_id=g for share;
  if ah_inquiries.current_owner(g,c,v) is not true then raise exception 'AH_INQUIRY_LINK'; end if;
  if j is null then return; end if;
  select jsonb_agg(x)->0 into a from jsonb_array_elements(doc->'auftraege') x
    where x->>'id'=j::text having count(*)=1;
  if a->>'kundeId' is distinct from c::text or a->>'fahrzeugId' is distinct from v::text
     or ah_approvals.allowed(a) is not true or a->>'schnellinfo' is not null or a->>'internFahrzeugId' is not null
     or a->>'status' not in ('geplant','offen')
    then raise exception 'AH_INQUIRY_LINK'; end if;
  if book then
    hours:=replace(a->>'geplantH',',','.');
    -- Mit der tatsächlich gezeigten Planbasis vergleichen, auch für bereits
    -- bestätigte Termine. Eine Verschiebung erfordert eine neue Prüfung.
    if plan is distinct from ah_approvals.plan(a)
       or (confirmed is not true and ah_contacts.confirmation(g,a) is null)
       or a->>'status' is distinct from 'geplant'
       or nullif(a->>'eingetroffenAm','') is not null or nullif(a->>'abgeholtAm','') is not null
       or (ah_contacts.date_value(a->>'datum')>=(clock_timestamp() at time zone 'Europe/Zurich')::date) is not true
       or coalesce(a->>'ankunft','')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$'
       or not (case when hours~'^[0-9]{1,5}([.][0-9]{1,9})?$' then hours::numeric>0 else false end)
       or exists(select from ah_inquiries.items where garage=g and job=j and state='booked')
       or exists(select from ah_approvals.bookings where garage=g and job=j and revoked is null
                 and chosen is null and expires>clock_timestamp())
       or exists(select from public.ah_workshop_sessions where garage_id=g and order_id=j and voided_at is null)
      then raise exception 'AH_INQUIRY_BOOKING'; end if;
  end if;
end $$;

-- Der letzte Terminlink zum selben Auftrag, Kunden und Fahrzeug seit Eingang.
-- Weder Auswahlcode noch Slots oder Mitarbeiterdaten werden übernommen.
create function ah_inquiries.last_link(g text,c bigint,v bigint,j bigint,since_at timestamptz) returns jsonb
language sql stable strict security invoker set search_path='' as $$
  select jsonb_build_object('expires',b.expires,'revoked',b.revoked,'chosen',b.chosen)
  from ah_approvals.bookings b where b.garage=g and b.job=j and b.created>=since_at
    and b.basis->>0=c::text and b.basis->>1=v::text
  order by b.created desc,b.id limit 1
$$;

create function ah_inquiries.change_item(g text,u uuid,d jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare
  r ah_inquiries.items;
  target text:=d->>'state';
  c bigint;
  v bigint;
  j bigint;
  same_links boolean;
  link jsonb;
  stamp timestamptz;
begin
  if d-array['id','rev','state','customer','vehicle','job','plan','confirmed']<>'{}'
     or (target is distinct from 'booked' and d?|array['plan','confirmed'])
     or (d?'confirmed' and d->'confirmed'<>'true'::jsonb)
     or not d?&array['customer','vehicle','job']
     or coalesce(d->>'id','')!~*'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
     or exists(select from jsonb_each(d) f where f.key in ('customer','vehicle','job') and f.value<>'null' and
           (jsonb_typeof(f.value)<>'number' or f.value::text!~'^[1-9][0-9]{0,15}$' or f.value>'9007199254740991'::jsonb))
    then raise exception 'AH_INQUIRY_INVALID'; end if;
  c:=(d->>'customer')::bigint;
  v:=(d->>'vehicle')::bigint;
  j:=(d->>'job')::bigint;
  select * into r from ah_inquiries.items where garage=g and id=(d->>'id')::uuid for update;
  if not found or (d->>'rev')::integer<>r.rev or r.expires_at<=clock_timestamp()
    then raise exception 'AH_INQUIRY_STALE'; end if;
  same_links:=row(c,v,j) is not distinct from row(r.customer,r.vehicle,r.job);
  if coalesce(target,'') not in ('received','review','offered','booked','closed')
     or r.state='closed' or (r.state='booked' and (target<>'closed' or not same_links))
     or (target='received' and r.state<>'received') or (r.state=target and same_links)
    then raise exception 'AH_INQUIRY_STATE'; end if;
  if target='offered' then
    if v is null then raise exception 'AH_INQUIRY_LINK'; end if;
    link:=ah_inquiries.last_link(g,c,v,j,r.created_at);
    if link->>'chosen' is null and (link->>'revoked' is not null or (link->>'expires')::timestamptz<=clock_timestamp())
      then raise exception 'AH_INQUIRY_BOOKING'; end if;
  end if;
  -- Auch nach einem Halterwechsel muss man einen Vorgang ohne Neuzuordnung abschliessen können.
  if target<>'closed' or not same_links then
    perform ah_inquiries.check_links(g,c,v,j,target='booked',d->'plan',d->'confirmed'='true'::jsonb);
  end if;
  stamp:=clock_timestamp();
  update ah_inquiries.items set state=target,customer=c,vehicle=v,job=j,actor=u,updated_at=stamp,rev=rev+1,
    expires_at=case when target in ('booked','closed') then least(expires_at,stamp+interval '720 hours') else expires_at end
    where garage=g and id=r.id;
end $$;

create function ah_inquiries.configure(g text,u uuid,d jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare
  s ah_inquiries.settings;
  enabled boolean;
  label text;
  contact text;
  privacy text;
  token text;
begin
  if d-array['rev','enabled','name','contact','privacy','rotate']<>'{}'
     or jsonb_typeof(d->'enabled') is distinct from 'boolean'
     or (d?'rotate' and jsonb_typeof(d->'rotate')<>'boolean')
    then raise exception 'AH_INQUIRY_INVALID'; end if;
  select * into s from ah_inquiries.settings where garage=g for update;
  if (d->>'rev')::integer<>coalesce(s.rev,0) then raise exception 'AH_INQUIRY_STALE'; end if;
  enabled:=(d->>'enabled')::boolean;
  label:=ah_inquiries.field(d,'name',100,enabled);
  contact:=ah_inquiries.field(d,'contact',160,enabled);
  privacy:=ah_inquiries.field(d,'privacy',500,enabled);
  if enabled then
    if not (ah_inquiries.phone(contact) or ah_inquiries.email(contact))
      then raise exception 'AH_INQUIRY_INVALID'; end if;
    token:=s.public_key;
    if token is null or d->'rotate'='true'::jsonb or not ah_inquiries.allowed(g,s.actor) then
      token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    end if;
  end if;
  insert into ah_inquiries.settings(garage,rev,actor,public_key,name,contact,privacy)
    values(g,coalesce(s.rev,0)+1,u,token,label,contact,privacy)
    on conflict(garage) do update set rev=excluded.rev,actor=excluded.actor,public_key=excluded.public_key,
      name=excluded.name,contact=excluded.contact,privacy=excluded.privacy;
end $$;

create function ah_inquiries.inbox(g text) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare s ah_inquiries.settings; entries jsonb;
begin
  select * into s from ah_inquiries.settings where garage=g;
  if s.public_key is not null and not ah_inquiries.allowed(g,s.actor) then s.public_key:=null; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'rev',r.rev,'state',r.state,'createdAt',r.created_at,'updatedAt',r.updated_at,
    'expiresAt',r.expires_at,'customer',r.customer,'vehicle',r.vehicle,'job',r.job,'data',r.data,
    'lastLink',ah_inquiries.last_link(r.garage,r.customer,r.vehicle,r.job,r.created_at)
  ) order by r.created_at desc,r.id),'[]'::jsonb) into entries
    from ah_inquiries.items r where r.garage=g and r.expires_at>clock_timestamp();
  return jsonb_build_object('rows',entries,'settings',(ah_inquiries.notice(s)-'version')||
    jsonb_build_object('enabled',s.public_key is not null,'rev',coalesce(s.rev,0),'key',s.public_key));
end $$;

create function ah_inquiries.manage(p_garage text,p_actor uuid,p_action text,p_data jsonb,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  previous_scope text:=coalesce(current_setting('autohelfer.live',true),'');
  ctx jsonb;
  receipt ah_inquiries.receipts;
  fingerprint bytea;
begin
  -- Wie bei ah_garage_settings nur den angeforderten Bereich prüfen und den Kontext zurücksetzen.
  if p_actor is null or p_actor is distinct from auth.uid() or nullif(p_garage,'') is null
     or (previous_scope<>'' and previous_scope<>p_garage) or not ah_inquiries.allowed(p_garage,p_actor)
    then raise exception 'AH_INQUIRY_DENIED' using errcode='42501'; end if;
  if p_garage like 'live-%' then perform ah_core.operation_bind(p_garage,p_actor); end if;
  ctx:=public._ah_context();
  if p_garage like 'live-%' then perform set_config('autohelfer.live',previous_scope,true); end if;
  if ctx->>'garage' is distinct from p_garage or (ctx->>'admin')::boolean is not true
     or not exists(select from public.ah_workshops where garage_id=p_garage)
    then raise exception 'AH_INQUIRY_DENIED' using errcode='42501'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>8192
     or coalesce(p_action,'') not in ('list','configure','update')
    then raise exception 'AH_INQUIRY_INVALID'; end if;
  if p_action='list' then
    if p_data<>'{}' then raise exception 'AH_INQUIRY_INVALID'; end if;
    perform ah_inquiries.purge(p_garage);
    return ah_inquiries.inbox(p_garage);
  end if;
  if p_request_id is null or jsonb_typeof(p_data->'rev') is distinct from 'number'
     or p_data->>'rev'!~'^(0|[1-9][0-9]{0,8})$'
    then raise exception 'AH_INQUIRY_INVALID'; end if;
  -- Gleiche Transaktionssperre wie bei Werkstattänderungen und Terminlinks.
  perform pg_advisory_xact_lock(hashtextextended(p_garage,0));
  if not ah_inquiries.allowed(p_garage,p_actor) then raise exception 'AH_INQUIRY_DENIED' using errcode='42501'; end if;
  -- Gleiche Sperrreihenfolge wie bei öffentlicher Einsendung vor einer Löschung.
  perform from ah_inquiries.settings where garage=p_garage for update;
  perform ah_inquiries.purge(p_garage);
  fingerprint:=sha256(convert_to(jsonb_build_array(p_action,p_data)::text,'UTF8'));
  select * into receipt from ah_inquiries.receipts where garage=p_garage and request_id=p_request_id;
  if found then
    if receipt.actor<>p_actor or receipt.digest<>fingerprint then raise exception 'AH_INQUIRY_RETRY'; end if;
    return ah_inquiries.inbox(p_garage);
  end if;
  if p_action='configure' then
    perform ah_inquiries.configure(p_garage,p_actor,p_data);
  else
    perform ah_inquiries.change_item(p_garage,p_actor,p_data);
  end if;
  insert into ah_inquiries.receipts(garage,request_id,actor,digest,expires_at)
    values(p_garage,p_request_id,p_actor,fingerprint,clock_timestamp()+interval '720 hours');
  return ah_inquiries.inbox(p_garage);
end $$;

create function public.ah_anfrage_public(p_key text,p_request uuid default null,p_data jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
  select ah_inquiries.receive(p_key,p_request,p_data)
$$;
create function public.ah_anfragen_v1(p_garage text,p_actor uuid,p_action text,p_data jsonb default '{}',p_request_id uuid default null)
returns jsonb language sql security invoker set search_path='' as $$
  select ah_inquiries.manage(p_garage,p_actor,p_action,p_data,p_request_id)
$$;
revoke all on all functions in schema ah_inquiries from public,anon,authenticated;
revoke all on function public.ah_anfrage_public(text,uuid,jsonb),
  public.ah_anfragen_v1(text,uuid,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function ah_inquiries.receive(text,uuid,jsonb),
  public.ah_anfrage_public(text,uuid,jsonb) to anon,authenticated;
grant execute on function ah_inquiries.manage(text,uuid,text,jsonb,uuid),
  public.ah_anfragen_v1(text,uuid,text,jsonb,uuid) to authenticated;

-- Keine Erweiterung installieren. Auch ohne Zugriff auf den Eingang minütlich
-- löschen, wenn pg_cron vorhanden ist. Abgelaufene Angaben nie ausliefern.
do $expiry$
begin
  if exists(select from pg_extension where extname='pg_cron') then
    perform cron.schedule('autohelfer-inquiry-expiry','* * * * *','select ah_inquiries.purge(null);');
  end if;
end $expiry$;
notify pgrst,'reload schema';
commit;
