-- Versionierte Kundenfreigaben. Kein direkter Zugriff auf die Tabelle.
begin;
create schema ah_approvals;
revoke all on schema ah_approvals from public,anon,authenticated;
grant usage on schema ah_approvals to anon,authenticated;
create table ah_approvals.requests (
  id uuid primary key default gen_random_uuid(),
  garage text not null references public.ah_workshops(garage_id),
  job bigint not null, actor uuid not null, digest bytea not null unique,
  created timestamptz not null default clock_timestamp(),
  expires timestamptz not null default (clock_timestamp()+interval '7 days'),
  revoked timestamptz, answered timestamptz, decision text check(decision in ('approved','declined')),
  basis jsonb not null, offer jsonb not null,
  check((answered is null)=(decision is null))
);
create index ah_approvals_jobs on ah_approvals.requests(garage,job,created desc);
alter table ah_approvals.requests enable row level security;
revoke all on ah_approvals.requests from public,anon,authenticated;

create function ah_approvals.basis(a jsonb) returns jsonb language sql immutable strict set search_path='' as $$
  select jsonb_build_object('kundeId',a->'kundeId','fahrzeugId',a->'fahrzeugId','beschreibung',a->'beschreibung',
      'positionen',a->'positionen','material',a->'material','diverses',a->'diverses')
$$;
create function ah_approvals.allowed(a jsonb) returns boolean language sql immutable set search_path='' as $$
  select a is not null and a->>'kundeId' is not null and a->>'fahrzeugId' is not null and
    coalesce(a->>'auftragstyp','')<>'intern' and coalesce(a->>'geloescht','false')<>'true'
    and coalesce(a->>'status','') in ('offerte','offen','geplant','in_arbeit','fertig','freigegeben','erledigt')
$$;
create function ah_approvals.manage(p_action text,p_job bigint,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  c jsonb:=public._ah_context();g text:=c->>'garage';a jsonb;
  v jsonb;ln jsonb;items jsonb:='[]';price numeric;qty numeric;discount numeric;amount numeric;
  sub numeric:=0;vat numeric;tax numeric;res jsonb;token text:=p_data->>'token'; company text:=trim(p_data->>'company');
begin
  if (c->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
  if p_action='overview' then
    with latest as (
      select distinct on(job) job,created,decision,expires,revoked,answered,basis,offer->'total' as total
      from ah_approvals.requests where garage=g order by job,created desc
    ), jobs as (
      select x as doc from public.ah_workshops w cross join lateral jsonb_array_elements(w.document->'auftraege') x
      where w.garage_id=g and ah_approvals.allowed(x)
    )
    select coalesce(jsonb_agg(jsonb_build_object('job',r.job,'total',r.total,'answered',r.answered,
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
    for ln in select value from jsonb_array_elements(coalesce(a->'positionen','[]')||coalesce(a->'material','[]')||coalesce(a->'diverses','[]')) loop
      if coalesce(trim(ln->>'beschreibung'),'')='' and coalesce(nullif(ln->>'preis',''),'0')::numeric=0 then continue;end if;
      price:=(ln->>'preis')::numeric;qty:=(ln->>'menge')::numeric;discount:=coalesce(nullif(ln->>'rabatt','')::numeric,0);
      if coalesce(length(trim(ln->>'beschreibung')),0) not between 1 and 1500 or
         coalesce(price,0) not between 0.001 and 10000000 or coalesce(qty,0) not between 0.001 and 100000 or
         discount not between 0 and 100 then raise exception 'AH_APPROVAL_INVALID';end if;
      amount:=round(round(price*qty,2)*(100-discount)/100,2);sub:=sub+amount;
      items:=items||jsonb_build_array(jsonb_build_object('label',trim(ln->>'beschreibung'),'qty',qty,'price',price,'discount',discount,'amount',amount));
    end loop;
    tax:=round(sub*vat/5)/20;
    v:=jsonb_build_object('company',company,'lines',items,'net',sub,'vat',vat,'tax',tax,'total',round((sub+tax)*20)/20);
    if sub<=0 or v is distinct from p_data->'preview' then raise exception 'AH_APPROVAL_PREVIEW';end if;
    update ah_approvals.requests set revoked=clock_timestamp() where garage=g and job=p_job and revoked is null;
    insert into ah_approvals.requests(garage,job,actor,digest,basis,offer)
      values(g,p_job,(c->>'actor')::uuid,sha256(convert_to(token,'UTF8')),ah_approvals.basis(a),v);
  elsif p_action='revoke' then
    update ah_approvals.requests set revoked=clock_timestamp() where garage=g and job=p_job and id=(p_data->>'id')::uuid
      and revoked is null and decision is null;
    if not found then raise exception 'AH_APPROVAL_CHANGED'; end if;
  elsif p_action is distinct from 'read' then raise exception 'AH_APPROVAL_INVALID';end if;
  -- Nur die Garage sieht Verlauf und Entscheid. Ein neuer Link ersetzt den vorherigen.
  select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'created',q.created,'expires',q.expires,'decision',q.decision,
    'answered',q.answered,'revoked',q.revoked,'offer',q.offer,'same',q.basis=ah_approvals.basis(a),
    'state',case when q.decision is not null then q.decision when q.revoked is not null then 'revoked'
      when q.expires<=clock_timestamp() then 'expired'
      when not ah_approvals.allowed(a) or q.basis<>ah_approvals.basis(a) then 'changed' else 'open' end)
    order by q.created desc),'[]') into res from ah_approvals.requests q where q.garage=g and q.job=p_job;
  return res;
end $$;

create function ah_approvals.customer(p_token text,p_choice text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare req ah_approvals.requests;g text;a jsonb;h bytea;
begin
  if coalesce(p_token,'')!~'^[0-9a-f]{64}$' or coalesce(p_choice,'') not in ('read','approved','declined') then return null;end if;
  h:=sha256(convert_to(p_token,'UTF8'));
  select garage into g from ah_approvals.requests where digest=h;
  if g is null then return null;end if;
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  select * into req from ah_approvals.requests where digest=h for update;
  if not found or req.revoked is not null or req.expires<=clock_timestamp() then return null;end if;
  select x into a from public.ah_workshops w cross join lateral jsonb_array_elements(w.document->'auftraege') x
    where w.garage_id=g and x->>'id'=req.job::text;
  if not ah_approvals.allowed(a) or req.basis is distinct from ah_approvals.basis(a) then return null;end if;
  if p_choice<>'read' and req.decision is null then
    update ah_approvals.requests set decision=p_choice,answered=clock_timestamp() where id=req.id returning * into req;
  end if;
  return jsonb_build_object('offer',req.offer,'expires',req.expires,'choice',req.decision,'answered',req.answered);
end $$;
create function public.ah_approval_manage(p_action text,p_job bigint,p_data jsonb default '{}') returns jsonb
  language sql security invoker set search_path='' as $$select ah_approvals.manage(p_action,p_job,p_data)$$;
create function public.ah_approval_customer(p_token text,p_choice text default 'read') returns jsonb
  language sql security invoker set search_path='' as $$select ah_approvals.customer(p_token,p_choice)$$;
revoke execute on all functions in schema ah_approvals from public,anon,authenticated;
revoke execute on function public.ah_approval_manage(text,bigint,jsonb),public.ah_approval_customer(text,text) from public,anon,authenticated;
grant execute on function ah_approvals.manage(text,bigint,jsonb),public.ah_approval_manage(text,bigint,jsonb) to authenticated;
grant execute on function ah_approvals.customer(text,text),public.ah_approval_customer(text,text) to anon,authenticated;
commit;
