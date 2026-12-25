-- Aktuell gültige Kundenlinks behalten ihre bestehende 14er-Planbasis.
begin;
create or replace function ah_approvals.allowed(a jsonb) returns boolean language sql immutable set search_path='' as $$
 select a is not null and a->>'kundeId' is not null and a->>'fahrzeugId' is not null and
 coalesce(a->>'auftragstyp','')<>'intern' and coalesce(a->>'typ','')<>'intern' and coalesce(a->>'geloescht','false')<>'true' and
 coalesce(a->>'status','') in ('offerte','offen','geplant','in_arbeit','fertig','freigegeben','erledigt')
$$;
create function ah_approvals.current_owner(g text,a jsonb) returns boolean language plpgsql stable security definer set search_path='' as $$
declare doc jsonb;f jsonb;k jsonb;h jsonb;n integer;
begin
 if not coalesce(ah_approvals.allowed(a),false) or a->>'schnellinfo' is not null then return false;end if;
 select document into doc from public.ah_workshops where garage_id=g;
 select count(*),jsonb_agg(x)->0 into n,k from jsonb_array_elements(doc->'kunden') x where x->>'id'=a->>'kundeId';
 if n<>1 or k->>'geloescht'='true' or k->>'status'='inaktiv' then return false;end if;
 select count(*),jsonb_agg(x)->0 into n,f from jsonb_array_elements(doc->'fahrzeuge') x where x->>'id'=a->>'fahrzeugId';
 if n<>1 or f->>'kundeId' is distinct from a->>'kundeId' or not ah_vehicles.identity_valid(g,(f->>'id')::bigint) then return false;end if;
 if jsonb_typeof(f->'besitzHistory')='array' and f->'besitzHistory'<>'[]'::jsonb then
  select x into h from jsonb_array_elements(f->'besitzHistory') x where nullif(x->>'bis','') is null;
  if h->>'von' is not null and (ah_contacts.date_value(h->>'von') is null or ah_contacts.date_value(h->>'von')>(clock_timestamp() at time zone 'Europe/Zurich')::date) then return false;end if;
 end if;return true;
exception when data_exception then return false;
end $$;
revoke all on function ah_approvals.allowed(jsonb),ah_approvals.current_owner(text,jsonb) from public,anon,authenticated;
do $guard$
declare def text;needle text;signature regprocedure;
begin
 foreach signature in array array['ah_approvals.manage(text,bigint,jsonb)'::regprocedure,'ah_approvals.customer(text,text)'::regprocedure,'ah_approvals.book_manage(text,bigint,jsonb)'::regprocedure] loop
  def:=pg_get_functiondef(signature);needle:='not ah_approvals.allowed(a)';
  if strpos(def,needle)=0 then raise exception 'AH_PUBLIC_OWNER_GUARD_REVIEW';end if;
  execute replace(def,needle,'not ah_approvals.allowed(a) or not ah_approvals.current_owner(g,a)');
 end loop;
 def:=pg_get_functiondef('ah_approvals.book_customer(text,text)'::regprocedure);
 needle:=$n$  if a is null or r.basis is distinct from ah_approvals.plan(a) then return null;end if;$n$;
 if strpos(def,needle)=0 then raise exception 'AH_PUBLIC_BOOK_GUARD_REVIEW';end if;
 execute replace(def,needle,$r$  if a is null or not ah_approvals.allowed(a) or not ah_approvals.current_owner(g,a) or r.basis is distinct from ah_approvals.plan(a) then return null;end if;$r$);
 def:=pg_get_functiondef('ah_approvals.book_manage(text,bigint,jsonb)'::regprocedure);
 needle:=$n$'valid',r.revoked is null and$n$;
 if strpos(def,needle)=0 then raise exception 'AH_PUBLIC_BOOK_READ_REVIEW';end if;
 execute replace(def,needle,$r$'valid',ah_approvals.allowed(a) and ah_approvals.current_owner(g,a) and r.revoked is null and$r$);
end $guard$;
create function ah_approvals.invalidate_public_links(g text) returns void language plpgsql security definer set search_path='' as $$
declare doc jsonb;r record;a jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended(g,0));select document into doc from public.ah_workshops where garage_id=g;
 for r in select id,job,created,'approval' as kind from ah_approvals.requests where garage=g and revoked is null and decision is null
  union all select id,job,created,'booking' from ah_approvals.bookings where garage=g and revoked is null and chosen is null loop
  select x into a from jsonb_array_elements(doc->'auftraege') x where x->>'id'=r.job::text;
  if not coalesce(ah_approvals.current_owner(g,a),false) or exists(select from ah_vehicles.events e where e.garage=g and e.vehicle::text=a->>'fahrzeugId' and e.action='owner_changed' and e.at>r.created) then
   if r.kind='approval' then update ah_approvals.requests set revoked=clock_timestamp() where id=r.id;
   else update ah_approvals.bookings set revoked=clock_timestamp() where id=r.id;end if;
  end if;
 end loop;
end $$;
create function ah_approvals.guard_public_links() returns trigger language plpgsql security definer set search_path='' as $$
begin perform ah_approvals.invalidate_public_links(new.garage_id);return new;end $$;
-- Nach dem bestehenden Halter-Revisionsprotokoll ausführen; A→B→A belebt keinen alten Link.
create trigger zz_ah_public_links_guard after insert or update of document on public.ah_workshops for each row execute function ah_approvals.guard_public_links();
revoke all on function ah_approvals.invalidate_public_links(text),ah_approvals.guard_public_links() from public,anon,authenticated;
do $existing$
declare g text;
begin for g in select garage_id from public.ah_workshops loop perform ah_approvals.invalidate_public_links(g);end loop;end $existing$;
notify pgrst,'reload schema';
commit;
