-- Die gemeinsame Kapazität bleibt am bisherigen Ort. Bestehende Aufträge und Links bleiben unverändert.
begin;
-- Arbeitsminuten ohne Mittag. Null Minuten sperren eine Zuteilung.
create function ah_core.workshop_minutes(m jsonb,cfg jsonb,dow int,arrival text,duration int)
returns int language plpgsql immutable set search_path='' as $$
declare
  times jsonb:=cfg->'werkstattzeiten'; item jsonb:=times->(dow::text);
  first_min int; last_min int; requested int; presence numeric;
begin
  if cfg->>'einsatzbereich' is null then
    if coalesce(m->>'rolle','') ~* '(büro|buero|verkauf|administration|buchhaltung)' then return 0;end if;
  elsif cfg->>'einsatzbereich'<>'werkstatt' then return 0;
  end if;
  if times is not null and jsonb_typeof(times)<>'object' then return 0;end if;
  if item is null then return null;end if; -- flexibel, LEAST verwendet die bisherige Grenze
  if jsonb_typeof(item)<>'object' then return 0;end if;
  first_min:=ah_approvals.workminute(item->>'von');
  last_min:=case when item->>'bis'='12:00' then 270 when item->>'bis'='17:00' then 510
                 when item->>'bis'<>'13:00' then ah_approvals.workminute(item->>'bis') end;
  presence:=coalesce((cfg->'tage'->>dow::text)::numeric,0);
  if first_min is null or last_min is null or first_min>=last_min or last_min-first_min>presence*60 then return 0;end if;
  if nullif(trim(arrival),'') is not null then
    if trim(arrival)!~'^[0-9]{1,2}[:.][0-5][0-9]$' then return 0;end if;
    requested:=ah_approvals.workminute(lpad(replace(trim(arrival),'.',':'),5,'0'));
    if requested is null or requested<first_min or requested+greatest(duration,1)>last_min then return 0;end if;
  end if;
  return last_min-first_min;
exception when invalid_text_representation or numeric_value_out_of_range then return 0;
end $$;
revoke all on function ah_core.workshop_minutes(jsonb,jsonb,int,text,int) from public,anon,authenticated;

-- Nur die beiden Kapazitätsprüfungen ergänzen. Die Sperren, Revisionen, Rechte sowie
-- die aktuellen Reifen- und Buchungsprüfungen der vorherigen Migrationen beibehalten.
do $hours$
declare def text; needle text;
begin
  def:=pg_get_functiondef('ah_approvals.available(jsonb,jsonb,text,numeric,jsonb)'::regprocedure);
  needle:=$n$  if jsonb_typeof(doc->'_currentPlan')='object' then$n$;
  if strpos(def,needle)=0 then raise exception 'AH_HOURS_BOOK_REVIEW';end if;
  execute replace(def,needle,$r$  cap:=least(cap,ah_core.workshop_minutes(m,doc->'_currentPlan',extract(isodow from day::date)::int,
    right(stamp,5),ceil(h*60)::int)*least(100,coalesce((doc->'_currentPlan'->>'produktivitaet')::numeric,80))/6000);
$r$||needle);
  def:=pg_get_functiondef('ah_core.ah_workshop_reassign(bigint,text,text,text,bigint,uuid,bigint)'::regprocedure);
  needle:=$n$  if dow=7 or (cfg is not null$n$;
  if strpos(def,needle)=0 then raise exception 'AH_HOURS_REASSIGN_REVIEW';end if;
  execute replace(def,needle,$r$  shift:=least(shift,ah_core.workshop_minutes(m,cfg,dow,a->>'ankunft',
    case when replace(a->>'geplantH',',','.')~'^[0-9]+([.][0-9]+)?$'
    then ceil(replace(a->>'geplantH',',','.')::numeric*60)::int else 0 end)/60.0);
$r$||needle);
end $hours$;
commit;
