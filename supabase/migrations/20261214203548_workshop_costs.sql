begin;
-- Interne Ansätze und Einkaufskosten sind nicht Teil des Werkstattdokuments.
create table ah_billing.costs (
  garage text not null references public.ah_workshops(garage_id),
  job bigint not null, revision int not null default 1,
  rate numeric(12,2) not null check(rate>0 and rate<=100000),
  hours numeric(9,2) check(hours>=0 and hours<=10000),
  material numeric(12,2) not null check(material>=0 and material<=10000000),
  external_cost numeric(12,2) not null check(external_cost>=0 and external_cost<=10000000),
  changed timestamptz not null default clock_timestamp(), actor uuid not null,
  primary key(garage,job)
);
alter table ah_billing.costs enable row level security;
revoke all on table ah_billing.costs from public,anon,authenticated;
create function ah_billing.cost_sheet(p_job bigint,p_revision int,p_values jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c jsonb:=public._ah_context();g text:=c->>'garage';r ah_billing.costs;
begin
 if (c->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
 if p_values is not null then
   perform pg_advisory_xact_lock(hashtextextended(g,0));
   if not exists(select 1 from public.ah_workshops w cross join lateral jsonb_array_elements(w.document->'auftraege') a
     where w.garage_id=g and a->>'id'=p_job::text and coalesce(a->>'geloescht','false')<>'true') then
     raise exception 'AH_COST_JOB';end if;
   if jsonb_typeof(p_values->'rate') is distinct from 'number' or jsonb_typeof(p_values->'material') is distinct from 'number'
     or jsonb_typeof(p_values->'external') is distinct from 'number' or coalesce(jsonb_typeof(p_values->'hours'),'null') not in ('number','null')
     then raise exception 'AH_COST_INVALID';end if;
   select * into r from ah_billing.costs where garage=g and job=p_job;
   if coalesce(r.revision,0) is distinct from p_revision then raise exception 'AH_COST_CONFLICT';end if;
   insert into ah_billing.costs(garage,job,revision,rate,hours,material,external_cost,actor)
     values(g,p_job,p_revision+1,(p_values->>'rate')::numeric,(p_values->>'hours')::numeric,(p_values->>'material')::numeric,
      (p_values->>'external')::numeric,(c->>'actor')::uuid)
     on conflict(garage,job) do update set revision=excluded.revision,rate=excluded.rate,hours=excluded.hours,material=excluded.material,
       external_cost=excluded.external_cost,actor=excluded.actor,changed=clock_timestamp();
 end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('job',q.job,'revision',q.revision,'rate',q.rate,'hours',q.hours,
   'material',q.material,'external',q.external_cost,'changed',q.changed) order by q.job),'[]')
   from ah_billing.costs q where q.garage=g and (p_job is null or q.job=p_job));
end $$;
create function public.ah_cost_sheet(p_job bigint default null,p_revision int default 0,p_values jsonb default null)
 returns jsonb language sql security invoker set search_path='' as $$select ah_billing.cost_sheet(p_job,p_revision,p_values)$$;
revoke execute on function ah_billing.cost_sheet(bigint,int,jsonb),public.ah_cost_sheet(bigint,int,jsonb) from public,anon,authenticated;
grant execute on function ah_billing.cost_sheet(bigint,int,jsonb),public.ah_cost_sheet(bigint,int,jsonb) to authenticated;
commit;
