begin;

-- Einkaufsdaten bleiben ausserhalb der Werkstattaufträge und Kundenbelege.
create table ah_core.supplier_returns (
  garage text not null references public.ah_workshops(garage_id),
  id uuid not null,
  revision integer not null check (revision > 0),
  supplier text not null check (length(supplier) between 1 and 160),
  article text not null check (length(article) between 1 and 240),
  part_no text not null check (length(part_no) <= 160),
  reference text not null check (length(reference) <= 160),
  returned_on date not null,
  amount_cents integer not null check (amount_cents between 1 and 999999999),
  note text not null check (length(note) <= 1000),
  source_key text not null check (length(source_key) <= 500),
  credits jsonb not null default '[]' check (jsonb_typeof(credits) = 'array'),
  primary key (garage,id)
);
create unique index supplier_return_source on ah_core.supplier_returns (garage,source_key)
  where source_key <> '';

-- Jede angenommene Änderung ergibt einen Beleg, auch das Zurücknehmen
-- der letzten Gutschrift. Keine Kopie des gesamten Registers pro Klick.
create table ah_core.supplier_return_events (
  garage text not null,
  request_id uuid not null,
  actor uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  action text not null check (action in ('save','credit','undo')),
  payload jsonb not null,
  return_id uuid not null,
  revision integer not null,
  primary key (garage,request_id),
  foreign key (garage,return_id) references ah_core.supplier_returns(garage,id),
  unique (garage,return_id,revision)
);
alter table ah_core.supplier_returns enable row level security;
alter table ah_core.supplier_return_events enable row level security;
revoke all on ah_core.supplier_returns,ah_core.supplier_return_events from public,anon,authenticated;

create function ah_core.supplier_return_items(p_garage text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(r)-'garage' order by r.returned_on desc,r.id),'[]'::jsonb)
  from ah_core.supplier_returns r where r.garage=p_garage
$$;
revoke all on function ah_core.supplier_return_items(text) from public,anon,authenticated;

create function ah_core.ah_supplier_returns(
  p_garage text,p_actor uuid,p_action text,p_data jsonb,p_request_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $manage$
declare
  ctx jsonb:=public._ah_context();
  today date:=(clock_timestamp() at time zone 'Europe/Zurich')::date;
  event ah_core.supplier_return_events;
  item ah_core.supplier_returns;
  rid uuid;
  rev integer;
  cents integer;
  booked bigint;
  day date;
  receipt text;
  src text;
begin
  if (ctx->>'admin')::boolean is not true or p_actor is distinct from auth.uid()
      or p_garage is distinct from ctx->>'garage'
      or not exists(select from public.profile where id=p_actor and aktiv is true)
    then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>16384
      or coalesce(p_action,'') not in ('list','save','credit','undo')
    then raise exception 'AH_RETURN_INVALID'; end if;
  if p_action='list' then
    if p_data<>'{}' then raise exception 'AH_RETURN_INVALID'; end if;
    return jsonb_build_object('garage',p_garage,'items',ah_core.supplier_return_items(p_garage));
  end if;
  if p_request_id is null or coalesce(p_data->>'id','') !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      or jsonb_typeof(p_data->'revision') is distinct from 'number'
      or p_data->>'revision' !~ '^(0|[1-9][0-9]{0,8})$'
    then raise exception 'AH_RETURN_INVALID'; end if;
  rid:=(p_data->>'id')::uuid;
  rev:=(p_data->>'revision')::integer;

  -- Auch die erste Erfassung und eindeutige Quellen pro Garage serialisieren.
  perform pg_advisory_xact_lock(hashtextextended(p_garage,67));
  select * into event from ah_core.supplier_return_events
    where garage=p_garage and request_id=p_request_id;
  if found then
    if event.actor<>p_actor or event.action<>p_action or event.payload<>p_data
      then raise exception 'AH_RETURN_CONFLICT'; end if;
    return jsonb_build_object('garage',p_garage,'items',ah_core.supplier_return_items(p_garage),'replayed',true);
  end if;
  select * into item from ah_core.supplier_returns where garage=p_garage and id=rid for update;
  if coalesce(item.revision,0)<>rev or (rev=0 and p_action<>'save')
    then raise exception 'AH_RETURN_CONFLICT'; end if;
  if p_action in ('save','credit') then
    if jsonb_typeof(p_data->'amount_cents') is distinct from 'number'
        or p_data->>'amount_cents' !~ '^[1-9][0-9]{0,8}$'
      then raise exception 'AH_RETURN_AMOUNT'; end if;
    cents:=(p_data->>'amount_cents')::integer;
    day:=ah_contacts.date_value(case when p_action='save' then p_data->>'returned_on' else p_data->>'credited_on' end);
    if day is null or day>today or (p_action='credit' and day<item.returned_on)
      then raise exception 'AH_RETURN_DATE'; end if;
  end if;

  if p_action='save' then
    if item.credits<>'[]' then raise exception 'AH_RETURN_CONFLICT'; end if;
    src:=btrim(coalesce(p_data->>'source_key',''));
    if p_data-array['id','revision','supplier','article','part_no','reference','returned_on','amount_cents','note','source_key']<>'{}'
       or exists(select from jsonb_each(p_data) f where f.key not in ('revision','amount_cents')
                 and jsonb_typeof(f.value) not in ('string','null'))
       or coalesce(p_data->>'supplier','')!~'[^[:space:]]' or length(p_data->>'supplier')>160
       or coalesce(p_data->>'article','')!~'[^[:space:]]' or length(p_data->>'article')>240
       or length(p_data->>'part_no')>160 or length(p_data->>'reference')>160
       or length(p_data->>'note')>1000 or length(p_data->>'source_key')>500
      then raise exception 'AH_RETURN_INVALID'; end if;
    if (rev>0 and item.source_key<>src) or (src<>'' and exists(
      select from ah_core.supplier_returns where garage=p_garage and source_key=src and id<>rid
    )) then raise exception 'AH_RETURN_SOURCE'; end if;
    insert into ah_core.supplier_returns
      (garage,id,revision,supplier,article,part_no,reference,returned_on,amount_cents,note,source_key)
    values (p_garage,rid,rev+1,btrim(p_data->>'supplier'),btrim(p_data->>'article'),
      btrim(coalesce(p_data->>'part_no','')),btrim(coalesce(p_data->>'reference','')),
      day,cents,btrim(coalesce(p_data->>'note','')),src)
    on conflict (garage,id) do update set revision=excluded.revision,supplier=excluded.supplier,
      article=excluded.article,part_no=excluded.part_no,reference=excluded.reference,
      returned_on=excluded.returned_on,amount_cents=excluded.amount_cents,note=excluded.note;
  elsif p_action='credit' then
    if p_data-array['id','revision','number','credited_on','amount_cents']<>'{}'
       or jsonb_typeof(p_data->'number') not in ('string','null') or length(p_data->>'number')>120
      then raise exception 'AH_RETURN_INVALID'; end if;
    receipt:=btrim(coalesce(p_data->>'number',''));
    if receipt<>'' and exists(select from jsonb_array_elements(item.credits) c
       where lower(c->>'number')=lower(receipt))
      then raise exception 'AH_RETURN_DUPLICATE'; end if;
    select coalesce(sum((c->>'amount_cents')::integer),0) into booked from jsonb_array_elements(item.credits) c;
    if booked+cents>item.amount_cents then raise exception 'AH_RETURN_AMOUNT'; end if;
    update ah_core.supplier_returns set revision=rev+1,
      credits=credits||jsonb_build_array(jsonb_build_object('number',receipt,'credited_on',day,'amount_cents',cents))
      where garage=p_garage and id=rid;
  else
    if p_data-array['id','revision']<>'{}' then raise exception 'AH_RETURN_INVALID'; end if;
    if item.credits='[]' then raise exception 'AH_RETURN_CONFLICT'; end if;
    update ah_core.supplier_returns set revision=rev+1,credits=credits-(-1)
      where garage=p_garage and id=rid;
  end if;
  insert into ah_core.supplier_return_events (garage,request_id,actor,action,payload,return_id,revision)
    values (p_garage,p_request_id,p_actor,p_action,p_data,rid,rev+1);
  return jsonb_build_object('garage',p_garage,'items',ah_core.supplier_return_items(p_garage));
end $manage$;

create function public.ah_supplier_returns(p_garage text,p_actor uuid,p_action text,
  p_data jsonb default '{}',p_request_id uuid default null)
returns jsonb language sql security invoker set search_path='' as $$
  select ah_core.ah_supplier_returns(p_garage,p_actor,p_action,p_data,p_request_id)
$$;
revoke all on function ah_core.ah_supplier_returns(text,uuid,text,jsonb,uuid),
  public.ah_supplier_returns(text,uuid,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function ah_core.ah_supplier_returns(text,uuid,text,jsonb,uuid),
  public.ah_supplier_returns(text,uuid,text,jsonb,uuid) to authenticated;

-- Der bestehende Dispatcher prüft vor diesem Zweig die aktive Inhaberschaft.
do $dispatcher$
declare def text:=pg_get_functiondef('public.ah_operation_rpc(text,uuid,text,jsonb)'::regprocedure);
  needle text:=$n$    when 'ah_cost_sheet' then$n$;
begin
  if strpos(def,needle)=0 then raise exception 'AH_RETURN_DISPATCHER_REVIEW'; end if;
  execute replace(def,needle,$r$    when 'ah_supplier_returns' then
      if p_args-array['p_garage','p_actor','p_action','p_data','p_request_id']<>'{}'::jsonb
         or not p_args ?& array['p_garage','p_actor','p_action'] then raise exception 'AH_OPERATION_ARGUMENTS'; end if;
      answer:=public.ah_supplier_returns(p_args->>'p_garage',(p_args->>'p_actor')::uuid,p_args->>'p_action',
        coalesce(p_args->'p_data','{}'),(p_args->>'p_request_id')::uuid);
    when 'ah_cost_sheet' then$r$);
end $dispatcher$;

alter function ah_billing.archive() rename to archive_before_supplier_returns;
revoke all on function ah_billing.archive_before_supplier_returns() from public,anon,authenticated;
create function ah_billing.archive() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a jsonb:=ah_billing.archive_before_supplier_returns();
begin
  return a||jsonb_build_object('supplierReturns',case
    when exists(select from public.profile where id=auth.uid() and aktiv is true and rolle='admin')
      then ah_core.supplier_return_items(a->>'garage')
    else '[]'::jsonb end);
end $$;
revoke all on function ah_billing.archive() from public,anon,authenticated;
grant execute on function ah_billing.archive() to authenticated;
notify pgrst,'reload schema';
commit;
