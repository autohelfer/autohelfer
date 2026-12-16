begin;
-- Bestehende Notizen behalten Inhalt und Revision. Ältere Clients nutzen weiterhin ah_callbacks.
alter table ah_billing.callbacks
  add column paper text not null default 'yellow' check (paper in ('yellow','blue','mint','pink')),
  add column urgent boolean not null default false;

create function ah_billing.callbacks_manage_v2(p_action text,p_id uuid,p_rev integer,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  c jsonb:=public._ah_context();
  g text:=c->>'garage';
  u uuid:=(c->>'actor')::uuid;
  v_phone text;
  v_caller text;
  v_topic text;
  v_note text;
  v_paper text;
  v_urgent boolean;
begin
  if (c->>'admin')::boolean is not true then
    raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';
  end if;

  if p_action in ('create','update') then
    if p_id is null or jsonb_typeof(p_data) is distinct from 'object'
       or jsonb_typeof(p_data->'phone') is distinct from 'string'
       or jsonb_typeof(p_data->'note') is distinct from 'string'
       or jsonb_typeof(p_data->'topic') is distinct from 'string'
       or (p_data ? 'caller' and jsonb_typeof(p_data->'caller')<>'string')
       or (p_data ? 'paper' and jsonb_typeof(p_data->'paper')<>'string')
       or (p_data ? 'urgent' and jsonb_typeof(p_data->'urgent')<>'boolean')
       or (p_action='update' and not (p_data ? 'paper' and p_data ? 'urgent')) then
      raise exception 'AH_CALL_INVALID';
    end if;
    v_phone:=p_data->>'phone';
    v_caller:=btrim(coalesce(p_data->>'caller',''));
    v_topic:=p_data->>'topic';
    v_note:=btrim(p_data->>'note');
    v_paper:=coalesce(p_data->>'paper','yellow');
    v_urgent:=coalesce((p_data->>'urgent')::boolean,false);
    if v_paper not in ('yellow','blue','mint','pink') or v_note !~ '[^[:space:]]' then
      raise exception 'AH_CALL_INVALID';
    end if;

    if p_action='create' then
      insert into ah_billing.callbacks(garage,id,phone,caller,topic,note,paper,urgent,actor)
        values(g,p_id,v_phone,v_caller,v_topic,v_note,v_paper,v_urgent,u)
        on conflict(garage,id) do nothing;
      if not found and not exists(
        select 1 from ah_billing.callbacks t
        where t.garage=g and t.id=p_id and t.actor=u and t.phone=v_phone and t.caller=v_caller
          and t.topic=v_topic and t.note=v_note and t.paper=v_paper and t.urgent=v_urgent
      ) then raise exception 'AH_CALL_CONFLICT'; end if;
    else
      update ah_billing.callbacks t
        set phone=v_phone, caller=v_caller, topic=v_topic, note=v_note,
            paper=v_paper, urgent=v_urgent, revision=t.revision+1
        where t.garage=g and t.id=p_id and t.revision=p_rev and t.completed is null;
      if not found then raise exception 'AH_CALL_CONFLICT'; end if;
    end if;
  elsif p_action in ('done','reopen') then
    update ah_billing.callbacks t
      set completed=case when p_action='done' then clock_timestamp() end,
          handled_by=case when p_action='done' then u end, revision=t.revision+1
      where t.garage=g and t.id=p_id and t.revision=p_rev and (t.completed is null)=(p_action='done');
    if not found then raise exception 'AH_CALL_CONFLICT'; end if;
  elsif p_action is distinct from 'list' then
    raise exception 'AH_CALL_INVALID';
  end if;

  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id',t.id,'phone',t.phone,'caller',t.caller,'topic',t.topic,'note',t.note,
      'created',t.created,'completed',t.completed,'revision',t.revision,'paper',t.paper,'urgent',t.urgent
    ) order by t.completed desc nulls first,t.urgent desc,t.created,t.id),'[]'::jsonb)
    from ah_billing.callbacks t
    where t.garage=g and (t.completed is null or t.completed>=now()-interval '7 days'));
end $$;

create function public.ah_callbacks_v2(p_action text default 'list',p_id uuid default null,
                                        p_rev integer default 0,p_data jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
  select ah_billing.callbacks_manage_v2(p_action,p_id,p_rev,p_data)
$$;
revoke execute on function ah_billing.callbacks_manage_v2(text,uuid,integer,jsonb),
  public.ah_callbacks_v2(text,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function ah_billing.callbacks_manage_v2(text,uuid,integer,jsonb),
  public.ah_callbacks_v2(text,uuid,integer,jsonb) to authenticated;
commit;
