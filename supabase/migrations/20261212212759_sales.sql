-- Verkaufsprofile bleiben getrennt vom gemeinsamen Werkstattbestand.
begin;
create table public.ah_sales (
  garage_id text not null references public.ah_workshops(garage_id) on delete cascade,
  key text not null check (key = 'filaks' or key ~ '^(a|f):[A-Za-z0-9._-]{1,64}$'),
  rev integer not null default 1,
  data jsonb not null check (jsonb_typeof(data)='object'),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (garage_id,key)
);
alter table public.ah_sales enable row level security;
revoke all on public.ah_sales from public,anon,authenticated;

create function public.ah_sales_read(p_key text default null) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare c jsonb := public._ah_context();
begin
  if not (c->>'admin')::boolean then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501'; end if;
  return (select coalesce(jsonb_object_agg(key,jsonb_build_object('rev',rev,'data',data)),'{}'::jsonb)
    from public.ah_sales where garage_id=c->>'garage' and (p_key is null or key=p_key));
end $$;

-- Keine blinden Überschreibungen, z.B. bei zwischenzeitlichem Widerruf auf einem anderen Gerät.
create function public.ah_sales_save(p_key text,p_rev integer,p_data jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare c jsonb := public._ah_context(); result integer;
begin
  if not (c->>'admin')::boolean then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501'; end if;
  if p_data is null or jsonb_typeof(p_data)<>'object' or
    octet_length(p_data::text)>(case when p_key='filaks' then 8000000 else 80000 end) or
    (p_key='filaks' and jsonb_typeof(p_data->'rows') is distinct from 'array')
  then raise exception 'AH_INVALID_SALES_DATA'; end if;
  if p_rev=0 then
    insert into public.ah_sales(garage_id,key,data,updated_by) values(c->>'garage',p_key,p_data,auth.uid())
      on conflict do nothing returning rev into result;
  else
    update public.ah_sales set data=p_data,rev=rev+1,updated_by=auth.uid(),updated_at=clock_timestamp()
      where garage_id=c->>'garage' and key=p_key and rev=p_rev returning rev into result;
  end if;
  if result is null then raise exception 'AH_SALES_CONFLICT'; end if;
  return jsonb_build_object('rev',result,'data',p_data);
end $$;
revoke execute on function public.ah_sales_read(text),public.ah_sales_save(text,integer,jsonb) from public,anon;
grant execute on function public.ah_sales_read(text),public.ah_sales_save(text,integer,jsonb) to authenticated;
commit;
