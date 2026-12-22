begin;

-- Standardmässig für alle Werkstätten gesperrt. Freigabe pro Betriebspaar
-- ausschliesslich durch die Datenbankverwaltung. Keine Änderung der Rollen.
alter table ah_core.operation_pairs add column auteon_owner_portal boolean not null default false;

create or replace function ah_core.auteon_connection(p_actor uuid,p_garage text,p_mode text,p_action text,
  p_client_id text,p_client_secret text)
returns jsonb language plpgsql volatile security definer set search_path='' as $connection$
declare
  owner_action constant boolean := p_action in ('owner_state','owner_read');
  owner_allowed boolean; access_enabled boolean;
  pair ah_core.operation_pairs;
  entry ah_core.auteon_connections;
  target text; state jsonb; credentials jsonb; ref uuid; fingerprint bytea;
begin
  if coalesce(p_mode,'') not in ('test','live') or
    coalesce(p_action,'') not in ('status','save','state','read','owner_state','owner_read')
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
  -- Die gesonderte Inhaberfreigabe gilt nur aus der Stammgarage für den eigenen
  -- AUTEON-Echtzugang. Sie öffnet weder den CRM-Echtbestand noch den normalen Leseweg.
  owner_allowed:=pair.auteon_owner_portal and p_actor=pair.owner_id and p_garage=pair.base;
  if owner_action and (p_mode<>'live' or owner_allowed is not true) then
    raise exception 'AH_AUTEON_DENIED' using errcode='42501';
  end if;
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
      -- Das reguläre Freischalten des Echtzugangs bleibt ein eigener Schritt.
      insert into ah_core.auteon_connections(garage,base,mode,owner_id,vault_id,client_fingerprint,enabled)
        values(target,pair.base,p_mode,p_actor,ref,fingerprint,p_mode='test') returning * into entry;
    exception
      when unique_violation then raise exception 'AH_AUTEON_CONFIGURED' using errcode='23505';
      when others then raise exception 'AH_AUTEON_VAULT';
    end;
  end if;
  access_enabled:=case when owner_action then entry.vault_id is not null else entry.enabled is true end;
  state:=jsonb_build_object('garage',target,'mode',p_mode,'configured',entry.vault_id is not null,
    'enabled',access_enabled);
  if owner_allowed and (owner_action
    or (p_mode='test' and p_action in ('state','read'))
    or (p_mode='live' and p_action in ('status','save'))) then
    state:=state||jsonb_build_object('ownerPortal',true);
  end if;
  if p_action in ('read','owner_read') and access_enabled then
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

commit;
