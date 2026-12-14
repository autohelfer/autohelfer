begin;
-- Verwaltung je Pilotgarage. Kein Versand, keine Zahlungsanweisung und keine Sperre des CRM.
create table ah_billing.subscription_terms (
  pilot uuid not null references ah_billing.pilots(id), effective date not null check(extract(day from effective)=1),
  state text not null check(state in ('active','paused','ended')),
  cents integer not null check(cents between 0 and 99999999),
  check((state='active')=(cents>0)),primary key(pilot,effective)
);
create table ah_billing.subscription_months (
  pilot uuid not null references ah_billing.pilots(id), period date not null check(extract(day from period)=1),
  cents integer not null check(cents>0), ref text not null unique check(length(ref) between 1 and 60),
  issued date not null, paid date check(paid>=issued), primary key(pilot,period)
);
create table ah_billing.subscription_log (
  pilot uuid not null references ah_billing.pilots(id),rev integer not null,actor uuid not null,at_time timestamptz not null default clock_timestamp(),
  action text not null,period date not null,previous jsonb,details jsonb not null,primary key(pilot,rev)
);
alter table ah_billing.subscription_terms enable row level security;
alter table ah_billing.subscription_months enable row level security;
alter table ah_billing.subscription_log enable row level security;
revoke all on table ah_billing.subscription_terms,ah_billing.subscription_months,ah_billing.subscription_log from public,anon,authenticated;

create function ah_billing.subscriptions(p_action text,p_id uuid,p_rev int,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare ctx jsonb:=public._ah_context();g text:=ctx->>'garage';op boolean;pilot ah_billing.pilots;
  today date:=(now() at time zone 'Europe/Zurich')::date;mo date:=date_trunc('month',today)::date;d date;
  start_m date;term ah_billing.subscription_terms;b ah_billing.subscription_months;
  refno text;v int;c int;prev jsonb;details jsonb;items jsonb;dt date;
begin
 if (ctx->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
 select exists(select 1 from ah_billing.books where garage=g and legacy) into op;
 if p_action is distinct from 'list' then
   if not op then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
   select * into pilot from ah_billing.pilots p where p.sponsor=g and p.id=p_id and p.used is not null and p.cancelled is null and p.tenant is not null for update;
   if not found then raise exception 'AH_SUB_INVALID';end if;
   select coalesce(max(l.rev),0) into v from ah_billing.subscription_log l where l.pilot=p_id;
   if v is distinct from p_rev then raise exception 'AH_SUB_CHANGED';end if;
   if coalesce(p_data->>'period','')!~'^[0-9]{4}-(0[1-9]|1[012])$' then raise exception 'AH_SUB_INVALID';end if;
   d:=((p_data->>'period')||'-01')::date;
   start_m:=date_trunc('month',pilot.used at time zone 'Europe/Zurich')::date;
   if d<start_m or d>mo+interval '12 months' then raise exception 'AH_SUB_INVALID';end if;
   select * into term from ah_billing.subscription_terms t where t.pilot=p_id and t.effective<=d order by t.effective desc limit 1;
   select * into b from ah_billing.subscription_months m where m.pilot=p_id and m.period=d;
   if p_action='terms' then
     if d<mo or b.pilot is not null or exists(select 1 from ah_billing.subscription_terms s where s.pilot=p_id and s.effective>d)
       then raise exception 'AH_SUB_LOCKED';end if;
     if coalesce(p_data->>'state','') not in ('active','paused','ended')
       or coalesce(p_data->>'cents','')!~'^[0-9]{1,8}$'
       or (term.state is null and p_data->>'state'<>'active')
       or (term.state='ended' and d>term.effective)
       then raise exception 'AH_SUB_INVALID';end if;
     c:=(p_data->>'cents')::int;
     if (p_data->>'state'='active')<>(c>0) then raise exception 'AH_SUB_INVALID';end if;
     prev:=to_jsonb(term);
     insert into ah_billing.subscription_terms as z(pilot,effective,state,cents) values(p_id,d,p_data->>'state',c)
       on conflict on constraint subscription_terms_pkey do update set state=excluded.state,cents=excluded.cents returning to_jsonb(z) into details;
   elsif p_action='record' then
     refno:=upper(trim(p_data->>'ref'));dt:=(p_data->>'date')::date;
     if d>mo or term.state is distinct from 'active' or b.pilot is not null or dt is null or dt>today or dt<d or
       coalesce(refno,'')!~'^[A-Z0-9][A-Z0-9./_-]{0,59}$' or term.cents is distinct from (p_data->>'cents')::int
       then raise exception 'AH_SUB_INVALID';end if;
     insert into ah_billing.subscription_months as z(pilot,period,cents,ref,issued) values(p_id,d,term.cents,refno,dt)
       returning to_jsonb(z) into details;
   elsif p_action in ('paid','reopen','unassign') then
     if b.pilot is null or b.ref is distinct from (p_data->>'ref') then raise exception 'AH_SUB_INVALID';end if;
     prev:=to_jsonb(b);
     if p_action='unassign' and b.paid is null then
       delete from ah_billing.subscription_months m where m.pilot=p_id and m.period=d;
       details:='{}';
     else
       dt:=(p_data->>'date')::date;
       if (p_action='paid' and b.paid is null and dt is not null and dt between b.issued and today and b.cents=(p_data->>'cents')::int)
         or (p_action='reopen' and b.paid is not null and dt is null) then
         update ah_billing.subscription_months m set paid=dt where m.pilot=p_id and m.period=d returning to_jsonb(m) into details;
       else raise exception 'AH_SUB_INVALID';end if;
     end if;
   else raise exception 'AH_SUB_INVALID';end if;
   insert into ah_billing.subscription_log values(p_id,v+1,auth.uid(),clock_timestamp(),p_action,d,prev,details);
 end if;
 with scope as (
   select p.id,p.label,p.tenant from ah_billing.pilots p where p.used is not null and p.cancelled is null
     and ((op and p.sponsor=g) or (not op and p.tenant::text=g))
 ), plans as (
   select t.*,lead(t.effective) over(partition by t.pilot order by t.effective) as until_m
     from ah_billing.subscription_terms t join scope s on s.id=t.pilot
 ), months as (
   select t.pilot,step.period::date as date_m, t.cents, m.ref,m.issued,m.paid
   from plans t cross join lateral generate_series(t.effective::timestamp,least(t.until_m-1,mo)::timestamp,interval '1 month') step(period)
     left join ah_billing.subscription_months m on m.pilot=t.pilot and m.period=step.period::date
   where t.state='active'
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',case when op then s.label else a.name end,
   'rev',(select coalesce(max(l.rev),0) from ah_billing.subscription_log l where l.pilot=s.id),
   'terms',coalesce((select jsonb_agg(jsonb_build_object('period',to_char(t.effective,'YYYY-MM'),'state',t.state,'cents',t.cents) order by t.effective desc)
     from plans t where t.pilot=s.id),'[]'),
   'months',coalesce((select jsonb_agg(jsonb_build_object('period',to_char(m.date_m,'YYYY-MM'),'cents',m.cents,
     'ref',m.ref,'issued',m.issued,'paid',m.paid) order by m.date_m desc) from months m where m.pilot=s.id and (op or m.ref is not null)),'[]')
 ) order by s.label,s.id),'[]') into items from scope s join public.garagen a on a.id=s.tenant;
 return jsonb_build_object('operator',op,'today',today,'items',items);
end $$;
create function public.ah_subscriptions(p_action text default 'list',p_id uuid default null,p_rev int default null,p_data jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$select ah_billing.subscriptions(p_action,p_id,p_rev,p_data)$$;
revoke execute on function public.ah_subscriptions(text,uuid,int,jsonb),ah_billing.subscriptions(text,uuid,int,jsonb) from public,anon,authenticated;
grant execute on function public.ah_subscriptions(text,uuid,int,jsonb),ah_billing.subscriptions(text,uuid,int,jsonb) to authenticated;
alter function ah_billing.archive() rename to archive_with_bank;
revoke execute on function ah_billing.archive_with_bank() from public,anon,authenticated;
create function ah_billing.archive() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a jsonb:=ah_billing.archive_with_bank();subs jsonb:=ah_billing.subscriptions('list',null,null,null);
begin
 return a||jsonb_build_object('subscriptions',subs,'subscriptionLog',
   case when (subs->>'operator')::boolean then
     (select coalesce(jsonb_agg(to_jsonb(l) order by l.at_time,l.rev),'[]') from ah_billing.subscription_log l
       join ah_billing.pilots p on p.id=l.pilot where p.sponsor=a->>'garage')
     else '[]'::jsonb end);
end $$;
revoke execute on function ah_billing.archive() from public,anon,authenticated;
grant execute on function ah_billing.archive() to authenticated;
create or replace function public.ah_garage_archive() returns jsonb language sql stable security invoker set search_path='' as $$select ah_billing.archive()$$;
commit;
