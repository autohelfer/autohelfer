-- Persönliche Terminauswahl für einen bestehenden Auftrag.
begin;
create table ah_approvals.bookings(
  id uuid primary key default gen_random_uuid(), garage text not null references public.ah_workshops(garage_id),
  job bigint not null, actor uuid not null, digest bytea not null unique,
  company text not null, mechanic text not null, hours numeric not null,
  basis jsonb not null, slots jsonb not null,
  created timestamptz not null default clock_timestamp(),expires timestamptz not null default (clock_timestamp()+interval '7 days'),
  revoked timestamptz, chosen text, booked timestamptz
);
create index ah_booking_job on ah_approvals.bookings(garage,job,created desc);
alter table ah_approvals.bookings enable row level security;
revoke all on ah_approvals.bookings from public,anon,authenticated;
create function ah_approvals.plan(a jsonb) returns jsonb language sql immutable strict set search_path='' as $$
  select jsonb_build_array(a->'kundeId',a->'fahrzeugId',a->'beschreibung',a->'datum',a->'ankunft',a->'abholung',a->'abholDatum',
      a->'status',a->'mechanikerName',a->'geplantH',a->'geloescht',a->'auftragstyp',a->'mfkDatum',a->'ersatzwagen')
$$;
-- Minuten seit 07.30, ohne die Mittagspause.
create function ah_approvals.workminute(t text) returns int language sql immutable set search_path='' as $$
 select case when t ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ((t>='07:30' and t<'12:00') or (t>='13:00' and t<'17:00'))
   then left(t,2)::int*60+right(t,2)::int-450-case when t>='13:00' then 60 else 0 end end
$$;
create function ah_approvals.available(doc jsonb,a jsonb,worker text,h numeric,slot jsonb) returns boolean
 language plpgsql stable set search_path='' as $$
declare stamp text:=slot->>'at'; day text:=left(stamp,10); first_min int:=ah_approvals.workminute(right(stamp,5));
  cap numeric:=(slot->>'capacity')::numeric; m jsonb; other jsonb; t int; mins int; total int:=ceil(h*60);
begin
  if coalesce(stamp,'')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}$' or first_min is null or h is null or
    h not between 0.25 and 8.5 or cap is null or cap not between h and 8.5 or first_min+total>510 or
    day::date<=(now() at time zone 'Europe/Zurich')::date or day::date>(now() at time zone 'Europe/Zurich')::date+90 or
    extract(isodow from day::date)>5 then return false;end if;
  select x into m from jsonb_array_elements(doc->'mitarbeiter') x where trim(concat_ws(' ',x->>'vorname',x->>'nachname'))=worker;
  if m is null or m->>'aktiv'='false' or exists(select 1 from jsonb_array_elements(m->'abwesenheiten') v
      where day between v->>'von' and v->>'bis') then return false;end if;
  for other in select x from jsonb_array_elements(doc->'auftraege') x where x->>'id'<>a->>'id'
    and x->>'datum'<=day and greatest(x->>'datum',x->>'abholDatum')>=day
    and coalesce(x->>'geloescht','false')<>'true' and coalesce(x->>'status','') not in ('offerte','storniert','fakturiert','freigegeben','erledigt','fertig')
  loop
    if other->>'fahrzeugId'=a->>'fahrzeugId' then return false;end if;
    if coalesce(other->>'mechanikerName','') not in ('',worker) then continue;end if;
    if nullif(other->>'abholDatum','') is not null and other->>'abholDatum'<>other->>'datum' then return false;end if;
    t:=ah_approvals.workminute(other->>'ankunft');
    if t is null or coalesce(other->>'geplantH','')!~'^[0-9]+([.][0-9]+)?$' then return false;end if;
    mins:=ceil((other->>'geplantH')::numeric*60);
    if mins<=0 or (first_min<t+mins and t<first_min+ceil(h*60)) then return false;end if;
    total:=total+mins;
  end loop;
  return total<=floor(cap*60);
end $$;

create function ah_approvals.book_manage(p_action text,p_job bigint,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c jsonb:=public._ah_context();g text:=c->>'garage';doc jsonb;a jsonb;worker text:=trim(p_data->>'mechanic');
  h numeric:=(p_data->>'hours')::numeric;slot jsonb;token text:=p_data->>'token';r ah_approvals.bookings;ver bigint;
begin
  if (c->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
  if p_action<>'read' then perform pg_advisory_xact_lock(hashtextextended(g,0));end if;
  select document,revision into doc,ver from public.ah_workshops where garage_id=g;
  select x into a from jsonb_array_elements(doc->'auftraege') x where x->>'id'=p_job::text;
  if a is null then raise exception 'AH_BOOK_JOB';end if;
  if p_action='create' then
    if ver is distinct from (p_data->>'revision')::bigint or not ah_approvals.allowed(a) or a->>'status' not in ('offen','geplant')
       or nullif(a->>'mfkDatum','') is not null or a->>'ersatzwagen'='true' or
       (nullif(a->>'abholDatum','') is not null and a->>'abholDatum'<>a->>'datum')
       or exists(select 1 from public.ah_workshop_sessions where garage_id=g and order_id=p_job and voided_at is null)
       then raise exception 'AH_BOOK_JOB';end if;
    if coalesce(token,'')!~'^[a-f0-9]{64}$' or coalesce(length(trim(p_data->>'company')),0) not between 1 and 150 or
       coalesce(length(worker),0)<1 or coalesce(jsonb_array_length(p_data->'slots'),0) not between 1 and 6 then raise exception 'AH_BOOK_INVALID';end if;
    for slot in select value from jsonb_array_elements(p_data->'slots') loop
      if ah_approvals.available(doc,a,worker,h,slot) is not true then raise exception 'AH_BOOK_TAKEN';end if;
    end loop;
    update ah_approvals.bookings set revoked=clock_timestamp() where garage=g and job=p_job and revoked is null;
    insert into ah_approvals.bookings(garage,job,actor,digest,company,mechanic,hours,basis,slots)
    values(g,p_job,(c->>'actor')::uuid,sha256(convert_to(token,'UTF8')),trim(p_data->>'company'),worker,h,ah_approvals.plan(a),p_data->'slots');
  elsif p_action='revoke' then
    update ah_approvals.bookings set revoked=clock_timestamp() where garage=g and job=p_job and id=(p_data->>'id')::uuid
      and revoked is null and chosen is null;
    if not found then raise exception 'AH_BOOK_TAKEN';end if;
  elsif p_action is distinct from 'read' then raise exception 'AH_BOOK_INVALID';end if;
  select * into r from ah_approvals.bookings where garage=g and job=p_job order by created desc limit 1;
  if not found then return null;end if;
  return (to_jsonb(r)-array['digest','basis','actor','garage'])||jsonb_build_object('valid',r.revoked is null and
    r.chosen is null and r.expires>clock_timestamp() and r.basis=ah_approvals.plan(a));
end $$;

create function ah_approvals.book_customer(p_token text,p_at text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare h bytea;g text;r ah_approvals.bookings;doc jsonb;a jsonb;idx int;slot jsonb;free jsonb:='[]';dt timestamptz;
begin
  if coalesce(p_token,'')!~'^[a-f0-9]{64}$' then return null;end if;
  h:=sha256(convert_to(p_token,'UTF8'));
  select garage into g from ah_approvals.bookings where digest=h;
  if g is null then return null;end if;
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  select * into r from ah_approvals.bookings where digest=h for update;
  dt:=clock_timestamp();
  if not found or r.revoked is not null or r.expires<=dt or not exists(
    select 1 from public.profile p where p.id=r.actor and p.garage_id::text=g and p.rolle='admin'
      and coalesce(to_jsonb(p)->>'aktiv','true')<>'false') then return null;end if;
  select document into doc from public.ah_workshops where garage_id=g for update;
  select x.value,x.ordinality-1 into a,idx from jsonb_array_elements(doc->'auftraege') with ordinality x where x.value->>'id'=r.job::text;
  if a is null or r.basis is distinct from ah_approvals.plan(a) then return null;end if;
  if r.chosen is null then
    if exists(select 1 from public.ah_workshop_sessions where garage_id=g and order_id=r.job and voided_at is null) then return null;end if;
    for slot in select value from jsonb_array_elements(r.slots) loop
      if ah_approvals.available(doc,a,r.mechanic,r.hours,slot) then free:=free||jsonb_build_array(slot->>'at');end if;
    end loop;
    if p_at is not null and free ? p_at then
      a:=a||jsonb_build_object('datum',left(p_at,10),'ankunft',right(p_at,5),'geplantH',r.hours,'mechanikerName',r.mechanic,
         'abholDatum','','abholung','','status','geplant','updatedAt',dt,'kundenBuchungAm',dt);
      update public.ah_workshops set document=jsonb_set(doc,array['auftraege',idx::text],a),revision=revision+1,
        updated_by=r.actor,updated_at=dt where garage_id=g;
      update ah_approvals.bookings set booked=dt,chosen=p_at,basis=ah_approvals.plan(a) where id=r.id returning * into r;
    end if;
  end if;
  return jsonb_build_object('company',r.company,'expires',r.expires,'chosen',r.chosen,'slots',case when r.chosen is null then free else '[]' end);
end $$;
create function public.ah_book_manage(p_action text,p_job bigint,p_data jsonb default '{}') returns jsonb
language sql security invoker set search_path='' as $$select ah_approvals.book_manage(p_action,p_job,p_data)$$;
create function public.ah_book_customer(p_token text,p_at text default null) returns jsonb
language sql security invoker set search_path='' as $$select ah_approvals.book_customer(p_token,p_at)$$;
revoke execute on function ah_approvals.workminute(text),ah_approvals.available(jsonb,jsonb,text,numeric,jsonb),ah_approvals.plan(jsonb),
  ah_approvals.book_manage(text,bigint,jsonb),ah_approvals.book_customer(text,text),public.ah_book_manage(text,bigint,jsonb),public.ah_book_customer(text,text) from public,anon,authenticated;
grant execute on function ah_approvals.book_manage(text,bigint,jsonb),public.ah_book_manage(text,bigint,jsonb) to authenticated;
grant execute on function ah_approvals.book_customer(text,text),public.ah_book_customer(text,text) to anon,authenticated;

alter function ah_billing.archive() rename to archive_base;
revoke execute on function ah_billing.archive_base() from public,anon,authenticated;
create function ah_billing.archive() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare content jsonb:=ah_billing.archive_base();
begin
 return content||jsonb_build_object('bookings',coalesce((select jsonb_agg(to_jsonb(b)-'digest' order by created) from ah_approvals.bookings b where garage=content->>'garage'),'[]'));
end $$;
revoke execute on function ah_billing.archive() from public,anon;
grant execute on function ah_billing.archive() to authenticated;
create or replace function public.ah_garage_archive() returns jsonb language sql stable security invoker set search_path='' as $$select ah_billing.archive()$$;
commit;
