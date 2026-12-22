begin;

-- Die bisherige Prüfung der Firmen- und Garagendaten bleibt unverändert.
-- Das bestehende RPC verwaltet Versionen, Historie und Zugriffsrechte auch für p.
alter function ah_core.settings_valid(jsonb) rename to settings_profile_valid;

create function ah_core.settings_valid(change_set jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $valid$
declare
  keys constant text[]:=array['t16','t18','t19','r18','r19','wheel','tyre','oil','small'];
  rates jsonb;
  entry jsonb;
  price numeric;
begin
  if jsonb_typeof(change_set) is distinct from 'object' or octet_length(change_set::text)>32768 then return false; end if;
  if not (change_set ? 'p') then return ah_core.settings_profile_valid(change_set); end if;
  if change_set-'p'<>'{}'::jsonb and not ah_core.settings_profile_valid(change_set-'p') then return false; end if;
  rates:=change_set->'p';
  if jsonb_typeof(rates)<>'object' then return false; end if;
  if not (rates ?& keys) or rates-keys<>'{}'::jsonb then return false; end if;
  for entry in select value from jsonb_each(rates) loop
    -- JSON-null bedeutet, dass die Garage keinen eigenen Tarif hinterlegt hat.
    if entry='null'::jsonb then continue; end if;
    if jsonb_typeof(entry)<>'number' then return false; end if;
    price:=entry::numeric;
    if price<=0 or price>99999 or round(price,2)<>price then return false; end if;
  end loop;
  return true;
end $valid$;
revoke all on function ah_core.settings_valid(jsonb) from public,anon,authenticated;

commit;
