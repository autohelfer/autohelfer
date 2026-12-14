-- Ein gemeinsamer Lesestand für den Export. Keine Zugangsdaten oder Link-Token.
begin;
create function ah_billing.archive() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c jsonb:=public._ah_context();g text:=c->>'garage';
begin
 if (c->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
 return jsonb_build_object(
   'version',1,'garage',g,'timestamp',statement_timestamp(),
   'workshop',public._ah_snapshot(g),
   'sessions',coalesce((select jsonb_agg(to_jsonb(s) order by s.started_at,s.id)
     from public.ah_workshop_sessions s where s.garage_id=g),'[]'),
   'billing',ah_billing.read_book(-1),
   'costs',coalesce((select jsonb_agg(to_jsonb(t) order by t.job)
     from ah_billing.costs t where t.garage=g),'[]'),
   'approvals',coalesce((select jsonb_agg(to_jsonb(q)-'digest' order by q.created,q.id)
     from ah_approvals.requests q where q.garage=g),'[]'),
   'sales',public.ah_sales_read(null),
   'team',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'rolle',p.rolle,'vorname',p.vorname,'nachname',p.nachname,'aktiv',to_jsonb(p)->'aktiv')
       order by p.id) from public.profile p where p.garage_id::text=g),'[]')
 );
end $$;
create function public.ah_garage_archive() returns jsonb
language sql stable security invoker set search_path='' as $$select ah_billing.archive()$$;
revoke execute on function ah_billing.archive(),public.ah_garage_archive() from public,anon,authenticated;
grant execute on function ah_billing.archive(),public.ah_garage_archive() to authenticated;
commit;
