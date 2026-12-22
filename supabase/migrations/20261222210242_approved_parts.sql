begin;
-- Originalofferte und Basis bleiben unverändert. Der Archivexport übernimmt die
-- zusätzlichen Spalten über to_jsonb(request) ohne den Link-Hash.

alter table ah_approvals.requests
  add column optional_lines integer[] not null default '{}',
  add column declined_lines integer[] not null default '{}',
  add column accepted_offer jsonb,
  add column onsite boolean not null default false,
  add column signature jsonb,
  add constraint ah_approval_signed check (
    (signature is not null)=(onsite and decision is not distinct from 'approved')
  ),
  add constraint ah_approval_selection check (
    declined_lines <@ optional_lines
    and ((declined_lines='{}' and accepted_offer is null) or
         (cardinality(declined_lines)>0 and decision is not distinct from 'approved' and accepted_offer is not null))
  );

create or replace function ah_approvals.manage(p_action text,p_job bigint,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  on_site boolean:=coalesce(p_data->'onsite'='true'::jsonb,false);
  opt jsonb:=coalesce(p_data->'optionalLines','[]'::jsonb);
  optional integer[]:='{}';idx integer:=0;part boolean;
  c jsonb:=public._ah_context();g text:=c->>'garage';a jsonb;
  v jsonb;ln jsonb;items jsonb:='[]';price numeric;qty numeric;discount numeric;amount numeric;
  sub numeric:=0;vat numeric;tax numeric;res jsonb;token text:=p_data->>'token'; company text:=trim(p_data->>'company');
begin
  if (c->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
  if p_action='overview' then
    with latest as (
      select distinct on(job) job,created,decision,expires,revoked,answered,basis,declined_lines,coalesce(accepted_offer,offer)->'total' as total
      from ah_approvals.requests where garage=g order by job,created desc,id desc
    ), jobs as (
      select x as doc from public.ah_workshops w cross join lateral jsonb_array_elements(w.document->'auftraege') x
      where w.garage_id=g and ah_approvals.allowed(x)
    )
    select coalesce(jsonb_agg(jsonb_build_object('job',r.job,'declinedLines',r.declined_lines,'total',r.total,'answered',r.answered,
      'state',case when r.basis<>ah_approvals.basis(j.doc) then 'changed' when r.decision is not null then r.decision
       when r.expires<=clock_timestamp() then 'expired' else 'open' end) order by coalesce(r.answered,r.created) desc),'[]')
      into res from latest r join jobs j on j.doc->>'id'=r.job::text where r.revoked is null;
    return res;
  end if;
  if p_action in ('create','revoke') then perform pg_advisory_xact_lock(hashtextextended(g,0));end if;
  select x into a from public.ah_workshops w cross join lateral jsonb_array_elements(w.document->'auftraege') x
    where w.garage_id=g and x->>'id'=p_job::text;
  if a is null then raise exception 'AH_APPROVAL_ORDER';end if;
  if p_action='create' then
    if not ah_approvals.allowed(a) or (p_data->'basis') is distinct from ah_approvals.basis(a) then raise exception 'AH_APPROVAL_CHANGED';end if;
    if coalesce(token,'')!~'^[0-9a-f]{64}$' or coalesce(length(company),0) not between 1 and 150 then raise exception 'AH_APPROVAL_INVALID';end if;
    vat:=(p_data->>'vat')::numeric;
    if vat is null or vat not in (0,2.6,8.1) then raise exception 'AH_APPROVAL_INVALID';end if;
    -- Dieselben nullbasierten, sichtbaren Zeilen wie ahJobLines. Die Herkunft
    -- bestimmt die Wählbarkeit, nie die vom Browser mitgeschickte Vorschau.
    if jsonb_typeof(opt)<>'array' then raise exception 'AH_APPROVAL_OPTIONAL';end if;
    for ln,part in
      select e.value, (src.k='material' or (src.k='positionen' and e.value->>'typ'='material'))
      from (values(1,'positionen'),(2,'material'),(3,'diverses')) src(n,k)
      cross join lateral jsonb_array_elements(nullif(a->src.k,'null'::jsonb)) with ordinality e(value,i)
      order by src.n,e.i
    loop
      if coalesce(ln->>'beschreibung','') ~ '^[[:space:]]*$' and coalesce(nullif(ln->>'preis',''),'0')::numeric=0 then continue;end if;
      if part and opt @> jsonb_build_array(idx) then optional:=array_append(optional,idx);end if;
      idx:=idx+1;
      price:=(ln->>'preis')::numeric;qty:=(ln->>'menge')::numeric;discount:=coalesce(nullif(ln->>'rabatt','')::numeric,0);
      if coalesce(length(trim(ln->>'beschreibung')),0) not between 1 and 1500 or
         coalesce(price,0) not between 0.001 and 10000000 or coalesce(qty,0) not between 0.001 and 100000 or
         discount not between 0 and 100 then raise exception 'AH_APPROVAL_INVALID';end if;
      amount:=round(round(price*qty,2)*(100-discount)/100,2);sub:=sub+amount;
      items:=items||jsonb_build_array(jsonb_build_object('label',trim(ln->>'beschreibung'),'qty',qty,'price',price,'discount',discount,'amount',amount));
    end loop;
    -- Genau einmal und in Zeilenfolge. Fremde, leere und Pflichtzeilen scheitern.
    if to_jsonb(optional)<>opt then raise exception 'AH_APPROVAL_OPTIONAL';end if;
    tax:=round(sub*vat/5)/20;
    v:=jsonb_build_object('company',company,'lines',items,'net',sub,'vat',vat,'tax',tax,'total',round((sub+tax)*20)/20);
    if sub<=0 or v is distinct from p_data->'preview' then raise exception 'AH_APPROVAL_PREVIEW';end if;
    update ah_approvals.requests set revoked=clock_timestamp() where garage=g and job=p_job and revoked is null;
    insert into ah_approvals.requests(garage,job,actor,digest,basis,offer,optional_lines,onsite,expires)
      values(g,p_job,(c->>'actor')::uuid,sha256(convert_to(token,'UTF8')),ah_approvals.basis(a),v,optional,on_site,
        clock_timestamp()+case when on_site then interval '30 minutes' else interval '7 days' end);
  elsif p_action='revoke' then
    update ah_approvals.requests set revoked=clock_timestamp() where garage=g and job=p_job and id=(p_data->>'id')::uuid
      and revoked is null and decision is null;
    if not found then raise exception 'AH_APPROVAL_CHANGED'; end if;
  elsif p_action is distinct from 'read' then raise exception 'AH_APPROVAL_INVALID';end if;
  -- Nur die Garage sieht Verlauf und Entscheid. Ein neuer Link ersetzt den vorherigen.
  select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'created',q.created,'expires',q.expires,'decision',q.decision,
    'answered',q.answered,'revoked',q.revoked,'offer',coalesce(q.accepted_offer,q.offer),
    'onsite',q.onsite,'signature',q.signature,'optionalLines',q.optional_lines,'declinedLines',q.declined_lines,'same',q.basis=ah_approvals.basis(a),
    'state',case when q.revoked is not null then 'revoked'
      when not ah_approvals.allowed(a) or q.basis<>ah_approvals.basis(a) then 'changed'
      when q.decision is not null then q.decision when q.expires<=clock_timestamp() then 'expired' else 'open' end)
    || case when q.accepted_offer is null then '{}'::jsonb else jsonb_build_object('originalOffer',q.offer) end
    order by q.created desc,q.id desc),'[]') into res from ah_approvals.requests q where q.garage=g and q.job=p_job;
  return res;
end $$;

create or replace function ah_approvals.customer(p_token text,p_choice text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  req ah_approvals.requests;g text;a jsonb;h bytea;
  ink jsonb; raw text; points text[];
  declined integer[]:='{}';accepted jsonb;kept jsonb;sub numeric;vat numeric;tax numeric;
begin
  if coalesce(p_token,'')!~'^[0-9a-f]{64}$' or p_choice is null then return null;end if;
  -- Bei der Unterschrift nur begrenzte Zeichenpunkte, weder Markup noch Bilddateien.
  -- Die Kundenansicht bekommt nie eine gespeicherte Unterschrift zurück.
  if left(p_choice,7)='signed:' then
    if length(p_choice)>65536 or length(p_choice)-length(replace(p_choice,'|',''))<>1 then return null;end if;
    raw:=split_part(p_choice,'|',2);
    p_choice:=substr(split_part(p_choice,'|',1),8);
    if left(p_choice,8)<>'approved' or raw !~ '^[0-9,;]+$' then return null;end if;
    points:=string_to_array(raw,';');
    if cardinality(points) not between 3 and 2000
      or exists(select 1 from unnest(points) v where v!~'^[0-9]{1,3},[0-9]{1,3},[01]$') then return null;end if;
    if right(points[1],1)<>'0' then return null;end if;
    select jsonb_agg(jsonb_build_array(x,y,m) order by pos) into ink
    from (select split_part(v,',',1)::int x,split_part(v,',',2)::int y,split_part(v,',',3)::int m,pos
      from unnest(points) with ordinality t(v,pos)) t
    having max(x)<=600 and max(y)<=220 and (max(x)-min(x)>=8 or max(y)-min(y)>=8) and sum(m)>=2;
    if ink is null then return null;end if;
  end if;
  -- Schnittstelle unverändert. Teilzustimmung: approved:[1,3]. Beträge werden
  -- ausschliesslich auf dem Server aus dem gespeicherten Angebot errechnet.
  if p_choice not in ('read','approved','declined') then
    if length(p_choice)>65536 or p_choice !~ '^approved:\[(0|[1-9][0-9]{0,8})(,(0|[1-9][0-9]{0,8}))*\]$'
      then return null;end if;
    declined:=string_to_array(substr(p_choice,11,length(p_choice)-11),',')::integer[];
    p_choice:='approved';
  end if;
  h:=sha256(convert_to(p_token,'UTF8'));
  select garage into g from ah_approvals.requests where digest=h;
  if g is null then return null;end if;
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  select * into req from ah_approvals.requests where digest=h for update;
  if not found or req.revoked is not null or req.expires<=clock_timestamp() then return null;end if;
  select x into a from public.ah_workshops w cross join lateral jsonb_array_elements(w.document->'auftraege') x
    where w.garage_id=g and x->>'id'=req.job::text;
  if not ah_approvals.allowed(a) or req.basis is distinct from ah_approvals.basis(a) then return null;end if;
  if cardinality(declined)>0 and declined<>array(
    select idx from unnest(req.optional_lines) as u(idx) where idx=any(declined) order by idx
  ) then return null;end if;
  if p_choice<>'read' and req.decision is null then
    if p_choice='approved' and req.onsite<>(ink is not null) then return null;end if;
    if cardinality(declined)>0 then
      select jsonb_agg(e.item order by e.i),sum((e.item->>'amount')::numeric) into kept,sub
        from jsonb_array_elements(req.offer->'lines') with ordinality e(item,i)
        where (e.i-1)<>all(declined);
      if coalesce(sub,0)<=0 then return null;end if;
      vat:=(req.offer->>'vat')::numeric;
      tax:=round(sub*vat/5)/20;
      accepted:=req.offer||jsonb_build_object('lines',kept,'net',sub,'tax',tax,'total',round((sub+tax)*20)/20);
      if (accepted->>'total')::numeric<=0 then return null;end if;
    end if;
    update ah_approvals.requests set decision=p_choice,answered=clock_timestamp(),
      declined_lines=declined,accepted_offer=accepted,signature=ink where id=req.id returning * into req;
  end if;
  return jsonb_build_object('offer',coalesce(req.accepted_offer,req.offer),'expires',req.expires,
    'onsite',req.onsite,'choice',req.decision,'answered',req.answered,'optionalLines',req.optional_lines,'declinedLines',req.declined_lines)
    || case when req.accepted_offer is null then '{}'::jsonb else jsonb_build_object('originalOffer',req.offer) end;
end $$;

-- Project only rejected item references into workshop data. No offer, token, supplier
-- cost or customer details are copied from the private approval record.

create function ah_core.part_key(p jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_build_array(coalesce(p->>'artNr',''),coalesce(p->>'beschreibung',p->>'bezeichnung',''))
$$;
create or replace function ah_core.ah_fit_declined(a jsonb, src text, i integer) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(src in ('material','positionen') and a->src->i is not null
    and (src='material' or a->src->i->>'typ'='material')
    and a#>>'{teileFreigabe,job}'=a->>'id'
    and exists (
      select 1 from jsonb_array_elements(a#>'{teileFreigabe,abgelehnt}') d
      where d->>'src'=src and d->'key'=ah_core.part_key(a->src->i)
        and ((d->>'copies')::int=1 or (d->>'i')::int=i or (d->>'copies')::int<>
          (select count(*) from jsonb_array_elements(a->src) p where ah_core.part_key(p)=d->'key'))
    ),false)
$$;

-- Same identity as ahFitRef. Logistics, notes and prices are independent of installation.
create function ah_core.ah_fit_lines(a jsonb)
returns table(k text,src text,i integer,ref jsonb)
language sql immutable set search_path='' as $$
  select s||':'||(n-1)::text,s,(n-1)::integer,
    jsonb_build_array(a->'id',a->'kundeId',a->'fahrzeugId',s,n-1,p->'id',p->'katalogId',
      coalesce(nullif(p->'artNr','null'),'""'::jsonb),coalesce(nullif(p->'beschreibung','null'),'""'::jsonb),
      coalesce(nullif(p->'bezeichnung','null'),'""'::jsonb),p->'menge')
  from unnest(array['material','positionen','mechMaterial']) s
  cross join lateral jsonb_array_elements(case when jsonb_typeof(a->s)='array' then a->s else '[]'::jsonb end) with ordinality u(p,n)
  where (p->>'typ'='material' or (s<>'positionen' and coalesce(p->>'typ','')=''))
    and concat(p->>'beschreibung',p->>'bezeichnung',p->>'artNr') ~ '[^[:space:]]'
$$;
revoke all on function ah_core.ah_fit_lines(jsonb) from public,anon,authenticated;

-- Applies to normal saves as well as the single-transaction tyre-change handoff.
-- Orders already closed before the change require no backfill.
create function ah_core.ah_check_fit() returns trigger language plpgsql security definer set search_path='' as $$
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
           (b.job->>'status' in ('offen','geplant','in_arbeit')
           and f.job->>'status' in ('fertig','erledigt','freigegeben','fakturiert')))
  loop
    a:=rec.job; prior:=rec.previous;
    closing:=prior->>'status' in ('offen','geplant','in_arbeit') and
      a->>'status' in ('fertig','erledigt','freigegeben','fakturiert') and coalesce(a->>'geloescht','false')<>'true';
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
revoke all on function ah_core.ah_check_fit() from public,anon,authenticated;
create trigger ah_check_fit before update of document on public.ah_workshops
for each row execute function ah_core.ah_check_fit();

-- Approval changes run under the same garage lock as the original workshop patch.
-- An earlier rejection remains in force until the next explicit customer decision.
create function ah_core.apply_parts_decision() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  job jsonb; pos int; k text; p jsonb; n int; l int:=-1; parts jsonb:='[]'; next_job jsonb;
  copies int; stamp timestamptz;
begin
  if new.decision is null or old.decision is not null or new.revoked is not null then return new; end if;
  select t.a,t.ord-1 into job,pos from public.ah_workshops w,
    lateral jsonb_array_elements(w.document->'auftraege') with ordinality t(a,ord)
    where w.garage_id=new.garage and t.a->>'id'=new.job::text for update of w;
  if job is null or new.basis is distinct from ah_approvals.basis(job) then raise exception 'AH_APPROVAL_CHANGED';end if;
  if new.decision='declined' or cardinality(new.declined_lines)>0 then
    foreach k in array array['positionen','material'] loop
      for p,n in select value,ordinality-1 from jsonb_array_elements(nullif(job->k,'null'::jsonb)) with ordinality loop
        if coalesce(p->>'beschreibung','') ~ '^[[:space:]]*$' and coalesce(nullif(p->>'preis',''),'0')::numeric=0 then continue;end if;
        l:=l+1;
        if (k='material' or p->>'typ'='material') and (new.decision='declined' or l=any(new.declined_lines)) then
          select count(*) into copies from jsonb_array_elements(nullif(job->k,'null'::jsonb)) z where ah_core.part_key(z)=ah_core.part_key(p);
          parts:=parts||jsonb_build_array(jsonb_build_object('src',k,'i',n,'key',ah_core.part_key(p),'copies',copies));
        end if;
      end loop;
    end loop;
  end if;
  next_job:=job-'teileFreigabe';
  if jsonb_array_length(parts)>0 then
    next_job:=next_job||jsonb_build_object('teileFreigabe',jsonb_build_object('job',new.job,'abgelehnt',parts));
  end if;
  if next_job is distinct from job then
    stamp:=clock_timestamp();
    update public.ah_workshops set revision=revision+1,updated_at=stamp,
      document=jsonb_set(document,array['auftraege',pos::text],next_job||jsonb_build_object('updatedAt',stamp))
      where garage_id=new.garage;
  end if;
  return new;
end $$;
create trigger ah_apply_parts_decision after update of decision on ah_approvals.requests
for each row execute function ah_core.apply_parts_decision();

-- Regular clients cannot erase an answer by sending an outdated material list.
create function ah_core.guard_parts_decision() returns trigger
language plpgsql set search_path='' as $$
begin
  if pg_trigger_depth()=1 and exists(
    select 1 from jsonb_array_elements(new.document->'auftraege') a
    left join jsonb_array_elements(old.document->'auftraege') b on b->>'id'=a->>'id'
    where (a ? 'teileFreigabe' or b ? 'teileFreigabe') and a->'teileFreigabe' is distinct from b->'teileFreigabe'
  ) then raise exception 'AH_APPROVAL_CHANGED';end if;
  return new;
end $$;
create trigger ah_guard_parts_decision before update of document on public.ah_workshops
for each row execute function ah_core.guard_parts_decision();
revoke all on function ah_core.part_key(jsonb),ah_core.ah_fit_declined(jsonb,text,integer),
  ah_core.apply_parts_decision(),ah_core.guard_parts_decision() from public,anon,authenticated;
commit;
