begin;
-- Die Bankdatei bleibt auf dem Gerät. Gespeichert werden nur die bestätigten Treffer.
create table ah_billing.bank_matches(
 garage text not null, bill bigint not null, fingerprint text not null check(fingerprint ~ '^[a-f0-9]{64}$'),
 amount numeric(15,2) not null check(amount>0), booked date not null,
 actor uuid not null, recorded timestamptz not null default clock_timestamp(),
 primary key(garage,fingerprint),unique(garage,bill),foreign key(garage,bill) references ah_billing.bills(garage,id)
);
alter table ah_billing.bank_matches enable row level security;
revoke all on table ah_billing.bank_matches from public,anon,authenticated;
create function ah_billing.reconcile(p_entries jsonb,p_since bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c jsonb:=public._ah_context();g text:=c->>'garage';e jsonb;r ah_billing.bills;
  changes jsonb:='[]';d date; amt numeric;q text;
begin
 if (c->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
 if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) not between 1 and 250 then
    raise exception 'AH_BANK_INVALID';end if;
 perform pg_advisory_xact_lock(hashtextextended(g,0));
 for e in select value from jsonb_array_elements(p_entries) loop
   select * into r from ah_billing.bills b where b.garage=g and b.id=(e->>'id')::bigint;
   d:=(e->>'date')::date;amt:=(e->>'amount')::numeric;q:=e->>'qrr';
   if r.id is null or r.rev is distinct from (e->>'rev')::bigint or coalesce(r.body->>'status','') not in ('ausstehend','mahnung')
      or coalesce((r.body->>'bezahlt')::numeric,0)<>0 or (r.body->>'total')::numeric is distinct from amt
      or amt is null or amt<=0 or round(amt,2)<>amt or (e->>'currency') is distinct from 'CHF'
      or q is null or q!~'^[0-9]{27}$' or r.body->>'qrr' is distinct from q
      or d is null or nullif(r.body->>'datum','') is null or d<(r.body->>'datum')::date or d>(now() at time zone 'Europe/Zurich')::date
      or (select count(*) from ah_billing.bills b where b.garage=g and b.body->>'qrr'=q)<>1
      then raise exception 'AH_BANK_CONFLICT'; end if;
   insert into ah_billing.bank_matches(garage,bill,fingerprint,amount,booked,actor)
     values(g,r.id,e->>'key',amt,d,(c->>'actor')::uuid) on conflict do nothing;
   if not found then raise exception 'AH_BANK_DUPLICATE';end if;
   changes:=changes||jsonb_build_array(r.body||jsonb_build_object('_rev',r.rev,'status','bezahlt','bezahlt',amt,
     'bezahltAm',d,'zahlungsart','camt.053','updatedAt',clock_timestamp()));
 end loop;
 return ah_billing.write_book(gen_random_uuid(),jsonb_build_object('action','change','rows',changes,'since',p_since));
end $$;
create function public.ah_camt_reconcile(p_entries jsonb,p_since bigint default -1) returns jsonb
language sql security invoker set search_path='' as $$select ah_billing.reconcile(p_entries,p_since)$$;
revoke execute on function ah_billing.reconcile(jsonb,bigint),public.ah_camt_reconcile(jsonb,bigint) from public,anon,authenticated;
grant execute on function ah_billing.reconcile(jsonb,bigint),public.ah_camt_reconcile(jsonb,bigint) to authenticated;
alter function ah_billing.archive() rename to archive_with_callbacks;
revoke execute on function ah_billing.archive_with_callbacks() from public,anon,authenticated;
create function ah_billing.archive() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a jsonb:=ah_billing.archive_with_callbacks();
begin
 return a||jsonb_build_object('bankMatches',(select coalesce(jsonb_agg(to_jsonb(t) order by t.recorded),'[]')
   from ah_billing.bank_matches t where t.garage=a->>'garage'));
end $$;
revoke execute on function ah_billing.archive() from public,anon,authenticated;
grant execute on function ah_billing.archive() to authenticated;
create or replace function public.ah_garage_archive() returns jsonb language sql stable security invoker set search_path='' as $$select ah_billing.archive()$$;
commit;
