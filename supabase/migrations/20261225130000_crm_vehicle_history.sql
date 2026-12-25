-- Private Fahrzeugakte; kein Versand und keine Übernahme ungeprüfter Altwerte.
begin;
create schema ah_vehicles;
revoke all on schema ah_vehicles from public,anon,authenticated;
grant usage on schema ah_vehicles to authenticated;
create function ah_vehicles.mode(g text) returns text language sql stable security definer set search_path='' as $$
  select case when exists(select from ah_core.operation_pairs where live=g and configured_at is not null) then 'live'
    when exists(select from ah_core.operation_pairs where base=g) then 'test' else 'standard' end
$$;
create table ah_vehicles.heads(garage text references public.ah_workshops(garage_id),vehicle bigint,rev bigint not null default 0,
  owner_rev bigint not null default 1,owner_basis jsonb not null,legacy_sold text not null default 'unknown' check(legacy_sold in ('yes','no','unknown')),primary key(garage,vehicle));
create table ah_vehicles.periods(id uuid primary key default gen_random_uuid(),garage text,vehicle bigint,state text not null check(state in ('owned','sold')),
  data jsonb not null,actor uuid not null,created timestamptz not null default clock_timestamp(),changed timestamptz not null default clock_timestamp(),foreign key(garage,vehicle) references ah_vehicles.heads(garage,vehicle));
create unique index ah_one_owned_vehicle on ah_vehicles.periods(garage,vehicle) where state='owned';
create table ah_vehicles.promises(id uuid primary key default gen_random_uuid(),garage text,vehicle bigint,owner_rev bigint not null,
  data jsonb not null,actor uuid not null,created timestamptz not null default clock_timestamp(),changed timestamptz not null default clock_timestamp(),foreign key(garage,vehicle) references ah_vehicles.heads(garage,vehicle));
create table ah_vehicles.notes(id uuid primary key default gen_random_uuid(),garage text,vehicle bigint,text text not null,actor uuid not null,at timestamptz not null default clock_timestamp(),foreign key(garage,vehicle) references ah_vehicles.heads(garage,vehicle));
create table ah_vehicles.documents(id uuid primary key default gen_random_uuid(),garage text,vehicle bigint,period uuid references ah_vehicles.periods(id),job bigint not null,
  kind text not null check(kind in ('internal','free')),number text not null,status text not null check(status in ('draft','final','void')),
  rev bigint not null default 1,cost_rev integer,data jsonb not null,actor uuid not null,at timestamptz not null default clock_timestamp(),foreign key(garage,vehicle) references ah_vehicles.heads(garage,vehicle),unique(garage,number));
create unique index ah_one_internal_document on ah_vehicles.documents(garage,job) where kind='internal' and status<>'void';
create unique index ah_one_free_document on ah_vehicles.documents(garage,job) where kind='free' and status='final';
create table ah_vehicles.redemptions(id uuid primary key default gen_random_uuid(),garage text,vehicle bigint,promise uuid not null references ah_vehicles.promises(id),
  job bigint not null,qty integer not null check(qty>0),status text not null check(status in ('active','reversed')),bill bigint,document uuid references ah_vehicles.documents(id),
  data jsonb not null,actor uuid not null,at timestamptz not null default clock_timestamp(),reversed_at timestamptz,reason text,foreign key(garage,vehicle) references ah_vehicles.heads(garage,vehicle));
create unique index ah_one_promise_job on ah_vehicles.redemptions(garage,promise,job) where status='active';
create table ah_vehicles.numbers(garage text references public.ah_workshops(garage_id),kind text,year integer,n bigint not null,primary key(garage,kind,year));
create table ah_vehicles.requests(garage text references public.ah_workshops(garage_id),request uuid,actor uuid not null,args jsonb not null,result jsonb not null,primary key(garage,request));
create table ah_vehicles.events(id bigint generated always as identity primary key,garage text,vehicle bigint,action text not null,actor uuid,at timestamptz not null default clock_timestamp(),data jsonb not null);
create table ah_vehicles.stock_sources(garage text,source text,vehicle bigint,period uuid not null references ah_vehicles.periods(id),source_rev integer not null,snapshot jsonb not null,actor uuid not null,at timestamptz not null default clock_timestamp(),primary key(garage,source),foreign key(garage,vehicle) references ah_vehicles.heads(garage,vehicle));
do $private$
declare t text;
begin
  foreach t in array array['heads','periods','promises','notes','documents','redemptions','numbers','requests','events','stock_sources'] loop
    execute format('alter table ah_vehicles.%I enable row level security',t);
    execute format('revoke all on ah_vehicles.%I from public,anon,authenticated',t);
  end loop;
end $private$;
create function ah_vehicles.owner_basis(f jsonb) returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('customer',f->'kundeId','vin',regexp_replace(upper(coalesce(f->>'vin','')),'[[:space:]]','','g'),
    'history',f->'besitzHistory','deleted',f->'geloescht','inactive',f->>'status'='inaktiv')
$$;
insert into ah_vehicles.heads(garage,vehicle,owner_basis)
select w.garage_id,(f->>'id')::bigint,ah_vehicles.owner_basis(f) from public.ah_workshops w,
  lateral jsonb_array_elements(case when jsonb_typeof(w.document->'fahrzeuge')='array' then w.document->'fahrzeuge' else '[]'::jsonb end) f
where f->>'id' ~ '^[1-9][0-9]{0,15}$' on conflict do nothing;
create function ah_vehicles.owner_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare f jsonb;b jsonb;h ah_vehicles.heads;
begin
  for f in select x from jsonb_array_elements(new.document->'fahrzeuge') x loop
    if coalesce(f->>'id','')!~'^[1-9][0-9]{0,15}$' then continue;end if;b:=ah_vehicles.owner_basis(f);
    select * into h from ah_vehicles.heads where garage=new.garage_id and vehicle=(f->>'id')::bigint for update;
    if not found then insert into ah_vehicles.heads(garage,vehicle,owner_basis) values(new.garage_id,(f->>'id')::bigint,b);
    elsif h.owner_basis is distinct from b then
      update ah_vehicles.heads set owner_basis=b,owner_rev=owner_rev+1,rev=rev+1 where garage=h.garage and vehicle=h.vehicle;
      insert into ah_vehicles.events(garage,vehicle,action,actor,data) values(h.garage,h.vehicle,'owner_changed',auth.uid(),jsonb_build_object('before',h.owner_basis,'after',b));
    end if;
  end loop;
  for h in select * from ah_vehicles.heads where garage=new.garage_id and not exists(select from jsonb_array_elements(new.document->'fahrzeuge') x where x->>'id'=vehicle::text) for update loop
    if h.owner_basis is distinct from '{"missing":true}'::jsonb then update ah_vehicles.heads set owner_basis='{"missing":true}',owner_rev=owner_rev+1,rev=rev+1 where garage=h.garage and vehicle=h.vehicle;end if;
  end loop;return new;
end $$;
create function ah_vehicles.owner_consistent(f jsonb) returns boolean language sql immutable set search_path='' as $$
  select case when not f ? 'besitzHistory' then true when jsonb_typeof(f->'besitzHistory') is distinct from 'array' then false
    when f->'besitzHistory'='[]'::jsonb then true else
      (select count(*)=1 and bool_and(x->'kundeId' is not distinct from f->'kundeId') from jsonb_array_elements(f->'besitzHistory') x where nullif(x->>'bis','') is null) end
$$;
create function ah_vehicles.identity_valid(g text,fid bigint) returns boolean language sql stable set search_path='' as $$
  select count(*)=1 and coalesce(bool_and(f->>'geloescht' is distinct from 'true' and f->>'status' is distinct from 'inaktiv' and ah_vehicles.owner_consistent(f) and
    (nullif(regexp_replace(upper(f->>'vin'),'[[:space:]]','','g'),'') is null or not exists(select from jsonb_array_elements(w.document->'fahrzeuge') x where x->'id'<>f->'id' and x->>'geloescht' is distinct from 'true' and regexp_replace(upper(x->>'vin'),'[[:space:]]','','g')=regexp_replace(upper(f->>'vin'),'[[:space:]]','','g')))),false)
  from public.ah_workshops w,lateral jsonb_array_elements(w.document->'fahrzeuge') f where w.garage_id=g and f->>'id'=fid::text
$$;
create function ah_vehicles.eligible(p ah_vehicles.promises) returns boolean language sql stable set search_path='' as $$
  select coalesce(p.data->>'state'='active' and p.owner_rev=h.owner_rev and p.data->'buyer'=h.owner_basis->'customer' and
    coalesce(h.owner_basis->>'deleted','false')<>'true' and coalesce(h.owner_basis->>'inactive','false')<>'true' and
    (p.data->>'validFrom' is null or p.data->>'validFrom'<=(clock_timestamp() at time zone 'Europe/Zurich')::date::text) and
    (p.data->>'validUntil' is null or p.data->>'validUntil'>=(clock_timestamp() at time zone 'Europe/Zurich')::date::text) and
    ah_vehicles.identity_valid(p.garage,p.vehicle) and
    exists(select from public.ah_workshops w,lateral jsonb_array_elements(w.document->'kunden') k where w.garage_id=p.garage and k->'id'=p.data->'buyer' and k->>'geloescht' is distinct from 'true' and k->>'status' is distinct from 'inaktiv') and
    (p.data->>'period' is null or exists(select from ah_vehicles.periods t where t.id=(p.data->>'period')::uuid and t.garage=p.garage and t.vehicle=p.vehicle and t.state='sold' and t.data->'buyer'=p.data->'buyer')),false)
  from ah_vehicles.heads h where h.garage=p.garage and h.vehicle=p.vehicle
$$;
create function ah_vehicles.remaining(p ah_vehicles.promises) returns integer language sql stable set search_path='' as $$
  select (p.data->>'qty')::integer-coalesce(sum(qty) filter(where status='active'),0)::integer from ah_vehicles.redemptions where promise=p.id
$$;
create function ah_vehicles.state(g text,fid bigint) returns jsonb language plpgsql stable security definer set search_path='' as $$
#variable_conflict use_variable
declare h ah_vehicles.heads;period ah_vehicles.periods;plist jsonb;last_sale jsonb;sold text;cost numeric;incomplete boolean;
begin
  select * into h from ah_vehicles.heads where garage=g and vehicle=fid;
  select * into period from ah_vehicles.periods where garage=g and vehicle=fid order by (state='owned') desc,data->>'boughtOn' desc,created desc limit 1;
  select jsonb_build_object('date',data->'soldOn','warranty',data->'warranty') into last_sale from ah_vehicles.periods where garage=g and vehicle=fid and state='sold' order by data->>'soldOn' desc,created desc limit 1;
  sold:=case when last_sale is not null then 'yes' else h.legacy_sold end;
  select coalesce(jsonb_agg(p.data||jsonb_build_object('id',p.id,'ownerRev',p.owner_rev,'remaining',ah_vehicles.remaining(p),
    'eligible',coalesce(ah_vehicles.eligible(p),false) and ah_vehicles.remaining(p)>0,'reason',case when not coalesce(ah_vehicles.eligible(p),false) then 'Halter, Periode oder Gültigkeit erneut prüfen' when ah_vehicles.remaining(p)<=0 then 'Bereits eingelöst' else '' end,
    'createdAt',p.created,'changedAt',p.changed) order by p.created),'[]') into plist from ah_vehicles.promises p where garage=g and vehicle=fid;
  select coalesce(sum((data->>'totalCHF')::numeric) filter(where status='final'),0),coalesce(bool_or(status='draft'),false) into cost,incomplete from ah_vehicles.documents where garage=g and ah_vehicles.documents.period=period.id and kind='internal' and status<>'void';
  if exists(select from public.ah_workshops w,lateral jsonb_array_elements(w.document->'auftraege') a where w.garage_id=g and a->>'internFahrzeugId'=fid::text and a->>'geloescht' is distinct from 'true' and
    (ah_contacts.date_value(a->>'datum') is null or a->>'datum'>=period.data->>'boughtOn' and (period.data->>'soldOn' is null or a->>'datum'<=period.data->>'soldOn')) and
    not exists(select from ah_vehicles.documents d where d.garage=g and d.job=(a->>'id')::bigint and d.kind='internal' and d.status<>'void')) then incomplete:=true;end if;
  return jsonb_build_object('garage',g,'actor',auth.uid(),'mode',ah_vehicles.mode(g),'vehicle',fid,'rev',h.rev,'ownerRev',h.owner_rev,
    'serverNow',clock_timestamp(),'day',(clock_timestamp() at time zone 'Europe/Zurich')::date,
    'summary',jsonb_build_object('soldByUs',coalesce(sold,'unknown'),'stockState',coalesce(period.state,'unknown'),'currentPeriod',period.id,'lastSale',last_sale,
      'openServices',(select coalesce(sum((x->>'remaining')::integer),0) from jsonb_array_elements(plist) x where x->'eligible'='true'::jsonb and x->>'kind'='service'),
      'purchaseCHF',period.data->'purchaseCHF','internalCHF',case when not incomplete and period.id is not null then cost end,
      'totalCHF',case when not incomplete and period.data->>'purchaseCHF' is not null then (period.data->>'purchaseCHF')::numeric+cost end,'incomplete',incomplete or period.id is null),
    'periods',coalesce((select jsonb_agg(data||jsonb_build_object('id',id,'state',state,'createdAt',created,'changedAt',changed) order by data->>'boughtOn',created) from ah_vehicles.periods where garage=g and vehicle=fid),'[]'),
    'promises',plist,'notes',coalesce((select jsonb_agg(jsonb_build_object('id',id,'text',text,'at',at,'actor',actor) order by at) from ah_vehicles.notes where garage=g and vehicle=fid),'[]'),
    'documents',coalesce((select jsonb_agg(jsonb_build_object('id',id,'kind',kind,'number',number,'status',status,'job',job,'period',ah_vehicles.documents.period,'rev',rev,'costRev',cost_rev,'data',data,'snapshot',data,'date',data->'date','complete',data->'complete','total',data->'totalCHF','at',at,'actor',actor) order by at) from ah_vehicles.documents where garage=g and vehicle=fid),'[]'),
    'redemptions',coalesce((select jsonb_agg(jsonb_build_object('id',id,'promise',promise,'job',job,'qty',qty,'status',status,'bill',bill,'document',document,'at',at,'reversedAt',reversed_at,'reason',reason) order by at) from ah_vehicles.redemptions where garage=g and vehicle=fid),'[]'));
end $$;
create function ah_vehicles.number(g text,k text) returns text language plpgsql set search_path='' as $$
declare y integer:=extract(year from clock_timestamp() at time zone 'Europe/Zurich');value bigint;
begin
  insert into ah_vehicles.numbers values(g,k,y,1) on conflict(garage,kind,year) do update set n=ah_vehicles.numbers.n+1 returning n into value;
  return (case when k='internal' then 'INT-' else 'GL-' end)||y||'-'||lpad(value::text,4,'0');
end $$;
create function ah_vehicles.job(g text,jid bigint) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a jsonb;n integer;
begin
  select count(*),jsonb_agg(x)->0 into n,a from public.ah_workshops w,lateral jsonb_array_elements(w.document->'auftraege') x where w.garage_id=g and x->>'id'=jid::text;
  if n<>1 or a->>'geloescht'='true' then raise exception 'AH_VEHICLE_JOB';end if;return a;
end $$;
create function ah_vehicles.mark_free(g text,jid bigint,yes boolean) returns void language plpgsql security definer set search_path='' as $$
declare d jsonb;a jsonb;i integer;
begin
  select document into d from public.ah_workshops where garage_id=g for update;
  select x,ord::integer-1 into a,i from jsonb_array_elements(d->'auftraege') with ordinality t(x,ord) where x->>'id'=jid::text;
  a:=case when yes then a||'{"gratisErledigt":true}'::jsonb else a-'gratisErledigt' end;
  update public.ah_workshops set document=jsonb_set(d,array['auftraege',i::text],a),revision=revision+1,updated_at=clock_timestamp(),updated_by=auth.uid() where garage_id=g;
end $$;
create trigger ah_vehicle_owner_changed after insert or update of document on public.ah_workshops for each row execute function ah_vehicles.owner_changed();
create function ah_vehicles.private_fields(v jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare k text;x jsonb;
begin
  if jsonb_typeof(v)='object' then
    for k,x in select * from jsonb_each(v) loop
      if k in ('vehicleHistory','vehiclePeriods','privateVehicleNotes','purchaseCHF','saleCHF','internalCostCHF','vehicleWarranty','vehiclePromises') then return true;end if;
      if ah_vehicles.private_fields(x) then return true;end if;
    end loop;
  elsif jsonb_typeof(v)='array' then for x in select * from jsonb_array_elements(v) loop if ah_vehicles.private_fields(x) then return true;end if;end loop;
  end if;return false;
end $$;
create function ah_vehicles.document_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare a jsonb;b jsonb;ctx jsonb;previous jsonb:=case when tg_op='UPDATE' then old.document else '{}'::jsonb end;active boolean;
begin
  if ah_vehicles.private_fields(new.document) then raise exception 'AH_VEHICLE_PRIVATE_FIELDS';end if;
  if exists(select from jsonb_array_elements(coalesce(previous->'auftraege','[]')) x where exists(select from ah_vehicles.documents d where d.garage=new.garage_id and d.job=(x->>'id')::bigint and d.status<>'void') and not exists(select from jsonb_array_elements(new.document->'auftraege') y where y->'id'=x->'id' and y->>'geloescht' is distinct from 'true')) then raise exception 'AH_VEHICLE_DOCUMENT_SOURCE';end if;
  for a in select x from jsonb_array_elements(new.document->'auftraege') x loop
    select x into b from jsonb_array_elements(coalesce(previous->'auftraege','[]')) x where x->'id'=a->'id';
    active:=exists(select from ah_vehicles.documents d where d.garage=new.garage_id and d.job=(a->>'id')::bigint and kind='free' and status='final');
    if (active and a->'gratisErledigt' is distinct from 'true'::jsonb) or (not active and a ? 'gratisErledigt') then raise exception 'AH_VEHICLE_PRIVATE_MARKER';end if;
    if exists(select from ah_vehicles.documents d where d.garage=new.garage_id and d.job=(a->>'id')::bigint and d.status='final') and
      jsonb_build_array(a->'kundeId',a->'fahrzeugId',a->'internFahrzeugId',a->'auftragstyp',a->'typ') is distinct from jsonb_build_array(b->'kundeId',b->'fahrzeugId',b->'internFahrzeugId',b->'auftragstyp',b->'typ') then raise exception 'AH_VEHICLE_DOCUMENT_SOURCE';end if;
    if nullif(b->>'internFahrzeugId','') is not null and ((a->>'auftragstyp' is distinct from 'intern' and a->>'typ' is distinct from 'intern') or
      a->>'kundeId' is not null or a->>'fahrzeugId' is not null or a->'internFahrzeugId' is distinct from b->'internFahrzeugId') then raise exception 'AH_VEHICLE_INTERNAL_LINK';end if;
    if nullif(a->>'internFahrzeugId','') is not null then
      if coalesce(a->>'internFahrzeugId','')!~'^[1-9][0-9]{0,15}$' or
        (a->>'auftragstyp' is distinct from 'intern' and a->>'typ' is distinct from 'intern') or a->>'kundeId' is not null or a->>'fahrzeugId' is not null then raise exception 'AH_VEHICLE_INTERNAL_LINK';end if;
      if a->'internFahrzeugId' is distinct from b->'internFahrzeugId' then
        ctx:=public._ah_context();if (ctx->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
        if not exists(select from ah_vehicles.periods p where p.garage=new.garage_id and p.vehicle=(a->>'internFahrzeugId')::bigint and p.state='owned') then raise exception 'AH_VEHICLE_INTERNAL_LINK';end if;
      end if;
    end if;
  end loop;return new;
end $$;
create trigger ah_vehicle_document_guard before insert or update of document on public.ah_workshops for each row execute function ah_vehicles.document_guard();
create function ah_vehicles.money(v jsonb) returns boolean language plpgsql immutable set search_path='' as $$
begin
  if v is null or v='null'::jsonb then return true;end if;if jsonb_typeof(v)<>'number' then return false;end if;
  return v::numeric between 0 and 100000000 and round(v::numeric,2)=v::numeric;
end $$;
create function ah_vehicles.period_clear(g text,fid bigint,pid uuid,v jsonb) returns boolean language sql stable set search_path='' as $$
  select not exists(select from ah_vehicles.periods q where q.garage=g and q.vehicle=fid and q.id is distinct from pid and
    (q.state='owned' and v->>'soldOn' is null or q.data->>'boughtOn'<coalesce(v->>'soldOn','9999-12-31') and v->>'boughtOn'<coalesce(q.data->>'soldOn','9999-12-31')))
$$;
create function ah_vehicles.stock_norm(v text) returns text language sql immutable set search_path='' as $$
  select regexp_replace(normalize(lower(btrim(regexp_replace(coalesce(v,''),'[[:space:]]+',' ','g'))),NFD),U&'[\0300-\036f]','','g')
$$;
create function ah_vehicles.warranty(w jsonb) returns boolean language plpgsql immutable set search_path='' as $$
begin
  if jsonb_typeof(w) is distinct from 'object' or w-array['type','from','until','reference','note']<>'{}'::jsonb or coalesce(w->>'type','') not in ('none','quality1','other','unknown') then return false;end if;
  return (w->>'from' is null or ah_contacts.date_value(w->>'from') is not null) and (w->>'until' is null or ah_contacts.date_value(w->>'until') is not null) and
    (w->>'from' is null or w->>'until' is null or w->>'until'>=w->>'from') and length(coalesce(w->>'reference',''))<=140 and length(coalesce(w->>'note',''))<=1000;
end $$;
create function ah_vehicles.finished(g text,a jsonb,all_material boolean) returns boolean language plpgsql stable set search_path='' as $$
declare r record;
begin
  if coalesce(a->>'status','') not in ('erledigt','freigegeben') or a->>'geloescht'='true' or exists(select from public.ah_workshop_sessions where garage_id=g and order_id=(a->>'id')::bigint and stopped_at is null and voided_at is null) or
    exists(select from jsonb_array_elements(coalesce(a->'checkliste','[]')) x where x->>'erledigt' is distinct from 'true') or
    exists(select from jsonb_array_elements(coalesce(a->'werkstattFragen','[]')) x where coalesce(x->>'status','') not in ('zugesagt','abgelehnt')) then return false;end if;
  if all_material then
    for r in select * from ah_core.ah_fit_lines(a) loop
      if ah_core.ah_fit_declined(a,r.src,r.i) or a->'teileEinbau'->r.k->>'status' is distinct from 'verbaut' or a->'teileEinbau'->r.k->'ref' is distinct from r.ref then return false;end if;
    end loop;
  end if;return true;
end $$;
create function ah_vehicles.consume(g text,fid bigint,pid uuid,expected bigint,input jsonb,bid bigint default null) returns ah_vehicles.redemptions
language plpgsql security definer set search_path='' as $$
declare c jsonb:=public._ah_context();h ah_vehicles.heads;p ah_vehicles.promises;r ah_vehicles.redemptions;d ah_vehicles.documents;
  a jsonb;f jsonb;k jsonb;line jsonb;qty integer;lines jsonb:=coalesce(input->'lines','[]');total numeric:=0;
begin
  if (c->>'admin')::boolean is not true or c->>'garage' is distinct from g then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  select * into h from ah_vehicles.heads where garage=g and vehicle=fid for update;
  if h.rev is distinct from expected then raise exception 'AH_VEHICLE_CONFLICT';end if;
  select * into p from ah_vehicles.promises where garage=g and vehicle=fid and id=pid for update;
  if not ah_vehicles.identity_valid(g,fid) then raise exception 'AH_VEHICLE_IDENTITY';end if;
  qty:=(input->>'qty')::integer;
  if p.id is null or qty is null or qty<1 or p.data->>'kind'='service' and qty<>1 or not coalesce(ah_vehicles.eligible(p),false) or ah_vehicles.remaining(p)<qty or input->'reviewed' is distinct from 'true'::jsonb or input->'scopeConfirmed' is distinct from 'true'::jsonb then raise exception 'AH_VEHICLE_INELIGIBLE';end if;
  a:=ah_vehicles.job(g,(input->>'job')::bigint);
  if a->>'fahrzeugId' is distinct from fid::text or a->'kundeId' is distinct from p.data->'buyer' or
    a->>'auftragstyp'='intern' or a->>'typ'='intern' or a->>'schnellinfo' is not null or
    not ah_vehicles.finished(g,a,bid is null) or not (input ? 'jobVersion') or a->>'updatedAt' is distinct from input->>'jobVersion' or
    p.data->>'kind'='service' and not ah_contacts.has_topic(a,'service') or exists(select from ah_billing.bills b where b.garage=g and b.body->>'auftragId'=a->>'id' and b.body->>'status'<>'storniert') then raise exception 'AH_VEHICLE_INELIGIBLE';end if;
  if jsonb_typeof(lines) is distinct from 'array' or jsonb_array_length(lines)>500 then raise exception 'AH_VEHICLE_ARGUMENTS';end if;
  for line in select * from jsonb_array_elements(lines) loop
    if jsonb_typeof(line->'preis') is distinct from 'number' or not ah_vehicles.money(line->'preis') or
      jsonb_typeof(line->'menge') is distinct from 'number' or (line->>'menge')::numeric<=0 or
      line->'rabatt' is distinct from '100'::jsonb or line->'priceKnown' is distinct from 'true'::jsonb or coalesce(length(btrim(line->>'beschreibung')),0)=0 then raise exception 'AH_VEHICLE_PRICE_UNKNOWN';end if;
    if line->>'typ'='material' and not exists(select from ah_core.ah_fit_lines(a) q where
      a->q.src->q.i->>'beschreibung'=line->>'beschreibung' and a->'teileEinbau'->q.k->>'status'='verbaut' and a->'teileEinbau'->q.k->'ref'=q.ref and not ah_core.ah_fit_declined(a,q.src,q.i)) then raise exception 'AH_VEHICLE_INELIGIBLE';end if;
  end loop;
  if bid is null then
    select x into f from public.ah_workshops w,lateral jsonb_array_elements(w.document->'fahrzeuge') x where w.garage_id=g and x->>'id'=fid::text;
    select x into k from public.ah_workshops w,lateral jsonb_array_elements(w.document->'kunden') x where w.garage_id=g and x->'id'=p.data->'buyer';
    insert into ah_vehicles.documents(garage,vehicle,job,kind,number,status,data,actor) values(g,fid,(a->>'id')::bigint,'free',ah_vehicles.number(g,'free'),'final',
      jsonb_build_object('date',(clock_timestamp() at time zone 'Europe/Zurich')::date,'vehicle',jsonb_build_object('id',fid,'kennzeichen',f->'kennzeichen','marke',f->'marke','modell',f->'modell','vin',f->'vin'),
        'customer',jsonb_build_object('id',k->'id','vorname',k->'vorname','nachname',k->'nachname','firma',k->'firma'),'description',p.data->>'text','lines',lines,'values',null,'totalCHF',0,'complete',true),auth.uid()) returning * into d;
  end if;
  insert into ah_vehicles.redemptions(garage,vehicle,promise,job,qty,status,bill,document,data,actor)
    values(g,fid,p.id,(a->>'id')::bigint,qty,'active',bid,d.id,jsonb_build_object('ownerRev',h.owner_rev,'input',input),auth.uid()) returning * into r;
  if bid is null then perform ah_vehicles.mark_free(g,r.job,true);end if;
  update ah_vehicles.heads set rev=rev+1 where garage=g and vehicle=fid;
  insert into ah_vehicles.events(garage,vehicle,action,actor,data) values(g,fid,'redeem',auth.uid(),to_jsonb(r));return r;
end $$;
create function ah_vehicles.reverse(g text,rid uuid,why text) returns void language plpgsql security definer set search_path='' as $$
declare r ah_vehicles.redemptions;
begin
  if coalesce(length(btrim(why)),0) not between 1 and 1000 then raise exception 'AH_VEHICLE_ARGUMENTS';end if;
  select * into r from ah_vehicles.redemptions where garage=g and id=rid for update;
  if r.id is null then raise exception 'AH_VEHICLE_NOT_FOUND';end if;if r.status='reversed' then return;end if;
  if r.bill is not null and exists(select from ah_billing.bills b where b.garage=g and b.id=r.bill and b.body->>'status'<>'storniert') then raise exception 'AH_VEHICLE_INVOICE_ACTIVE';end if;
  update ah_vehicles.redemptions set status='reversed',reversed_at=clock_timestamp(),reason=why where id=rid;
  if r.document is not null then update ah_vehicles.documents set status='void',rev=rev+1 where id=r.document;perform ah_vehicles.mark_free(g,r.job,false);end if;
  update ah_vehicles.heads set rev=rev+1 where garage=g and vehicle=r.vehicle;
  insert into ah_vehicles.events(garage,vehicle,action,actor,data) values(g,r.vehicle,'reverse',auth.uid(),jsonb_build_object('redemption',rid,'reason',why));
end $$;
create function ah_vehicles.set_owner(g text,fid bigint,kid bigint,day text) returns void language plpgsql security definer set search_path='' as $$
declare doc jsonb;f jsonb;i integer;history jsonb;
begin
  select document into doc from public.ah_workshops where garage_id=g for update;
  select x,ord::integer-1 into f,i from jsonb_array_elements(doc->'fahrzeuge') with ordinality t(x,ord) where x->>'id'=fid::text;
  if f->>'kundeId' is not distinct from kid::text then return;end if;
  history:=case when jsonb_typeof(f->'besitzHistory')='array' then f->'besitzHistory' else '[]'::jsonb end;
  if history='[]'::jsonb and f->>'kundeId' is not null then history:=jsonb_build_array(jsonb_build_object('kundeId',f->'kundeId','von',null,'bis',day));
  else select coalesce(jsonb_agg(case when nullif(x->>'bis','') is null then x||jsonb_build_object('bis',day) else x end),'[]') into history from jsonb_array_elements(history) x;end if;
  history:=history||jsonb_build_array(jsonb_build_object('kundeId',kid,'von',day,'bis',null));
  f:=f||jsonb_build_object('kundeId',kid,'besitzHistory',history,'updatedAt',clock_timestamp());
  update public.ah_workshops set document=jsonb_set(doc,array['fahrzeuge',i::text],f),revision=revision+1,updated_at=clock_timestamp(),updated_by=auth.uid() where garage_id=g;
end $$;
create function ah_vehicles.cost_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select from ah_vehicles.documents d where d.garage=old.garage and d.job=old.job and d.kind='internal' and d.status='final') then raise exception 'AH_INTERNAL_RECEIPT_LOCKED';end if;
  return case when tg_op='DELETE' then old else new end;
end $$;
create trigger ah_vehicle_cost_guard before update or delete on ah_billing.costs for each row execute function ah_vehicles.cost_guard();
create function ah_vehicles.manage(p_action text,p_vehicle bigint,p_id uuid,p_rev bigint,p_data jsonb,p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $manage$
#variable_conflict use_variable
declare c jsonb:=public._ah_context();g text:=c->>'garage';actor uuid:=(c->>'actor')::uuid;admin boolean:=(c->>'admin')::boolean;
  h ah_vehicles.heads;t ah_vehicles.periods;p ah_vehicles.promises;d ah_vehicles.documents;r ah_vehicles.redemptions;old_request ah_vehicles.requests;cost ah_billing.costs;stock public.ah_sales;
  doc jsonb;f jsonb;k jsonb;a jsonb;v jsonb;data jsonb;before_data jsonb;answer jsonb;list jsonb;safe jsonb;state jsonb;total numeric;hours numeric;complete boolean;
  args jsonb:=jsonb_build_object('action',p_action,'vehicle',p_vehicle,'id',p_id,'rev',p_rev,'data',p_data);
  today date:=(clock_timestamp() at time zone 'Europe/Zurich')::date;n integer;qty integer;buyer bigint;pid uuid;date text;name text;
begin
  if p_vehicle is null or p_vehicle<1 or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>50000 or
    coalesce(p_action,'') not in ('read','hint','review','acquire','sell','period_update','attach_stock','promise','note','redeem','reverse','internal_receipt','void_receipt') then raise exception 'AH_VEHICLE_ARGUMENTS';end if;
  select * into h from ah_vehicles.heads where garage=g and vehicle=p_vehicle;
  if h.vehicle is null then raise exception 'AH_VEHICLE_NOT_FOUND';end if;
  if p_action='hint' then
    if p_data-array['job']<>'{}'::jsonb then raise exception 'AH_VEHICLE_ARGUMENTS';end if;
    if p_data ? 'job' then
      a:=ah_vehicles.job(g,(p_data->>'job')::bigint);
      if a->>'fahrzeugId' is distinct from p_vehicle::text or a->>'auftragstyp'='intern' or a->>'typ'='intern' then raise exception 'AH_OWN_ORDER_REQUIRED' using errcode='42501';end if;
    end if;
    if not admin then
      if not exists(select from public.profile where id=actor and rolle='mechaniker' and aktiv is true) or
        (select count(*) from public.profile where garage_id::text=g and rolle='mechaniker' and aktiv is true and btrim(concat_ws(' ',vorname,nachname))=c->>'name')<>1 then raise exception 'AH_OWN_ORDER_REQUIRED' using errcode='42501';end if;
      a:=ah_vehicles.job(g,(p_data->>'job')::bigint);
      if a->>'fahrzeugId' is distinct from p_vehicle::text or a->>'mechanikerName' is distinct from c->>'name' or
        a->'kundeId' is distinct from h.owner_basis->'customer' or
        coalesce(a->>'status','') not in ('geplant','offen','in_arbeit','fertig','erledigt','freigegeben') or nullif(c->>'name','') is null then raise exception 'AH_OWN_ORDER_REQUIRED' using errcode='42501';end if;
    end if;
    state:=ah_vehicles.state(g,p_vehicle);
    select coalesce(jsonb_agg(jsonb_build_object('text',x->>'publicText','remaining',x->'remaining','validUntil',x->'validUntil')),'[]') into list
      from jsonb_array_elements(state->'promises') x where x->'eligible'='true'::jsonb and x->'released'='true'::jsonb;
    safe:=jsonb_build_object('openServices',case when admin then state->'summary'->'openServices' else
      (select to_jsonb(coalesce(sum((x->>'remaining')::integer),0)) from jsonb_array_elements(state->'promises') x where x->'eligible'='true' and x->'released'='true' and x->>'kind'='service') end,
      'openBenefits',(select coalesce(sum((x->>'remaining')::integer),0) from jsonb_array_elements(state->'promises') x where x->'eligible'='true' and (admin or x->'released'='true')));
    if admin then safe:=safe||jsonb_build_object('soldByUs',state->'summary'->'soldByUs','stockState',state->'summary'->'stockState',
      'lastSale',case when state->'summary'->'lastSale'<>'null'::jsonb then jsonb_build_object('date',state->'summary'->'lastSale'->'date','warrantyLabel',state->'summary'->'lastSale'->'warranty'->>'type') end);end if;
    if p_data ? 'job' and a->'kundeId' is distinct from h.owner_basis->'customer' then list:='[]';safe:=safe||'{"openServices":0,"openBenefits":0}';end if;
    return jsonb_build_object('garage',g,'actor',actor,'mode',state->'mode','vehicle',p_vehicle,'rev',h.rev,'ownerRev',h.owner_rev,'hints',list,'openServices',safe->'openServices','openBenefits',safe->'openBenefits','summary',safe);
  end if;
  if not admin or not exists(select from public.profile where id=actor and aktiv is true) then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
  if p_action='read' then if p_data<>'{}' then raise exception 'AH_VEHICLE_ARGUMENTS';end if;return ah_vehicles.state(g,p_vehicle);end if;
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  if p_request is null then raise exception 'AH_VEHICLE_REQUEST_REQUIRED';end if;
  select * into old_request from ah_vehicles.requests where garage=g and request=p_request;
  if found then if old_request.actor<>actor or old_request.args is distinct from args then raise exception 'AH_VEHICLE_REQUEST_REUSED';end if;return old_request.result||'{"replayed":true}';end if;
  select * into h from ah_vehicles.heads where garage=g and vehicle=p_vehicle for update;
  if h.rev is distinct from p_rev then raise exception 'AH_VEHICLE_CONFLICT';end if;
  select document into doc from public.ah_workshops where garage_id=g for update;
  select count(*),jsonb_agg(x)->0 into n,f from jsonb_array_elements(doc->'fahrzeuge') x where x->>'id'=p_vehicle::text;
  if n<>1 or f->>'geloescht'='true' or not ah_vehicles.owner_consistent(f) or
    nullif(regexp_replace(upper(f->>'vin'),'[[:space:]]','','g'),'') is not null and exists(select from jsonb_array_elements(doc->'fahrzeuge') x where x->'id'<>f->'id' and x->>'geloescht' is distinct from 'true' and regexp_replace(upper(x->>'vin'),'[[:space:]]','','g')=regexp_replace(upper(f->>'vin'),'[[:space:]]','','g')) then raise exception 'AH_VEHICLE_IDENTITY';end if;
  if p_action='review' then
    if p_data-array['soldByUs','reviewed']<>'{}' or p_data->'reviewed' is distinct from 'true'::jsonb or coalesce(p_data->>'soldByUs','') not in ('yes','no','unknown') then raise exception 'AH_VEHICLE_ARGUMENTS';end if;
    update ah_vehicles.heads set legacy_sold=p_data->>'soldByUs' where garage=g and vehicle=p_vehicle;answer:='{}';
  elsif p_action='acquire' then
    date:=p_data->>'date';
    if p_id is not null or p_data-array['date','purchaseCHF','reviewed']<>'{}' or p_data->'reviewed' is distinct from 'true'::jsonb or
      ah_contacts.date_value(date) is null or date>today::text or not ah_vehicles.money(p_data->'purchaseCHF') or not ah_vehicles.period_clear(g,p_vehicle,null,jsonb_build_object('boughtOn',date,'soldOn',null)) then raise exception 'AH_VEHICLE_PERIOD';end if;
    insert into ah_vehicles.periods(garage,vehicle,state,data,actor) values(g,p_vehicle,'owned',jsonb_build_object('boughtOn',date,'purchaseCHF',p_data->'purchaseCHF','soldOn',null,'buyer',null,'saleCHF',null,'warranty',jsonb_build_object('type','unknown','from',null,'until',null,'reference','','note','')),actor) returning * into t;
    perform ah_vehicles.set_owner(g,p_vehicle,null,date);answer:=jsonb_build_object('period',t.id);
  elsif p_action in ('sell','period_update') then
    select * into t from ah_vehicles.periods where garage=g and vehicle=p_vehicle and id=p_id for update;
    if t.id is null or p_data->'reviewed' is distinct from 'true'::jsonb then raise exception 'AH_VEHICLE_PERIOD';end if;before_data:=t.data;
    if p_action='sell' then
      if t.state<>'owned' or p_data-array['date','buyer','saleCHF','warranty','reviewed']<>'{}' then raise exception 'AH_VEHICLE_PERIOD';end if;
      data:=t.data||jsonb_build_object('soldOn',p_data->'date','buyer',p_data->'buyer','saleCHF',p_data->'saleCHF','warranty',p_data->'warranty');
    else
      if p_data-array['boughtOn','purchaseCHF','soldOn','buyer','saleCHF','warranty','reason','reviewed']<>'{}' or t.state='sold' and coalesce(length(btrim(p_data->>'reason')),0)=0 then raise exception 'AH_VEHICLE_PERIOD';end if;
      data:=t.data||(p_data-array['reason','reviewed']);
      if t.state='sold' and data->>'soldOn' is null or t.state='owned' and data->>'soldOn' is not null then raise exception 'AH_VEHICLE_PERIOD';end if;
    end if;
    if ah_contacts.date_value(data->>'boughtOn') is null or data->>'boughtOn'>today::text or not ah_vehicles.money(data->'purchaseCHF') or not ah_vehicles.money(data->'saleCHF') or not ah_vehicles.warranty(data->'warranty') then raise exception 'AH_VEHICLE_PERIOD';end if;
    if data->>'soldOn' is not null then
      buyer:=(data->>'buyer')::bigint;
      if ah_contacts.date_value(data->>'soldOn') is null or data->>'soldOn'<data->>'boughtOn' or data->>'soldOn'>today::text or not exists(select from jsonb_array_elements(doc->'kunden') x where x->>'id'=buyer::text and x->>'geloescht' is distinct from 'true' and x->>'status' is distinct from 'inaktiv') then raise exception 'AH_VEHICLE_PERIOD';end if;
    elsif data->>'buyer' is not null or data->>'saleCHF' is not null then raise exception 'AH_VEHICLE_PERIOD';end if;
    if not ah_vehicles.period_clear(g,p_vehicle,t.id,data) then raise exception 'AH_VEHICLE_PERIOD';end if;
    update ah_vehicles.periods set state=case when data->>'soldOn' is null then 'owned' else 'sold' end,data=data,changed=clock_timestamp() where id=t.id;
    if p_action='sell' then perform ah_vehicles.set_owner(g,p_vehicle,buyer,data->>'soldOn');end if;
    answer:=jsonb_build_object('period',t.id);
  elsif p_action='attach_stock' then
    if p_id is not null or p_data-array['key','stockRev','buyer','reviewed']<>'{}' or p_data->'reviewed' is distinct from 'true'::jsonb or coalesce(p_data->>'key','')!~'^a:radar\.stock\.[A-Za-z0-9_-]{1,48}$' then raise exception 'AH_VEHICLE_ARGUMENTS';end if;
    select * into stock from public.ah_sales where garage_id=g and key=p_data->>'key' for update;
    if stock.key is null or stock.rev is distinct from (p_data->>'stockRev')::integer then raise exception 'AH_VEHICLE_STOCK_CONFLICT';end if;
    if exists(select from ah_vehicles.stock_sources s where s.garage=g and s.source=stock.key) then raise exception 'AH_VEHICLE_STOCK_ATTACHED';end if;
    v:=stock.data;data:=v->'deal';
    if v->>'kind' is distinct from 'stock' or v->>'garageId' is distinct from g or v->>'garage_id' is not null and v->>'garage_id'<>g or v->>'geloescht'='true' or coalesce(v->>'status','') not in ('active','reserved','sold') or
      coalesce(length(btrim(v->>'marke')),0)=0 or coalesce(length(btrim(v->>'modell')),0)=0 or data->>'garageId' is distinct from g or data->>'garage_id' is not null and data->>'garage_id'<>g or jsonb_typeof(data) is distinct from 'object' then raise exception 'AH_VEHICLE_STOCK_UNVERIFIED';end if;
    begin safe:=(data->>'identity')::jsonb;exception when others then raise exception 'AH_VEHICLE_STOCK_UNVERIFIED';end;
    if safe is distinct from jsonb_build_array(stock.key,case ah_vehicles.stock_norm(v->>'marke') when 'vw' then 'volkswagen' else ah_vehicles.stock_norm(v->>'marke') end,ah_vehicles.stock_norm(v->>'modell'),v->'gear',v->'year',ah_vehicles.stock_norm(v->>'typ'),v->'km') or
      ah_contacts.date_value(data->>'boughtOn') is null or data->>'boughtOn'>today::text or data->>'boughtOn'<'1886-01-01' then raise exception 'AH_VEHICLE_STOCK_UNVERIFIED';end if;
    if (data->>'purchase' is not null or data->>'sale' is not null) and (jsonb_typeof(data->'purchase') is distinct from 'number' or jsonb_typeof(data->'sale') is distinct from 'number' or coalesce(data->>'purchase','')!~'^[1-9][0-9]{0,8}$' or coalesce(data->>'sale','')!~'^[1-9][0-9]{0,8}$' or v->>'status'<>'sold') then raise exception 'AH_VEHICLE_STOCK_UNVERIFIED';end if;
    buyer:=null;
    if v->>'status'='sold' then
      buyer:=(p_data->>'buyer')::bigint;
      if data->'verified' is distinct from 'true'::jsonb or ah_contacts.date_value(data->>'soldOn') is null or data->>'soldOn'<data->>'boughtOn' or data->>'soldOn'>today::text or
        coalesce(data->>'receipt','')!~'^[A-Za-z0-9][A-Za-z0-9./_ -]{0,39}$' or coalesce(v->>'gear','') not in ('auto','manual') or
        not exists(select from jsonb_array_elements(doc->'kunden') x where x->>'id'=buyer::text and x->>'geloescht' is distinct from 'true' and x->>'status' is distinct from 'inaktiv') then raise exception 'AH_VEHICLE_STOCK_UNVERIFIED';end if;
      if exists(select from public.ah_sales s where s.garage_id=g and s.key<>stock.key and s.key~'^a:radar\.stock\.' and s.data->'deal'->'verified'='true' and upper(regexp_replace(s.data#>>'{deal,receipt}','[[:space:]/._-]','','g'))=upper(regexp_replace(data->>'receipt','[[:space:]/._-]','','g'))) then raise exception 'AH_VEHICLE_STOCK_UNVERIFIED';end if;
    elsif data->>'soldOn' is not null or data->>'verified' is not null or p_data->>'buyer' is not null then raise exception 'AH_VEHICLE_STOCK_UNVERIFIED';end if;
    data:=jsonb_build_object('boughtOn',data->'boughtOn','purchaseCHF',(data->>'purchase')::numeric/100,'soldOn',case when v->>'status'='sold' then data->'soldOn' end,'buyer',buyer,'saleCHF',(data->>'sale')::numeric/100,'warranty',jsonb_build_object('type','unknown','from',null,'until',null,'reference','','note',''),'source',stock.key);
    if not ah_vehicles.period_clear(g,p_vehicle,null,data) then raise exception 'AH_VEHICLE_PERIOD';end if;
    insert into ah_vehicles.periods(garage,vehicle,state,data,actor) values(g,p_vehicle,case when v->>'status'='sold' then 'sold' else 'owned' end,data,actor) returning * into t;
    insert into ah_vehicles.stock_sources values(g,stock.key,p_vehicle,t.id,stock.rev,stock.data,actor,clock_timestamp());
    -- Ein historischer Abschluss überträgt den heutigen Halter nicht zurück.
    if v->>'status'<>'sold' then perform ah_vehicles.set_owner(g,p_vehicle,null,data->>'boughtOn');end if;answer:=jsonb_build_object('period',t.id);
  elsif p_action='promise' then
    if p_data-array['buyer','period','kind','text','publicText','qty','validFrom','validUntil','released','reviewed','state']<>'{}' or p_data->'reviewed' is distinct from 'true'::jsonb or coalesce(p_data->>'kind','') not in ('service','goodwill') or
      coalesce(length(btrim(p_data->>'text')),0) not between 1 and 1500 or length(coalesce(p_data->>'publicText',''))>160 or jsonb_typeof(p_data->'qty') is distinct from 'number' or coalesce(p_data->>'qty','')!~'^[1-9][0-9]{0,2}$' or jsonb_typeof(p_data->'released') is distinct from 'boolean' or
      (p_data->>'validFrom' is not null and ah_contacts.date_value(p_data->>'validFrom') is null) or (p_data->>'validUntil' is not null and ah_contacts.date_value(p_data->>'validUntil') is null) or
      (p_data->>'validFrom' is not null and p_data->>'validUntil' is not null and p_data->>'validFrom'>p_data->>'validUntil') or coalesce(p_data->>'state','active') not in ('active','cancelled') then raise exception 'AH_VEHICLE_ARGUMENTS';end if;
    if p_id is not null then select * into p from ah_vehicles.promises where garage=g and vehicle=p_vehicle and id=p_id for update;if p.id is null then raise exception 'AH_VEHICLE_NOT_FOUND';end if;end if;
    data:=(p_data-'reviewed')||jsonb_build_object('state',coalesce(p_data->>'state','active'),'publicText',coalesce(nullif(p_data->>'publicText',''),case when p_data->>'kind'='service' then 'Gratisservice zugesagt' else 'Freigegebene Kulanzleistung' end));
    if data->>'state'='active' then
      if f->'kundeId' is distinct from data->'buyer' or f->>'kundeId' is null or p.id is not null and p.owner_rev<>h.owner_rev or not exists(select from jsonb_array_elements(doc->'kunden') x where x->'id'=data->'buyer' and x->>'geloescht' is distinct from 'true' and x->>'status' is distinct from 'inaktiv') then raise exception 'AH_VEHICLE_OWNER_CHANGED';end if;
      if data->>'period' is not null and not exists(select from ah_vehicles.periods q where q.garage=g and q.vehicle=p_vehicle and q.id=(data->>'period')::uuid and q.state='sold' and q.data->'buyer'=data->'buyer') then raise exception 'AH_VEHICLE_OWNER_CHANGED';end if;
    end if;
    if p.id is null then insert into ah_vehicles.promises(garage,vehicle,owner_rev,data,actor) values(g,p_vehicle,h.owner_rev,data,actor) returning * into p;
    else
      if (data->>'qty')::integer<((p.data->>'qty')::integer-ah_vehicles.remaining(p)) or data->'buyer' is distinct from p.data->'buyer' or data->'period' is distinct from p.data->'period' then raise exception 'AH_VEHICLE_INELIGIBLE';end if;
      update ah_vehicles.promises set data=data,changed=clock_timestamp() where id=p.id;
    end if;answer:=jsonb_build_object('promise',p.id);
  elsif p_action='note' then
    if p_id is not null or p_data-array['text']<>'{}' or coalesce(length(btrim(p_data->>'text')),0) not between 1 and 5000 then raise exception 'AH_VEHICLE_ARGUMENTS';end if;
    insert into ah_vehicles.notes(garage,vehicle,text,actor) values(g,p_vehicle,btrim(p_data->>'text'),actor) returning id into pid;answer:=jsonb_build_object('note',pid);
  elsif p_action='redeem' then
    if p_data-array['job','qty','jobVersion','reviewed','scopeConfirmed','lines']<>'{}' then raise exception 'AH_VEHICLE_ARGUMENTS';end if;
    r:=ah_vehicles.consume(g,p_vehicle,p_id,p_rev,p_data,null);answer:=jsonb_build_object('redemption',r.id,'document',r.document);
  elsif p_action='reverse' then
    if p_data-array['reason']<>'{}' or not exists(select from ah_vehicles.redemptions where garage=g and vehicle=p_vehicle and id=p_id) then raise exception 'AH_VEHICLE_ARGUMENTS';end if;
    perform ah_vehicles.reverse(g,p_id,p_data->>'reason');answer:=jsonb_build_object('redemption',p_id);
  elsif p_action='internal_receipt' then
    if p_data-array['job','period','costRev','jobVersion','values','reviewed','date']<>'{}' or p_data->'reviewed' is distinct from 'true'::jsonb then raise exception 'AH_VEHICLE_ARGUMENTS';end if;
    a:=ah_vehicles.job(g,(p_data->>'job')::bigint);
    if a->>'internFahrzeugId' is distinct from p_vehicle::text or (a->>'auftragstyp' is distinct from 'intern' and a->>'typ' is distinct from 'intern') or a->>'kundeId' is not null or a->>'fahrzeugId' is not null or
      not (p_data ? 'jobVersion') or a->>'updatedAt' is distinct from p_data->>'jobVersion' or exists(select from ah_billing.bills b where b.garage=g and b.body->>'auftragId'=a->>'id' and b.body->>'status'<>'storniert') then raise exception 'AH_VEHICLE_INELIGIBLE';end if;
    select * into t from ah_vehicles.periods where garage=g and vehicle=p_vehicle and id=(p_data->>'period')::uuid;
    if t.id is null or ah_contacts.date_value(a->>'datum') is null or a->>'datum'<t.data->>'boughtOn' or t.data->>'soldOn' is not null and a->>'datum'>t.data->>'soldOn' or
      ah_contacts.date_value(coalesce(p_data->>'date',today::text)) is null or coalesce(p_data->>'date',today::text)>today::text then raise exception 'AH_VEHICLE_PERIOD';end if;
    if p_id is not null then select * into d from ah_vehicles.documents where garage=g and vehicle=p_vehicle and id=p_id for update;
      if d.id is null or d.status<>'draft' or d.kind<>'internal' or d.job<>(a->>'id')::bigint then raise exception 'AH_VEHICLE_DOCUMENT_CLOSED';end if;end if;
    select * into cost from ah_billing.costs where garage=g and job=(a->>'id')::bigint for update;
    if coalesce(cost.revision,0) is distinct from (p_data->>'costRev')::integer then raise exception 'AH_COST_CONFLICT';end if;
    v:=case when p_data ? 'values' then p_data->'values' when cost.job is not null then jsonb_build_object('rate',cost.rate,'hours',cost.hours,'material',cost.material,'external',cost.external_cost) end;
    if jsonb_typeof(v) is distinct from 'object' or not v ?& array['rate','hours','material','external'] or v-array['rate','hours','material','external']<>'{}' then raise exception 'AH_VEHICLE_ARGUMENTS';end if;
    for name,data in select * from jsonb_each(v) loop if not ah_vehicles.money(data) or data<>'null'::jsonb and
      (name='rate' and (data::numeric<=0 or data::numeric>100000) or name='hours' and data::numeric>10000 or name in ('material','external') and data::numeric>10000000) then raise exception 'AH_VEHICLE_ARGUMENTS';end if;end loop;
    hours:=(v->>'hours')::numeric;
    if hours is null then select case when count(*)>0 and bool_and(stopped_at is not null) then sum(extract(epoch from stopped_at-started_at))/3600 end into hours from public.ah_workshop_sessions where garage_id=g and order_id=(a->>'id')::bigint and voided_at is null;end if;
    complete:=v->>'rate' is not null and v->>'material' is not null and v->>'external' is not null and hours is not null and ah_vehicles.finished(g,a,false);
    total:=case when complete then round((v->>'rate')::numeric*hours+(v->>'material')::numeric+(v->>'external')::numeric,2) end;
    if complete and p_data ? 'values' then perform ah_billing.cost_sheet((a->>'id')::bigint,coalesce(cost.revision,0),v);select * into cost from ah_billing.costs where garage=g and job=(a->>'id')::bigint;end if;
    data:=jsonb_build_object('date',coalesce(p_data->>'date',today::text),'job',jsonb_build_object('id',a->'id','beschreibung',a->'beschreibung','datum',a->'datum'),'vehicle',jsonb_build_object('id',p_vehicle,'kennzeichen',f->'kennzeichen','marke',f->'marke','modell',f->'modell','vin',f->'vin'),
      'lines',jsonb_build_array(jsonb_build_object('text','Arbeit','hours',hours,'rate',v->'rate'),jsonb_build_object('text','Material','amount',v->'material'),jsonb_build_object('text','Fremdkosten','amount',v->'external')),'values',v,'totalCHF',total,'complete',complete,'jobVersion',a->'updatedAt');
    if d.id is null then insert into ah_vehicles.documents(garage,vehicle,period,job,kind,number,status,cost_rev,data,actor)
      values(g,p_vehicle,t.id,(a->>'id')::bigint,'internal',ah_vehicles.number(g,'internal'),case when complete then 'final' else 'draft' end,cost.revision,data,actor) returning * into d;
    else update ah_vehicles.documents set data=data,period=t.id,status=case when complete then 'final' else 'draft' end,cost_rev=cost.revision,rev=rev+1 where id=d.id returning * into d;end if;
    answer:=jsonb_build_object('document',d.id);
  elsif p_action='void_receipt' then
    if p_data-array['reason']<>'{}' or coalesce(length(btrim(p_data->>'reason')),0)=0 then raise exception 'AH_VEHICLE_ARGUMENTS';end if;
    update ah_vehicles.documents set status='void',rev=rev+1 where garage=g and vehicle=p_vehicle and id=p_id and kind='internal' returning * into d;
    if d.id is null then raise exception 'AH_VEHICLE_NOT_FOUND';end if;answer:=jsonb_build_object('document',d.id);
  end if;
  if p_action not in ('redeem','reverse') then update ah_vehicles.heads set rev=rev+1 where garage=g and vehicle=p_vehicle;end if;
  insert into ah_vehicles.events(garage,vehicle,action,actor,data) values(g,p_vehicle,p_action,actor,jsonb_build_object('input',p_data,'before',before_data,'result',answer));
  answer:=answer||jsonb_build_object('ok',true,'state',ah_vehicles.state(g,p_vehicle));
  insert into ah_vehicles.requests values(g,p_request,actor,args,answer);return answer;
end $manage$;
create function ah_vehicles.billing_redeem(g text,payload jsonb) returns void language plpgsql security definer set search_path='' as $$
declare v jsonb:=payload->'vehicleRedemption';bill jsonb;line jsonb;lines jsonb:='[]';i jsonb;r ah_vehicles.redemptions;seen integer[]:='{}';idx integer;
begin
  if v is null then return;end if;
  if payload->>'action'<>'issue' or jsonb_typeof(v) is distinct from 'object' or v-array['vehicle','rev','promise','qty','positions','reviewed','scopeConfirmed']<>'{}' or
    jsonb_typeof(v->'positions') is distinct from 'array' or jsonb_array_length(v->'positions')<1 then raise exception 'AH_VEHICLE_ARGUMENTS';end if;
  bill:=payload->'rows'->0;
  for i in select * from jsonb_array_elements(v->'positions') loop
    if jsonb_typeof(i)<>'number' or i::text!~'^[0-9]{1,3}$' then raise exception 'AH_VEHICLE_ARGUMENTS';end if;idx:=i::text::integer;
    if idx=any(seen) or idx>=jsonb_array_length(bill->'positionen') then raise exception 'AH_VEHICLE_ARGUMENTS';end if;seen:=seen||idx;line:=bill->'positionen'->idx;
    if jsonb_typeof(line->'preis') is distinct from 'number' or (line->>'preis')::numeric<=0 or line->'preisUnbekannt'='true' then raise exception 'AH_VEHICLE_PRICE_UNKNOWN';end if;
    lines:=lines||jsonb_build_array(line||'{"priceKnown":true}');
  end loop;
  r:=ah_vehicles.consume(g,(v->>'vehicle')::bigint,(v->>'promise')::uuid,(v->>'rev')::bigint,
    jsonb_build_object('job',bill->'auftragId','qty',v->'qty','jobVersion',payload->'orderVersion','reviewed',v->'reviewed','scopeConfirmed',v->'scopeConfirmed','lines',lines),(bill->>'id')::bigint);
end $$;
create function ah_vehicles.billing_void(g text,bid bigint) returns void language plpgsql security definer set search_path='' as $$
declare r ah_vehicles.redemptions;
begin
  for r in select * from ah_vehicles.redemptions where garage=g and bill=bid and status='active' for update loop perform ah_vehicles.reverse(g,r.id,'Rechnung storniert');end loop;
end $$;
do $billing$
declare def text:=pg_get_functiondef('ah_billing.write_book(uuid,jsonb)'::regprocedure);needle text;
begin
  needle:=$n$ for item in select value from jsonb_array_elements(payload->'rows') loop$n$;
  if strpos(def,needle)=0 then raise exception 'AH_VEHICLE_BILLING_REVIEW';end if;
  def:=replace(def,needle,E' perform ah_vehicles.billing_redeem(g,payload);\n'||needle);
  needle:=$n$   if op='change' then$n$;
  if strpos(def,needle)=0 then raise exception 'AH_VEHICLE_BILLING_REVIEW';end if;
  def:=replace(def,needle,$r$   if op<>'change' and before_bill is null and (a->>'auftragstyp'='intern' or a->>'typ'='intern' or a->>'internFahrzeugId' is not null or
     exists(select from ah_vehicles.documents d where d.garage=g and d.job=(a->>'id')::bigint and d.status<>'void')) then raise exception 'AH_BILL_ORDER';end if;
   if op='change' then$r$);
  needle:=$n$     update ah_billing.bills set rev=t,body=bill where garage=g and id=bid;$n$;
  if strpos(def,needle)=0 then raise exception 'AH_VEHICLE_BILLING_REVIEW';end if;
  def:=replace(def,needle,needle||E'\n     if bill->>\x27status\x27=\x27storniert\x27 then perform ah_vehicles.billing_void(g,bid);end if;');
  execute def;
end $billing$;
create function public.ah_vehicle_history(p_action text,p_vehicle bigint,p_id uuid default null,p_rev bigint default null,p_data jsonb default '{}',p_request uuid default null)
returns jsonb language sql security invoker set search_path='' as $$select ah_vehicles.manage(p_action,p_vehicle,p_id,p_rev,p_data,p_request)$$;
do $dispatcher$
declare def text:=pg_get_functiondef('public.ah_operation_rpc(text,uuid,text,jsonb)'::regprocedure);needle text:=$n$    when 'ah_cost_sheet' then$n$;
begin
  if strpos(def,needle)=0 then raise exception 'AH_VEHICLE_DISPATCHER_REVIEW';end if;
  execute replace(def,needle,$r$    when 'ah_vehicle_history' then
      if p_args-array['p_action','p_vehicle','p_id','p_rev','p_data','p_request']<>'{}'::jsonb or not p_args ?& array['p_action','p_vehicle'] then raise exception 'AH_OPERATION_ARGUMENTS';end if;
      answer:=public.ah_vehicle_history(p_args->>'p_action',(p_args->>'p_vehicle')::bigint,(p_args->>'p_id')::uuid,(p_args->>'p_rev')::bigint,coalesce(p_args->'p_data','{}'),(p_args->>'p_request')::uuid);
    when 'ah_cost_sheet' then$r$);
end $dispatcher$;
alter function ah_billing.archive() rename to archive_before_vehicle;
revoke all on function ah_billing.archive_before_vehicle() from public,anon,authenticated;
create function ah_billing.archive() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a jsonb:=ah_billing.archive_before_vehicle();list jsonb;
begin
  select coalesce(jsonb_agg(ah_vehicles.state(a->>'garage',vehicle) order by vehicle),'[]') into list from ah_vehicles.heads where garage=a->>'garage';
  return a||jsonb_build_object('vehicleHistory',list);
end $$;
revoke all on function ah_billing.archive() from public,anon,authenticated;
grant execute on function ah_billing.archive() to authenticated;
create function ah_vehicles.audit_guard() returns trigger language plpgsql set search_path='' as $$begin raise exception 'AH_VEHICLE_AUDIT_IMMUTABLE';end $$;
create trigger ah_vehicle_audit_guard before update or delete on ah_vehicles.events for each row execute function ah_vehicles.audit_guard();
do $acl$
declare f record;
begin
  for f in select oid::regprocedure as signature from pg_proc where pronamespace='ah_vehicles'::regnamespace loop
    execute format('revoke all on function %s from public,anon,authenticated',f.signature);
  end loop;
end $acl$;
revoke all on function public.ah_vehicle_history(text,bigint,uuid,bigint,jsonb,uuid) from public,anon,authenticated;
grant execute on function ah_vehicles.manage(text,bigint,uuid,bigint,jsonb,uuid),public.ah_vehicle_history(text,bigint,uuid,bigint,jsonb,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
