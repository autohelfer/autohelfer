begin;
-- Nur die ursprüngliche Pilotgarage kann Einladungen freigeben. Weder E-Mail-Adresse noch Code im Klartext.
create table ah_billing.pilots (
 id uuid primary key default gen_random_uuid(), sponsor text not null references ah_billing.books(garage),
 issuer uuid not null, digest bytea unique not null, recipient bytea not null, proof bytea unique not null, label text not null check(length(label) between 2 and 100),
 created timestamptz not null default now(), expires timestamptz not null default now()+interval '7 days',
 cancelled timestamptz, used timestamptz, owner_id uuid unique, tenant uuid unique references public.garagen(id)
);
alter table ah_billing.pilots enable row level security;
revoke all on table ah_billing.pilots from public,anon,authenticated;

-- Für die Vorprüfung erhält der Browser nur Ja/Nein. Eine Freigabe benötigt
-- weiterhin die bestätigte Adresse und den Originalcode in pilot_accept.
create schema ah_registration;
revoke all on schema ah_registration from public,anon,authenticated;
grant usage on schema ah_registration to anon,authenticated;
create function ah_registration.check_invitation(p_proof text) returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
  if p_proof is null or p_proof!~'^[0-9a-f]{64}$' then return false;end if;
  return exists (select 1 from ah_billing.pilots p where p.proof=decode(p_proof,'hex')
    and p.used is null and p.cancelled is null and p.expires>statement_timestamp());
end $$;
create function public.ah_pilot_check(p_proof text) returns boolean
language sql stable security invoker set search_path='' as $$select ah_registration.check_invitation(p_proof)$$;
revoke execute on function ah_registration.check_invitation(text),public.ah_pilot_check(text) from public,anon,authenticated;
grant execute on function ah_registration.check_invitation(text),public.ah_pilot_check(text) to anon,authenticated;

create function ah_billing.pilot_manage(p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c jsonb:=public._ah_context();g text:=c->>'garage';code text;email text;items jsonb;
begin
 if (c->>'admin')::boolean is not true or not exists(select 1 from ah_billing.books where garage=g and legacy) then
    raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
 if p_action='invite' then
    email:=lower(trim(p_data->>'email'));
    if coalesce(length(email),0) not between 5 and 254 or email!~'^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
       or coalesce(length(trim(p_data->>'label')),0) not between 2 and 100 then raise exception 'AH_INVITE_INVALID'; end if;
    code:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    insert into ah_billing.pilots(sponsor,issuer,digest,recipient,proof,label)
      values(g,auth.uid(),sha256(convert_to(code,'UTF8')),sha256(convert_to(email,'UTF8')),
        sha256(convert_to(code||':'||email,'UTF8')),trim(p_data->>'label'));
 elsif p_action='revoke' then
    update ah_billing.pilots set cancelled=clock_timestamp()
      where id=(p_data->>'id')::uuid and sponsor=g and used is null and cancelled is null;
    if not found then raise exception 'AH_INVITE_CLOSED';end if;
 elsif p_action is distinct from 'list' then raise exception 'AH_INVITE_INVALID';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'label',label,'expires',expires,
   'state',case when used is not null then 'active' when cancelled is not null then 'cancelled'
          when expires<=now() then 'expired' else 'pending' end) order by created desc),'[]') into items
   from ah_billing.pilots where sponsor=g;
 return jsonb_build_object('items',items,'code',code);
end $$;

-- Die bestehende Profilsperre bleibt bestehen. Genau der einmalige Übergang eines
-- leeren, bestätigten Kontos zu seiner eben neu angelegten Garage ist erlaubt.
create or replace function public._ah_protect_profile() returns trigger language plpgsql
security definer set search_path='' as $$
begin
 if current_setting('role',true) in ('authenticated','anon') then
    if old.garage_id is null and new.garage_id is not null and new.id=old.id and new.id=auth.uid()
       and old.aktiv is true and new.aktiv is true and old.rolle='admin' and new.rolle='admin'
       and exists(select 1 from ah_billing.pilots p where p.owner_id=new.id and p.tenant=new.garage_id
         and p.used is not null and p.cancelled is null and p.used>=transaction_timestamp()) then return new;end if;
    if new.id is distinct from old.id or new.garage_id is distinct from old.garage_id
      or new.rolle is distinct from old.rolle or new.aktiv is distinct from old.aktiv
      or old.rolle='mechaniker' and (new.vorname is distinct from old.vorname or new.nachname is distinct from old.nachname)
      then raise exception 'AH_PROFILE_ADMIN_REQUIRED' using errcode='42501';end if;
 end if;
 return new;
end $$;
revoke execute on function public._ah_protect_profile() from public,anon,authenticated;

create function ah_billing.pilot_accept(p_code text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();email text;g uuid;invite ah_billing.pilots;
 name text:=trim(p_data->>'name');first_name text:=trim(p_data->>'first');last_name text:=trim(p_data->>'last');
begin
 if u is null or p_code is null or p_code!~'^[0-9a-f]{64}$' then raise exception 'AH_INVITE_INVALID';end if;
 if coalesce(length(name),0) not between 2 and 100 or coalesce(length(first_name),0) not between 1 and 80
   or coalesce(length(last_name),0) not between 1 and 80 then raise exception 'AH_INVITE_FIELDS';end if;
 select lower(trim(a.email)) into email from auth.users a where a.id=u and a.email_confirmed_at is not null;
 if email is null then raise exception 'AH_INVITE_INVALID';end if;
 perform 1 from public.profile where id=u and garage_id is null and aktiv is true and rolle='admin' for update;
 if not found then raise exception 'AH_INVITE_INVALID';end if;
 select * into invite from ah_billing.pilots p where p.digest=sha256(convert_to(p_code,'UTF8'))
   and p.recipient=sha256(convert_to(email,'UTF8')) and p.used is null and p.cancelled is null
   and p.expires>clock_timestamp() for update;
 if not found then raise exception 'AH_INVITE_INVALID';end if;
 insert into public.garagen(name,email) values(name,email) returning id into g;
 update ah_billing.pilots set used=clock_timestamp(),owner_id=u,tenant=g where id=invite.id;
 update public.profile set garage_id=g,vorname=first_name,nachname=last_name where id=u;
 perform public.ah_workshop_import('{"kunden":[],"fahrzeuge":[],"auftraege":[],"mitarbeiter":[]}'::jsonb,gen_random_uuid());
 insert into ah_billing.books(garage,legacy) values(g::text,false);
 return jsonb_build_object('garage',g);
end $$;
create function public.ah_pilot_manage(p_action text default 'list',p_data jsonb default null) returns jsonb
language sql security invoker set search_path='' as $$select ah_billing.pilot_manage(p_action,p_data)$$;
create function public.ah_pilot_accept(p_code text,p_data jsonb) returns jsonb
language sql security invoker set search_path='' as $$select ah_billing.pilot_accept(p_code,p_data)$$;
revoke execute on function ah_billing.pilot_manage(text,jsonb),ah_billing.pilot_accept(text,jsonb),
 public.ah_pilot_manage(text,jsonb),public.ah_pilot_accept(text,jsonb) from public,anon,authenticated;
grant execute on function ah_billing.pilot_manage(text,jsonb),ah_billing.pilot_accept(text,jsonb),
 public.ah_pilot_manage(text,jsonb),public.ah_pilot_accept(text,jsonb) to authenticated;
commit;
