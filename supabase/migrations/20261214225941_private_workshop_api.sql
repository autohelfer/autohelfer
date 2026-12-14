begin;
-- Bestehende Funktionsobjekte bleiben für Tabellenrichtlinien erhalten.
-- Nur die schmalen Aufrufe mit den bisherigen Argumentnamen bleiben im API-Schema.
create schema ah_core;
revoke all on schema ah_core from public,anon,authenticated;
grant usage on schema ah_core to authenticated;
alter function public._ah_garage() set schema ah_core;
alter function public.ah_workshop_snapshot() set schema ah_core;
alter function public.ah_workshop_import(jsonb,uuid) set schema ah_core;
alter function public.ah_workshop_patch(jsonb,uuid) set schema ah_core;
alter function public.ah_workshop_command_status(uuid) set schema ah_core;
alter function public.ah_workshop_reserve_ids(uuid,integer) set schema ah_core;
alter function public.ah_workshop_time(text,bigint,uuid,text,text,integer,uuid) set schema ah_core;
alter function public.ah_sales_read(text) set schema ah_core;
alter function public.ah_sales_save(text,integer,jsonb) set schema ah_core;

create function public._ah_garage() returns text
  language sql stable security invoker set search_path='' as $$ select ah_core._ah_garage() $$;
create function public.ah_workshop_snapshot() returns jsonb
  language sql stable security invoker set search_path='' as $$ select ah_core.ah_workshop_snapshot() $$;
create function public.ah_workshop_import(p_data jsonb,p_request_id uuid) returns jsonb
  language sql security invoker set search_path='' as $$ select ah_core.ah_workshop_import(p_data,p_request_id) $$;
create function public.ah_workshop_patch(p_operations jsonb,p_request_id uuid) returns jsonb
  language sql security invoker set search_path='' as $$ select ah_core.ah_workshop_patch(p_operations,p_request_id) $$;
create function public.ah_workshop_command_status(p_request_id uuid) returns jsonb
  language sql security invoker set search_path='' as $$ select ah_core.ah_workshop_command_status(p_request_id) $$;
create function public.ah_workshop_reserve_ids(p_request_id uuid,p_size integer default 16) returns jsonb
  language sql security invoker set search_path='' as $$ select ah_core.ah_workshop_reserve_ids(p_request_id,p_size) $$;
create function public.ah_workshop_time(p_action text,p_order_id bigint,p_request_id uuid,p_mechanic_name text default null,
  p_reason text default null,p_minutes integer default null,p_session_id uuid default null) returns jsonb
  language sql security invoker set search_path='' as $$
    select ah_core.ah_workshop_time(p_action,p_order_id,p_request_id,p_mechanic_name,p_reason,p_minutes,p_session_id)
  $$;
create function public.ah_sales_read(p_key text default null) returns jsonb
  language sql stable security invoker set search_path='' as $$ select ah_core.ah_sales_read(p_key) $$;
create function public.ah_sales_save(p_key text,p_rev integer,p_data jsonb) returns jsonb
  language sql security invoker set search_path='' as $$ select ah_core.ah_sales_save(p_key,p_rev,p_data) $$;

-- Zwei alte Profilhilfen werden nur auf Installationen mit dem bekannten Bestand übernommen.
do $migration$
declare item record;
begin
  if exists (select 1 from pg_roles where rolname='service_role') then
    grant usage on schema ah_core to service_role;
  end if;
  for item in select * from (values ('meine_garage_id','garage_id','uuid'),('meine_rolle','rolle','text')) as v(fn,col,ret)
  loop
    if to_regprocedure('public.'||item.fn||'()') is null then continue;end if;
    if not exists(select 1 from pg_proc where oid=to_regprocedure('public.'||item.fn||'()')
        and regexp_replace(lower(prosrc),'[[:space:];]','','g')='select'||item.col||'fromprofilewhereid=auth.uid()'
        and pg_get_function_result(oid)=item.ret and prosecdef and provolatile='s')
      then raise exception 'Profilfunktion % vor der Umstellung prüfen',item.fn;end if;
    execute format('alter function public.%I() set schema ah_core',item.fn);
    execute format('create or replace function ah_core.%I() returns %s language sql stable security definer set search_path=%L as %L',
      item.fn,item.ret,'',format('select %I from public.profile where id=auth.uid()',item.col));
    execute format('create function public.%I() returns %s language sql stable security invoker set search_path=%L as %L',
      item.fn,item.ret,'',format('select ah_core.%I()',item.fn));
  end loop;
  for item in select proname,oid::regprocedure as signature,oidvectortypes(proargtypes) as types from pg_proc where pronamespace='ah_core'::regnamespace
  loop
    execute format('alter function %s set search_path=%L',item.signature,'');
    execute format('revoke execute on function public.%I(%s), %s from public,anon,authenticated',item.proname,item.types,item.signature);
    execute format('grant execute on function public.%I(%s), %s to authenticated',item.proname,item.types,item.signature);
  end loop;
end $migration$;
commit;
