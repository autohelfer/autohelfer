create or replace function ah_core.ah_check_fit() returns trigger language plpgsql security definer set search_path='' as $$
declare
  rec record; a jsonb; prior jsonb; marks jsonb; old_marks jsonb; result jsonb; row_fit record;
  c jsonb; mark jsonb; old_mark jsonb; closing boolean; changed boolean;
begin
  for rec in
    select f.job, f.n, b.job as previous
    from jsonb_array_elements(new.document->'auftraege') with ordinality f(job,n)
    left join jsonb_array_elements(old.document->'auftraege') b(job) on b.job->>'id'=f.job->>'id'
    where f.job is distinct from b.job
      and (f.job?'teileEinbau' or b.job?'teileEinbau' or
           f.job->>'status' in ('fertig','erledigt','freigegeben','fakturiert'))
  loop
    a:=rec.job; prior:=rec.previous;
    closing:=a->>'status' in ('fertig','erledigt','freigegeben','fakturiert') and coalesce(a->>'geloescht','false')<>'true'
      and (prior is null or (prior->>'status' is distinct from a->>'status' and not (
          coalesce(prior->>'status','') in ('erledigt','freigegeben','fakturiert') and not (prior?'teileEinbau')
          and a->>'status' in ('erledigt','freigegeben','fakturiert')))
        or (select jsonb_agg(x order by k) from ah_core.ah_fit_lines(prior) x)
           is distinct from (select jsonb_agg(x order by k) from ah_core.ah_fit_lines(a) x)
        or prior->'teileEinbau' is distinct from a->'teileEinbau');
    marks:=coalesce(a->'teileEinbau','{}'); old_marks:=coalesce(prior->'teileEinbau','{}');
    if jsonb_typeof(marks)<>'object' then raise exception 'AH_CONFLICT_FIT'; end if;
    changed:=marks<>old_marks;
    if changed then
      c:=public._ah_context();
      if c->>'garage' is distinct from new.garage_id or (c->>'admin'<>'true' and
           (nullif(c->>'name','') is null or lower(prior->>'mechanikerName') is distinct from lower(c->>'name')
            or lower(a->>'mechanikerName') is distinct from lower(c->>'name'))) then
        raise exception 'AH_OWN_ORDER_REQUIRED' using errcode='42501';
      end if;
      if prior is null or prior->>'status' not in ('offen','geplant','in_arbeit') or
           coalesce(prior->>'geloescht','false')='true' then raise exception 'AH_CONFLICT_FIT'; end if;
    end if;
    if not changed and not closing and not (a?'teileEinbau') then continue; end if;
    result:='{}';
    for row_fit in select * from ah_core.ah_fit_lines(a) loop
      mark:=marks->row_fit.k;old_mark:=old_marks->row_fit.k;
      if ah_core.ah_fit_declined(a,row_fit.src,row_fit.i) then
        if mark is not null and mark is distinct from old_mark then raise exception 'AH_CONFLICT_FIT_DECLINED'; end if;
        continue;
      end if;
      if mark is null or mark->'ref' is distinct from row_fit.ref then
        if closing or (mark is not null and mark is distinct from old_mark) then raise exception 'AH_CONFLICT_FIT_MISSING'; end if;
        continue;
      end if;
      if mark is distinct from old_mark then
        if mark-array['ref','status','am','von','actor']<>'{}'::jsonb
           or coalesce(mark->>'status','') not in ('verbaut','nicht_verbaut')
           or mark->>'actor' is distinct from c->>'actor' or mark->>'von' is distinct from c->>'name'
           or coalesce(mark->>'am','')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
           or not pg_input_is_valid(mark->>'am','timestamp with time zone')
           then raise exception 'AH_CONFLICT_FIT';end if;
      end if;
      result:=jsonb_set(result,array[row_fit.k],mark);
    end loop;
    if exists(select 1 from jsonb_each(marks) m where not (result?m.key)
        and old_marks->m.key is distinct from m.value) then raise exception 'AH_CONFLICT_FIT'; end if;
    -- Drop stale associations after line changes, so undoing an edit never revives a mark.
    if marks<>result then
      new.document:=jsonb_set(new.document,array['auftraege',(rec.n-1)::text,'teileEinbau'],result);
    end if;
  end loop;
  return new;
end $$;

create or replace function ah_approvals.available(doc jsonb,a jsonb,worker text,h numeric,slot jsonb) returns boolean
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
  if not exists (
    select 1 from jsonb_array_elements(
      case when jsonb_typeof(m->'anstellungen')='array' and m->'anstellungen'<>'[]'::jsonb
           then m->'anstellungen' else jsonb_build_array(m) end
    ) as periode
    where jsonb_typeof(periode)='object'
      and coalesce(nullif(periode->>'eintritt',''),day)<=day
      and coalesce(nullif(periode->>'austritt',''),day)>=day
  ) then return false;end if;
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
  if jsonb_typeof(doc->'_currentPlan')='object' then
    cap:=least(cap,coalesce((doc->'_currentPlan'->'tage'->>(extract(isodow from day::date)::int)::text)::numeric,0)
      *least(100,coalesce((doc->'_currentPlan'->>'produktivitaet')::numeric,80))/100);
  end if;
  return total<=floor(cap*60);
exception when invalid_text_representation or numeric_value_out_of_range then return false;
end $$;
create or replace function ah_approvals.book_manage(p_action text,p_job bigint,p_data jsonb) returns jsonb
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
      if ah_approvals.available(doc||jsonb_build_object('_currentPlan',
        (select content->worker from ah_core.resources where garage=g and area='capacity' for share)),a,worker,h,slot) is not true then raise exception 'AH_BOOK_TAKEN';end if;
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

create or replace function ah_approvals.book_customer(p_token text,p_at text) returns jsonb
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
    select 1 from public.profile p where p.id=r.actor and (p.garage_id::text=g or (p.rolle='admin' and p.aktiv is true and exists(select from ah_core.operation_pairs op where op.base=p.garage_id::text and op.live=g and op.owner_id=p.id and op.configured_at is not null))) and p.rolle='admin'
      and coalesce(to_jsonb(p)->>'aktiv','true')<>'false') then return null;end if;
  select document into doc from public.ah_workshops where garage_id=g for update;
  select x.value,x.ordinality-1 into a,idx from jsonb_array_elements(doc->'auftraege') with ordinality x where x.value->>'id'=r.job::text;
  if a is null or r.basis is distinct from ah_approvals.plan(a) then return null;end if;
  if r.chosen is null then
    if exists(select 1 from public.ah_workshop_sessions where garage_id=g and order_id=r.job and voided_at is null) then return null;end if;
    for slot in select value from jsonb_array_elements(r.slots) loop
      if ah_approvals.available(doc||jsonb_build_object('_currentPlan',
        (select content->r.mechanic from ah_core.resources where garage=g and area='capacity' for share)),a,r.mechanic,r.hours,slot) then free:=free||jsonb_build_array(slot->>'at');end if;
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

-- Nur beim Schreiben einer neuen Zahlung ergänzen, bestehende Belege nicht umschreiben.
create or replace function ah_billing.record_payment() returns trigger
language plpgsql set search_path='' as $$
declare
  paid_before numeric:=coalesce(nullif(old.body->>'bezahlt','')::numeric,0);
  delta numeric:=coalesce(nullif(new.body->>'bezahlt','')::numeric,0)-paid_before;
  history jsonb:=coalesce(old.body->'zahlungen','[]');
begin
  if delta=0 then return new; end if;
  if paid_before>0 and history='[]'::jsonb then
    history:=jsonb_build_array(jsonb_build_object('betrag',paid_before,'art',coalesce(old.body->>'zahlungsart','Übernommener Betrag'),
      'datum',coalesce(old.body->>'bezahltAm',left(old.body->>'updatedAt',10),old.body->>'datum')));
  end if;
  new.body:=jsonb_set(new.body,'{zahlungen}',history||jsonb_build_array(jsonb_build_object(
    'betrag',delta,'art',coalesce(new.body->>'zahlungsart','Einzahlung'),
    'datum',coalesce(new.body->>'bezahltAm',to_char(now() at time zone 'Europe/Zurich','YYYY-MM-DD')))));
  return new;
end $$;
revoke all on function ah_billing.record_payment() from public,anon,authenticated;
create trigger ah_record_payment before update of body on ah_billing.bills
for each row when(old.body->'bezahlt' is distinct from new.body->'bezahlt')
execute function ah_billing.record_payment();
