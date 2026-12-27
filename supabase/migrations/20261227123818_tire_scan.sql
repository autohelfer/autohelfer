begin;

-- Nur die Reifendaten des zugeordneten Satzes, nie Fotos, Notizen oder fremde Lagerbestände.
create function ah_core.tire_scan_view(r jsonb) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select coalesce(jsonb_object_agg(key,value),'{}'::jsonb)
  from jsonb_each(r)
  where key in ('hersteller','herstellerH','modell','modellH','breite','quer','rad','breiteH','querH','radH',
    'lastindex','lastindexH','speedindex','speedindexH','xl','xlH','dotVL','dotVR','dotHL','dotHR',
    'groesseSyncHinten','herstellerSyncHinten')
    and jsonb_typeof(value) in ('string','number','boolean')
$$;

-- Nur bestätigte Daten übernehmen. Die bestehenden RPCs prüfen Auftrag, Rolle,
-- Garage, Satz-ID, beide Revisionen und die Wiederholung desselben Requests.
create function ah_core.tire_scan_apply(r jsonb,scan jsonb,day date) returns jsonb
language plpgsql immutable security invoker set search_path='' as $$
declare
  side text; s text; u jsonb; brand text; model text; dims text[]; marking text; idx text[];
  k text; pos integer; dt text; same boolean; original jsonb:=r;
begin
  if jsonb_typeof(scan) is distinct from 'object' then raise exception 'AH_TIRE_SCAN_INVALID';end if;
  if not (scan ?& array['front','rear','dots'])
     or scan-array['front','rear','dots']<>'{}'::jsonb
     or jsonb_typeof(scan->'dots') is distinct from 'array'
     then raise exception 'AH_TIRE_SCAN_INVALID';end if;
  if jsonb_array_length(scan->'dots')<>4 then raise exception 'AH_TIRE_SCAN_INVALID';end if;
  if r->>'geloescht'='true' then raise exception 'AH_TIRE_SCAN_MISMATCH';end if;

  foreach side in array array['front','rear'] loop
    s:=case side when 'front' then '' else 'H' end;
    u:=scan->side;
    if jsonb_typeof(u) is distinct from 'object' then raise exception 'AH_TIRE_SCAN_INVALID';end if;
    if not (u ?& array['brand','model','size','index'])
       or u-array['brand','model','size','index']<>'{}'::jsonb
       or exists(select from jsonb_each(u) where jsonb_typeof(value)<>'string')
       then raise exception 'AH_TIRE_SCAN_INVALID';end if;
    brand:=btrim(u->>'brand');model:=btrim(u->>'model');marking:=btrim(u->>'index');
    dims:=regexp_match(u->>'size','^([1-4][0-9]{2})/([1-9][0-9]) (R[12][0-9]C?)$');
    idx:=regexp_match(marking,'^([1-9][0-9]{1,2}(/[1-9][0-9]{1,2})?)([LMNPQRSTUHVWY])( XL)?$');
    if length(brand) not between 1 and 48 or length(model)>64 or (brand||model)~'[[:cntrl:]<>&"]'
       or dims is null or (marking<>'' and idx is null)
       then raise exception 'AH_TIRE_SCAN_INVALID';end if;

    -- Frühere gleichbereifte Sätze haben die Daten teilweise nur vorne hinterlegt.
    if side='rear' and ((original->'herstellerSyncHinten'='true'::jsonb
         and nullif(upper(btrim(original->>'hersteller')),'')<>upper(brand))
       or (original->'groesseSyncHinten'='true'::jsonb and (
         nullif(btrim(original->>'breite'),'')<>dims[1] or nullif(btrim(original->>'quer'),'')<>dims[2]
         or regexp_replace(nullif(upper(btrim(original->>'rad')),''),'^R','')<>substr(dims[3],2))))
       then raise exception 'AH_TIRE_SCAN_MISMATCH';end if;
    -- Ein Scan darf fehlende Angaben ergänzen, aber einen anderen Satz nicht umetikettieren.
    if nullif(upper(btrim(r->>('hersteller'||s))),'')<>upper(brand)
       or nullif(btrim(r->>('breite'||s)),'')<>dims[1]
       or nullif(btrim(r->>('quer'||s)),'')<>dims[2]
       or regexp_replace(nullif(upper(btrim(r->>('rad'||s))),''),'^R','')<>substr(dims[3],2)
       or (model<>'' and nullif(upper(btrim(r->>('modell'||s))),'')<>upper(model))
       or (idx is not null and (nullif(btrim(r->>('lastindex'||s)),'')<>idx[1]
          or nullif(upper(btrim(r->>('speedindex'||s))),'')<>idx[3]
          or (r->>('xl'||s)='true' and idx[4] is null)))
       then raise exception 'AH_TIRE_SCAN_MISMATCH';end if;
    r:=r||jsonb_build_object('hersteller'||s,brand,'breite'||s,dims[1],'quer'||s,dims[2],'rad'||s,dims[3]);
    if model<>'' then r:=r||jsonb_build_object('modell'||s,model);end if;
    if idx is not null then
      r:=r||jsonb_build_object('lastindex'||s,idx[1],'speedindex'||s,idx[3],'xl'||s,idx[4] is not null);
    end if;
  end loop;

  -- Ein gemeinsamer Index gilt nur bei tatsächlich übereinstimmenden Achsen.
  same:=true;
  foreach k in array array['hersteller','breite','quer','rad','modell','lastindex','speedindex','xl'] loop
    if upper(r->>k) is distinct from upper(r->>(k||'H')) then same:=false;end if;
  end loop;
  r:=r||jsonb_build_object('herstellerSyncHinten',same,'groesseSyncHinten',same);
  for pos in 0..3 loop
    k:='dot'||(array['VL','VR','HL','HR'])[pos+1];
    dt:=scan->'dots'->>pos;
    if jsonb_typeof(scan->'dots'->pos) is distinct from 'string' or
       (dt<>'' and dt!~'^(0[1-9]|[1-4][0-9]|5[0-3])[0-9]{2}$') then raise exception 'AH_TIRE_SCAN_INVALID';end if;
    if dt<>'' and 2000+right(dt,2)::integer>extract(year from day) then raise exception 'AH_TIRE_SCAN_INVALID';end if;
    -- Ein leeres Feld ist kein Auftrag zum Löschen und erbt keinen Wert vom Nachbarrad.
    if dt<>'' or not (r?k) then r:=r||jsonb_build_object(k,dt);end if;
  end loop;
  return r||jsonb_build_object('scanVersion',1);
end $$;
revoke all on function ah_core.tire_scan_apply(jsonb,jsonb,date),ah_core.tire_scan_view(jsonb)
  from public,anon,authenticated;

-- Entsprechend der Reifenplanung an eng abgegrenzten Stellen der aktiven Funktionen ergänzen.
-- Bei abweichendem Bestand atomar abbrechen. Keine Kopie der bisherigen Geschäftslogik.
do $inspect$
declare def text:=pg_get_functiondef('ah_core.mounted_inspection(bigint,jsonb,uuid)'::regprocedure);needle text;
begin
  needle:=$n$  if matches=0 then
    if preview then$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_SCAN_INSPECTION_REVIEW';end if;
  def:=replace(def,needle,$r$  if preview and not ah_approvals.current_owner(g,a) then raise exception 'AH_TIRE_REVIEW';end if;
$r$||needle);
  needle:=$n$'wheel',viewdata,'km'$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_SCAN_INSPECTION_REVIEW';end if;
  def:=replace(def,needle,$r$'wheel',viewdata||ah_core.tire_scan_view(r),'km'$r$);
  needle:=$n$  select jsonb_agg(case when v->'id'=r->'id' then r else v end order by i) into items$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_SCAN_INSPECTION_REVIEW';end if;
  execute replace(def,needle,$r$  if p_data?'scan' then
    if not ah_approvals.current_owner(g,a) then raise exception 'AH_TIRE_REVIEW';end if;
    r:=ah_core.tire_scan_apply(r,p_data->'scan',today::date);
  end if;
$r$||needle);
end $inspect$;

do $change$
declare def text:=pg_get_functiondef('ah_core.ah_workshop_tire_change(bigint,jsonb,uuid)'::regprocedure);needle text;
begin
  needle:=$n$begin
  if p_data->>'action' in ('inspect_view','inspect_save') then$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_SCAN_CHANGE_REVIEW';end if;
  def:=replace(def,needle,$r$  scan_view boolean:=p_data='{"action":"scan_view"}'::jsonb;
begin
  if scan_view then
    p_data:=null;
  elsif p_data->>'action'='scan_view' or (p_data?'scan' and p_data?'action' and
      p_data->>'action' is distinct from 'inspect_save') then
    raise exception 'AH_TIRE_SCAN_INVALID';
  end if;
  if p_data->>'action' in ('inspect_view','inspect_save') then$r$);
  needle:=$n$  linked:=valid;$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_SCAN_CHANGE_REVIEW';end if;
  def:=replace(def,needle,$r$  if scan_view and not ah_approvals.current_owner(g,a) then raise exception 'AH_TIRE_REVIEW';end if;
$r$||needle);
  needle:=$n$      || case when nullif(btrim(r->>'einlagerungsNr'),'') is null then$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_SCAN_CHANGE_REVIEW';end if;
  def:=replace(def,needle,$r$      || case when scan_view then ah_core.tire_scan_view(r) else '{}'::jsonb end
$r$||needle);
  needle:=$n$  if (take and (prep is null$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_SCAN_CHANGE_REVIEW';end if;
  def:=replace(def,needle,$r$  if p_data?'scan' then
    if not adding or mounted='none' or (p_data->'replace'='true'::jsonb and not (p_data?'axle'))
       or (p_data?'axle' and
       (p_data->'replace' is distinct from 'true'::jsonb or coalesce(p_data->>'axle','') not in ('front','rear','all')))
       then raise exception 'AH_TIRE_SCAN_INVALID';end if;
    if not ah_approvals.current_owner(g,a) then raise exception 'AH_TIRE_REVIEW';end if;
  end if;
$r$||needle);
  needle:=$n$    items:=jsonb_build_array(entry)||items;$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_SCAN_CHANGE_REVIEW';end if;
  execute replace(def,needle,$r$    if p_data?'scan' then
      entry:=ah_core.tire_scan_apply(entry,p_data->'scan',today::date)||
        jsonb_build_object('ersatzbedarf',needs,'ersatzAchse',case when needs then p_data->>'axle' end);
    end if;
$r$||needle);
end $change$;
notify pgrst,'reload schema';
commit;
