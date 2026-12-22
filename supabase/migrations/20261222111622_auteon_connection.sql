begin;
-- Nur der serverseitige Connector ruft diese Funktionen mit dem zuvor über
-- Supabase Auth bestätigten Benutzer auf. Keine Verbindung im Garagendokument.
create table ah_core.auteon_connections (
  garage text primary key references public.ah_workshops(garage_id),
  base text not null references ah_core.operation_pairs(base),
  mode text not null check(mode in ('test','live')),
  owner_id uuid not null,
  vault_id uuid not null unique,
  client_fingerprint bytea not null unique,
  enabled boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  unique(base,mode),
  check ((mode='test' and garage=base) or (mode='live' and garage like 'live-%' and garage<>base))
);
alter table ah_core.auteon_connections enable row level security;
create policy auteon_connections_private on ah_core.auteon_connections as restrictive
  for all to anon,authenticated using(false) with check(false);
revoke all on ah_core.auteon_connections from public,anon,authenticated;

-- Eng begrenzter Zugriff auf das Betriebspaar und genau dessen Vault-Eintrag.
-- Die Edge Function bekommt keine zusätzlichen Tabellen- oder Vault-Rechte.
create function ah_core.auteon_connection(p_actor uuid,p_garage text,p_mode text,p_action text,
  p_client_id text,p_client_secret text)
returns jsonb language plpgsql volatile security definer set search_path='' as $connection$
declare
  pair ah_core.operation_pairs;
  entry ah_core.auteon_connections;
  target text; state jsonb; credentials jsonb; ref uuid; fingerprint bytea;
begin
  if coalesce(p_mode,'') not in ('test','live') or coalesce(p_action,'') not in ('status','save','state','read')
    or (p_action<>'save' and (p_client_id is not null or p_client_secret is not null)) then
    raise exception 'AH_AUTEON_INPUT' using errcode='22023';
  end if;
  select o.* into pair from public.profile p
    join ah_core.operation_pairs o on o.base=p.garage_id::text
    where p.id=p_actor and p.aktiv is true and p.rolle='admin'
      and (o.base=p_garage or (p_mode='live' and o.live=p_garage and o.configured_at is not null))
      and (p_actor=o.owner_id or (p_action in ('state','read') and p_mode='test'))
    for share of p,o;
  if not found then raise exception 'AH_AUTEON_DENIED' using errcode='42501';end if;
  target:=case when p_mode='live' then pair.live else pair.base end;
  -- Vor dem Wechsel darf der Inhaber die Live-Verbindung nur vorbereiten.
  if p_action in ('state','read') and target is distinct from p_garage then
    raise exception 'AH_AUTEON_DENIED' using errcode='42501';
  end if;

  select * into entry from ah_core.auteon_connections where garage=target for share;
  if found and (entry.owner_id<>pair.owner_id or entry.base<>pair.base or entry.mode<>p_mode) then
    raise exception 'AH_AUTEON_DENIED' using errcode='42501';
  end if;
  if p_action='save' then
    if coalesce(octet_length(p_client_id),0) not between 1 and 512
       or coalesce(octet_length(p_client_secret),0) not between 1 and 2048
       or p_client_id ~ '[[:space:][:cntrl:]]' or p_client_secret ~ '[[:space:][:cntrl:]]' then
      raise exception 'AH_AUTEON_INPUT' using errcode='22023';
    end if;
    fingerprint:=sha256(convert_to(p_client_id,'UTF8'));
    if entry.vault_id is not null or exists(
        select from ah_core.auteon_connections where client_fingerprint=fingerprint) then
      raise exception 'AH_AUTEON_CONFIGURED' using errcode='23505';
    end if;
    begin
      ref:=vault.create_secret(jsonb_build_object('garage',target,'mode',p_mode,
        'client_id',p_client_id,'client_secret',p_client_secret)::text,'autohelfer.auteon.'||target);
      -- Echtzugang erst nach expliziter Freigabe durch die Datenbankverwaltung.
      insert into ah_core.auteon_connections(garage,base,mode,owner_id,vault_id,client_fingerprint,enabled)
        values(target,pair.base,p_mode,p_actor,ref,fingerprint,p_mode='test') returning * into entry;
    exception
      when unique_violation then raise exception 'AH_AUTEON_CONFIGURED' using errcode='23505';
      when others then raise exception 'AH_AUTEON_VAULT';
    end;
  end if;
  state:=jsonb_build_object('garage',target,'mode',p_mode,'configured',entry.vault_id is not null,
    'enabled',entry.enabled is true);
  if p_action='read' and entry.enabled is true then
    begin
      select decrypted_secret::jsonb into strict credentials from vault.decrypted_secrets
        where id=entry.vault_id and name='autohelfer.auteon.'||target;
      if credentials->>'garage' is distinct from target or credentials->>'mode' is distinct from p_mode
        or jsonb_typeof(credentials->'client_id') is distinct from 'string'
        or jsonb_typeof(credentials->'client_secret') is distinct from 'string'
        or sha256(convert_to(credentials->>'client_id','UTF8')) is distinct from entry.client_fingerprint
        or credentials->>'client_secret'='' then
        raise exception 'AH_AUTEON_VAULT';
      end if;
    exception when others then raise exception 'AH_AUTEON_VAULT';end;
    state:=state||jsonb_build_object('client_id',credentials->>'client_id',
      'client_secret',credentials->>'client_secret');
  end if;
  return state;
end $connection$;

create function public.ah_auteon_connection(p_actor uuid,p_garage text,p_mode text,p_action text,
  p_client_id text default null,p_client_secret text default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select ah_core.auteon_connection(p_actor,p_garage,p_mode,p_action,p_client_id,p_client_secret)
$$;
revoke all on function public.ah_auteon_connection(uuid,text,text,text,text,text),
  ah_core.auteon_connection(uuid,text,text,text,text,text) from public,anon,authenticated;
do $grants$
begin
  if exists(select from pg_roles where rolname='service_role') then
    revoke all on ah_core.auteon_connections from service_role;
    grant execute on function public.ah_auteon_connection(uuid,text,text,text,text,text),
      ah_core.auteon_connection(uuid,text,text,text,text,text) to service_role;
  end if;
end $grants$;
notify pgrst,'reload schema';
commit;
