begin;
-- Nur die freiwilligen Ziele der Garage in Basispunkten. Keine Einkaufspreise oder Kundendaten.
create table ah_core.margin_targets (
  garage text primary key references public.ah_workshops(garage_id),
  revision integer not null check (revision>0),
  targets jsonb not null check (jsonb_typeof(targets)='object'),
  actor uuid not null,
  changed timestamptz not null default clock_timestamp()
);
alter table ah_core.margin_targets enable row level security;
revoke all on ah_core.margin_targets from public,anon,authenticated;

create function ah_core.margin_state(g text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('garage',g,'revision',coalesce(m.revision,0),'targets',coalesce(m.targets,'{}'::jsonb))
  from (values(g)) s(id) left join ah_core.margin_targets m on m.garage=s.id
$$;
revoke all on function ah_core.margin_state(text) from public,anon,authenticated;

create function ah_core.ah_margin_targets(p_garage text,p_actor uuid,p_revision integer,p_targets jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ctx jsonb:=public._ah_context(); oldrow ah_core.margin_targets;
begin
  if (ctx->>'admin')::boolean is not true or p_actor is distinct from auth.uid()
     or p_garage is distinct from ctx->>'garage'
     or not exists(select from public.profile where id=p_actor and aktiv is true and rolle='admin')
    then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501'; end if;
  if p_revision is null and p_targets is null then return ah_core.margin_state(p_garage); end if;
  if p_revision is null or p_revision<0 or jsonb_typeof(p_targets) is distinct from 'object'
    then raise exception 'AH_MARGIN_INVALID'; end if;
  if p_targets-array['parts','tyres','oil','external','total']<>'{}'::jsonb
     or exists(select from jsonb_each(p_targets) e where jsonb_typeof(e.value)<>'number'
               or e.value::text !~ '^(0|[1-9][0-9]{0,3})$')
    then raise exception 'AH_MARGIN_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_garage,68));
  select * into oldrow from ah_core.margin_targets where garage=p_garage for update;
  if p_revision<>coalesce(oldrow.revision,0) then
    if p_revision=oldrow.revision-1 and oldrow.actor=p_actor and oldrow.targets=p_targets
      then return ah_core.margin_state(p_garage); end if;
    raise exception 'AH_MARGIN_CONFLICT';
  end if;
  if p_targets<>coalesce(oldrow.targets,'{}'::jsonb) then
    insert into ah_core.margin_targets(garage,revision,targets,actor)
      values(p_garage,p_revision+1,p_targets,p_actor)
    on conflict(garage) do update set revision=excluded.revision,targets=excluded.targets,
      actor=excluded.actor,changed=clock_timestamp();
  end if;
  return ah_core.margin_state(p_garage);
end $$;

create function public.ah_margin_targets(p_garage text,p_actor uuid,p_revision integer default null,p_targets jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
  select ah_core.ah_margin_targets(p_garage,p_actor,p_revision,p_targets)
$$;
revoke all on function ah_core.ah_margin_targets(text,uuid,integer,jsonb),
  public.ah_margin_targets(text,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function ah_core.ah_margin_targets(text,uuid,integer,jsonb),
  public.ah_margin_targets(text,uuid,integer,jsonb) to authenticated;

-- Der Dispatcher prüft die Betriebsart und die Inhaberschaft vor der Weiterleitung.
do $dispatcher$
declare def text:=pg_get_functiondef('public.ah_operation_rpc(text,uuid,text,jsonb)'::regprocedure);
  needle text:=$n$    when 'ah_supplier_returns' then$n$;
begin
  if strpos(def,needle)=0 then raise exception 'AH_MARGIN_DISPATCHER_REVIEW'; end if;
  execute replace(def,needle,$r$    when 'ah_margin_targets' then
      if p_args-array['p_garage','p_actor','p_revision','p_targets']<>'{}'::jsonb
         or not p_args ?& array['p_garage','p_actor']
         or (p_args->>'p_revision' is not null and (jsonb_typeof(p_args->'p_revision')<>'number'
             or p_args->>'p_revision' !~ '^(0|[1-9][0-9]{0,9})$'
             or (p_args->'p_revision')>'2147483647'::jsonb))
        then raise exception 'AH_OPERATION_ARGUMENTS'; end if;
      answer:=public.ah_margin_targets(p_args->>'p_garage',(p_args->>'p_actor')::uuid,
        (p_args->>'p_revision')::integer,nullif(p_args->'p_targets','null'::jsonb));
    when 'ah_supplier_returns' then$r$);
end $dispatcher$;

alter function ah_billing.archive() rename to archive_before_margin_targets;
revoke all on function ah_billing.archive_before_margin_targets() from public,anon,authenticated;
create function ah_billing.archive() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a jsonb:=ah_billing.archive_before_margin_targets();
begin
  if not exists(select from public.profile where id=auth.uid() and aktiv is true and rolle='admin')
    then return a; end if;
  return a||jsonb_build_object('marginTargets',ah_core.margin_state(a->>'garage'));
end $$;
revoke all on function ah_billing.archive() from public,anon,authenticated;
grant execute on function ah_billing.archive() to authenticated;
notify pgrst,'reload schema';
commit;
