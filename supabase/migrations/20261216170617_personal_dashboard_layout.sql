begin;
-- Persönliche Kacheln separat vom gemeinsamen Werkstattbestand speichern.
create table ah_core.dashboard_layouts (
  garage text not null references public.ah_workshops(garage_id) on delete cascade,
  actor uuid not null references public.profile(id) on delete cascade,
  rev bigint not null check (rev > 0),
  layout jsonb not null check (jsonb_typeof(layout)='object' and octet_length(layout::text)<=4096),
  primary key(garage,actor)
);
create index dashboard_layout_actor_idx on ah_core.dashboard_layouts(actor);
alter table ah_core.dashboard_layouts enable row level security;
revoke all on ah_core.dashboard_layouts from public,anon,authenticated;

-- Die zwei erwarteten IDs schützen auch vor einem Kontowechsel im offenen Browser.
-- Ausschliesslich der aktive, vom Server bestimmte Benutzer darf auf seine Zeile zugreifen.
create function ah_core.dashboard_layout(p_garage text,p_actor uuid,p_rev bigint,p_layout jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  c jsonb:=public._ah_context();
  g text:=c->>'garage';
  u uuid:=auth.uid();
  allowed constant text[]:=array['orders','calls','work','week','waiting','cash','bday','list','approvals'];
  keys text[];
  disabled text[];
  result ah_core.dashboard_layouts%rowtype;
  stale boolean:=false;
begin
  if u is null or g is null or (c->>'admin')::boolean is not true
     or p_garage is distinct from g or p_actor is distinct from u then
    raise exception 'AH_LAYOUT_DENIED' using errcode='42501';
  end if;
  if p_layout is not null then
    if p_rev is null or p_rev<0 or jsonb_typeof(p_layout) is distinct from 'object'
       or octet_length(p_layout::text)>4096
       or jsonb_typeof(p_layout->'order') is distinct from 'array'
       or jsonb_typeof(p_layout->'off') is distinct from 'array'
       or jsonb_typeof(p_layout->'sizes') is distinct from 'object'
       or (p_layout - array['order','off','sizes']) <> '{}'::jsonb then
      raise exception 'AH_LAYOUT_INVALID' using errcode='22023';
    end if;
    keys:=array(select jsonb_array_elements_text(p_layout->'order'));
    disabled:=array(select jsonb_array_elements_text(p_layout->'off'));
    if not (keys @> allowed and keys <@ allowed and cardinality(keys)=cardinality(allowed))
       or not (disabled <@ allowed) or cardinality(disabled)<>(select count(distinct k) from unnest(disabled) as x(k))
       or not ((p_layout->'sizes') ?& allowed)
       or exists(select 1 from jsonb_each_text(p_layout->'sizes') as x(k,v)
                 where k<>all(allowed) or v is null or v not in ('small','medium','full')) then
      raise exception 'AH_LAYOUT_INVALID' using errcode='22023';
    end if;
    if p_rev=0 then
      insert into ah_core.dashboard_layouts(garage,actor,rev,layout)
        values(g,u,1,p_layout) on conflict(garage,actor) do nothing returning * into result;
    else
      update ah_core.dashboard_layouts as d set rev=d.rev+1,layout=p_layout
        where d.garage=g and d.actor=u and d.rev=p_rev returning * into result;
    end if;
    stale:=not found;
  end if;
  if p_layout is null or stale then
    select * into result from ah_core.dashboard_layouts d where d.garage=g and d.actor=u;
  end if;
  return jsonb_build_object('rev',coalesce(result.rev,0),'layout',result.layout,'conflict',stale);
end $$;

create function public.ah_dashboard_layout(p_garage text,p_actor uuid,p_rev bigint,p_layout jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select ah_core.dashboard_layout(p_garage,p_actor,p_rev,p_layout)
$$;
revoke all on function ah_core.dashboard_layout(text,uuid,bigint,jsonb) from public,anon,authenticated;
revoke all on function public.ah_dashboard_layout(text,uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function ah_core.dashboard_layout(text,uuid,bigint,jsonb) to authenticated;
grant execute on function public.ah_dashboard_layout(text,uuid,bigint,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
