begin;
-- Rückrufaufträge enthalten nur geprüfte Notizen. Kein Audio, keine Gesprächsmitschnitte.
create table ah_billing.callbacks (
  garage text not null references public.ah_workshops(garage_id), id uuid not null,
  phone text not null check(phone ~ '^\+[1-9][0-9]{6,14}$'),
  caller text not null check(length(caller)<=100),
  topic text not null check(topic in ('Termin','Offerte','Auftrag','Rechnung','Panne','Rückruf')),
  note text not null check(length(btrim(note)) between 1 and 700),
  created timestamptz not null default clock_timestamp(), actor uuid not null,
  completed timestamptz, handled_by uuid, revision integer not null default 1,
  primary key(garage,id)
);
alter table ah_billing.callbacks enable row level security;
revoke all on table ah_billing.callbacks from public,anon,authenticated;
create index callbacks_active on ah_billing.callbacks(garage,completed,created);
create function ah_billing.callbacks_manage(p_action text,p_id uuid,p_rev integer,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c jsonb:=public._ah_context();g text:=c->>'garage';u uuid:=(c->>'actor')::uuid;
begin
  if (c->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501'; end if;
  if p_action='create' then
    if p_id is null or jsonb_typeof(p_data) is distinct from 'object' then raise exception 'AH_CALL_INVALID';end if;
    insert into ah_billing.callbacks(garage,id,phone,caller,topic,note,actor)
      values(g,p_id,p_data->>'phone',trim(coalesce(p_data->>'caller','')),p_data->>'topic',trim(p_data->>'note'),u)
      on conflict(garage,id) do nothing;
    if not found and not exists(select 1 from ah_billing.callbacks t where t.garage=g and t.id=p_id
        and t.phone=p_data->>'phone' and t.caller=trim(coalesce(p_data->>'caller','')) and t.note=trim(p_data->>'note')
        and t.topic=p_data->>'topic' and t.actor=u) then raise exception 'AH_CALL_CONFLICT'; end if;
  elsif p_action in ('done','reopen') then
    update ah_billing.callbacks t set completed=case when p_action='done' then clock_timestamp() end,
      handled_by=case when p_action='done' then u end, revision=t.revision+1
      where t.garage=g and t.id=p_id and t.revision=p_rev and (t.completed is null)=(p_action='done');
    if not found then raise exception 'AH_CALL_CONFLICT'; end if;
  elsif p_action is distinct from 'list' then raise exception 'AH_CALL_INVALID'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(t)-'garage'-'actor'-'handled_by' order by t.completed desc nulls first,t.created),'[]')
    from ah_billing.callbacks t where t.garage=g and (t.completed is null or t.completed>=now()-interval '7 days'));
end $$;
create function public.ah_callbacks(p_action text default 'list',p_id uuid default null,p_rev integer default 0,p_data jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$select ah_billing.callbacks_manage(p_action,p_id,p_rev,p_data)$$;
revoke execute on function ah_billing.callbacks_manage(text,uuid,integer,jsonb), public.ah_callbacks(text,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function ah_billing.callbacks_manage(text,uuid,integer,jsonb), public.ah_callbacks(text,uuid,integer,jsonb) to authenticated;

alter function ah_billing.archive() rename to archive_with_bookings;
revoke execute on function ah_billing.archive_with_bookings() from public,anon,authenticated;
create function ah_billing.archive() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a jsonb:=ah_billing.archive_with_bookings();
begin
  return a||jsonb_build_object('callbacks',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created),'[]')
     from ah_billing.callbacks t where t.garage=a->>'garage'));
end $$;
revoke execute on function ah_billing.archive() from public,anon,authenticated;
grant execute on function ah_billing.archive() to authenticated;
create or replace function public.ah_garage_archive() returns jsonb language sql stable security invoker set search_path='' as $$select ah_billing.archive()$$;
commit;
