-- Konkrete Reifenplanung ist unabhängig von Preisvorschlägen und Lagerbewegungen.
-- Fehlende Altpläne bleiben unverändert; vorhandene ungültige Pläne gelten nicht.
begin;
create function ah_core.tire_plan_shape(p jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
begin
  if jsonb_typeof(p) is distinct from 'object' then return false;end if;
  if not p ?& array['version','source','setId','season','kind','balance'] or
    p-array['version','source','setId','season','kind','balance']<>'{}'::jsonb then return false;end if;
  if p->'version' is distinct from '1'::jsonb or coalesce(p->>'source','') not in ('stock','brought') or
    coalesce(p->>'kind','') not in ('reifen','komplett') or jsonb_typeof(p->'balance')<>'boolean' or
    (p->'season'<>'null'::jsonb and coalesce(p->>'season','') not in ('sommer','winter','allwetter')) then return false;end if;
  if p->>'source'='brought' then return p->'setId'='null'::jsonb;end if;
  if jsonb_typeof(p->'setId')<>'number' or coalesce(p->>'setId','')!~'^[1-9][0-9]{0,15}$' or
    coalesce(p->>'season','') not in ('sommer','winter','allwetter') then return false;end if;
  return (p->>'setId')::numeric<=9007199254740991;
end $$;
create function ah_core.tire_plan_current(g text,doc jsonb,a jsonb) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare p jsonb:=a->'reifenPlan';k jsonb;f jsonb;r jsonb;h jsonb;rows jsonb;n integer;vin text;
begin
  if not a ? 'reifenPlan' then return true;end if;
  if not ah_core.tire_plan_shape(p) then return false;end if;
  if coalesce(a->>'auftragstyp','')='intern' or coalesce(a->>'typ','')='intern' then return false;end if;
  if p->>'source'='brought' and a->>'schnellinfo' is not null and
    nullif(a->>'kundeId','') is null and nullif(a->>'fahrzeugId','') is null then return true;end if;
  select count(*),jsonb_agg(x)->0 into n,k from jsonb_array_elements(doc->'kunden') x where x->'id'=a->'kundeId';
  if n<>1 or k->>'geloescht'='true' or k->>'status'='inaktiv' then return false;end if;
  select count(*),jsonb_agg(x)->0 into n,f from jsonb_array_elements(doc->'fahrzeuge') x where x->'id'=a->'fahrzeugId';
  if n<>1 or f->'kundeId' is distinct from k->'id' or f->>'geloescht'='true' or f->>'status'='inaktiv' or
    a->>'schnellinfo' is not null or coalesce(a->>'auftragstyp','')='intern' or coalesce(a->>'typ','')='intern' then return false;end if;
  vin:=regexp_replace(upper(coalesce(f->>'vin','')),'[[:space:]]','','g');
  if vin<>'' and exists(select from jsonb_array_elements(doc->'fahrzeuge') x where x->'id'<>f->'id' and
    x->>'geloescht' is distinct from 'true' and regexp_replace(upper(coalesce(x->>'vin','')),'[[:space:]]','','g')=vin) then return false;end if;
  if f->'besitzHistory' is not null and f->'besitzHistory' not in ('null'::jsonb,'[]'::jsonb) then
    if jsonb_typeof(f->'besitzHistory')<>'array' then return false;end if;
    select count(*),jsonb_agg(x)->0 into n,h from jsonb_array_elements(f->'besitzHistory') x where nullif(x->>'bis','') is null;
    if n<>1 or h->'kundeId' is distinct from k->'id' or h->>'von' is not null and
      (ah_contacts.date_value(h->>'von') is null or ah_contacts.date_value(h->>'von')>(clock_timestamp() at time zone 'Europe/Zurich')::date) then return false;end if;
  end if;
  if p->>'source'='brought' then return true;end if;
  select content->'rows' into rows from ah_core.resources where garage=g and area='tires';
  if jsonb_typeof(rows) is distinct from 'array' then return false;end if;
  select count(*),jsonb_agg(x)->0 into n,r from jsonb_array_elements(rows) x where x->'id'=p->'setId';
  return coalesce(n=1 and r->'kundeId'=k->'id' and r->'fahrzeugId'=f->'id' and r->>'status'='eingelagert' and
    r->>'geloescht' is distinct from 'true' and r->>'saison'=p->>'season' and
    (case when r->>'umfang'='nur_reifen' then 'reifen' else r->>'umfang' end)=p->>'kind' and
    (nullif(btrim(r->>'vin'),'') is null or regexp_replace(upper(r->>'vin'),'[[:space:]]','','g')=vin and vin<>''),false);
exception when invalid_parameter_value then return false;
end $$;
create function ah_core.guard_tire_plan() returns trigger
language plpgsql security definer set search_path='' as $$
declare a jsonb;b jsonb;previous jsonb:=case when tg_op='UPDATE' then old.document else '{}'::jsonb end;ctx jsonb;
begin
  for a in select x from jsonb_array_elements(case when jsonb_typeof(new.document->'auftraege')='array'
    then new.document->'auftraege' else '[]'::jsonb end) x loop
    select x into b from jsonb_array_elements(case when jsonb_typeof(previous->'auftraege')='array'
      then previous->'auftraege' else '[]'::jsonb end) x where x->'id'=a->'id';
    if (a ? 'reifenPlan') is distinct from (coalesce(b,'{}'::jsonb) ? 'reifenPlan') or
      a->'reifenPlan' is distinct from b->'reifenPlan' or a ? 'reifenPlan' and
      (a->'kundeId' is distinct from b->'kundeId' or a->'fahrzeugId' is distinct from b->'fahrzeugId') then
      ctx:=public._ah_context();
      if (ctx->>'admin')::boolean is not true or ctx->>'garage' is distinct from new.garage_id then
        raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
      if a ? 'reifenPlan' and not ah_core.tire_plan_current(new.garage_id,new.document,a) then raise exception 'AH_TIRE_PLAN_INVALID';end if;
    end if;
  end loop;
  return new;
end $$;
create trigger ah_guard_tire_plan before insert or update of document on public.ah_workshops
for each row execute function ah_core.guard_tire_plan();

alter function ah_core.settings_valid(jsonb) rename to settings_rates_valid;
create function ah_core.tire_durations_valid(d jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare k text;v jsonb;
begin
  if jsonb_typeof(d) is distinct from 'object' or not d ?& array['wheel','tyre','stock','balance'] or
    d-array['wheel','tyre','stock','balance']<>'{}'::jsonb then return false;end if;
  for k,v in select * from jsonb_each(d) loop
    if jsonb_typeof(v)<>'number' or v::text!~'^[0-9]{1,3}$' then return false;end if;
    if (v::text)::integer>240 or k in ('wheel','tyre') and v='0'::jsonb then return false;end if;
  end loop;
  return true;
end $$;
create function ah_core.settings_valid(change_set jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
begin
  if not change_set ? 'd' then return ah_core.settings_rates_valid(change_set);end if;
  return coalesce(jsonb_typeof(change_set)='object' and octet_length(change_set::text)<=32768 and
    ah_core.tire_durations_valid(change_set->'d') and
    (change_set-'d'='{}'::jsonb or ah_core.settings_rates_valid(change_set-'d')),false);
end $$;
create function ah_core.tire_durations(g text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s jsonb;
begin
  select data into s from ah_core.garage_settings where garage=g;
  if s is null or not s ? 'd' then return '{"values":{"wheel":30,"tyre":45,"stock":15,"balance":15},"legacy":true}'::jsonb;end if;
  if not ah_core.tire_durations_valid(s->'d') then raise exception 'AH_TIRE_DURATIONS_INVALID';end if;
  return jsonb_build_object('values',s->'d','legacy',false);
end $$;

-- Keine neue Nullspalte in alten Planbasen: gespeicherte Kundenlinks bleiben gültig.
create or replace function ah_approvals.plan(a jsonb) returns jsonb
language sql immutable strict set search_path='' as $$
  select jsonb_build_array(a->'kundeId',a->'fahrzeugId',a->'beschreibung',a->'datum',a->'ankunft',a->'abholung',a->'abholDatum',
    a->'status',a->'mechanikerName',a->'geplantH',a->'geloescht',a->'auftragstyp',a->'mfkDatum',a->'ersatzwagen')||
    case when a ? 'reifenPlan' then jsonb_build_array(a->'reifenPlan') else '[]'::jsonb end
$$;
alter function ah_approvals.needs_tire_machine(jsonb) rename to needs_tire_machine_legacy;
create function ah_approvals.needs_tire_machine(job jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
begin
  if not job ? 'reifenPlan' then return ah_approvals.needs_tire_machine_legacy(job);end if;
  if not ah_core.tire_plan_shape(job->'reifenPlan') then return null;end if;
  return coalesce(job->>'status','') in ('offen','geplant','in_arbeit') and
    job->>'geloescht' is distinct from 'true' and nullif(job->>'abgeholtAm','') is null and
    coalesce(job->>'reifenwechsel','') in ('','false') and (job->'reifenPlan'->>'kind'='reifen' or
      ah_approvals.needs_tire_machine_legacy(job||'{"beschreibung":""}'::jsonb));
end $$;

-- Bestehende Rechte, Kapazitätsprüfung und Seiteneffekte bleiben erhalten.
-- Jede Ersetzung ist an die geprüfte aktive Endfassung gebunden.
do $booking$
declare def text;needle text;
begin
  def:=pg_get_functiondef('ah_approvals.available(jsonb,jsonb,text,numeric,jsonb)'::regprocedure);
  needle:=$n$  if coalesce(stamp,'')!~$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_AVAILABLE_REVIEW';end if;
  def:=replace(def,needle,$r$  if a ? 'reifenPlan' and not ah_core.tire_plan_shape(a->'reifenPlan') then return false;end if;
  if coalesce(stamp,'')!~$r$);
  needle:=$n$    if other->>'fahrzeugId'=a->>'fahrzeugId' then return false;end if;$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_AVAILABLE_REVIEW';end if;
  def:=replace(def,needle,$r$    if other ? 'reifenPlan' and not ah_core.tire_plan_shape(other->'reifenPlan') then return false;end if;
    if other->>'fahrzeugId'=a->>'fahrzeugId' then return false;end if;$r$);
  needle:=$n$h not between 0.25 and 8.5$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_AVAILABLE_REVIEW';end if;
  def:=replace(def,needle,$r$(h<=0 or h>8.5 or not (a ? 'reifenPlan') and h<0.25)$r$);
  execute def;
  def:=pg_get_functiondef('ah_approvals.book_manage(text,bigint,jsonb)'::regprocedure);
  needle:=$n$    if ver is distinct from (p_data->>'revision')::bigint$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_BOOK_REVIEW';end if;
  execute replace(def,needle,$r$    if not ah_core.tire_plan_current(g,doc,a) then raise exception 'AH_TIRE_PLAN_INVALID';end if;
    if ver is distinct from (p_data->>'revision')::bigint$r$);
  def:=pg_get_functiondef('ah_approvals.book_customer(text,text)'::regprocedure);
  needle:=$n$  if a is null or r.basis is distinct from ah_approvals.plan(a) then return null;end if;$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_BOOK_REVIEW';end if;
  execute replace(def,needle,needle||E'\n  if r.chosen is null and not ah_core.tire_plan_current(g,doc,a) then return null;end if;');
end $booking$;

-- Der ausgewählte Satz hat Vorrang. Die Gesamtzahl vorhandener Sätze bleibt
-- für den bestehenden Schutz vor einer unberechtigten Ersteinlagerung erhalten.
do $finish$
declare def text;needle text;
begin
  def:=pg_get_functiondef('ah_core.ah_workshop_tire_change(bigint,jsonb,uuid)'::regprocedure);
  needle:=$n$  work_text:=ah_core.tire_work(a);$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_FINISH_REVIEW';end if;
  def:=replace(def,needle,$r$  if not ah_core.tire_plan_current(g,d,a) then raise exception 'AH_TIRE_PLAN_INVALID';end if;
  work_text:=ah_core.tire_work(a);$r$);
  needle:=$n$  if mounting is null then raise exception 'AH_TIRE_INVALID'; end if;$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_FINISH_REVIEW';end if;
  def:=replace(def,needle,$r$  if a ? 'reifenPlan' then mounting:='Reifenplanung';end if;
  if mounting is null then raise exception 'AH_TIRE_INVALID'; end if;$r$);
  needle:=$n$  select rev,content into sr,stock$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_FINISH_REVIEW';end if;
  def:=replace(def,needle,$r$  if a ? 'reifenPlan' then wanted:=case when a->'reifenPlan'->>'season' is not null then array[a->'reifenPlan'->>'season'] else null end;end if;
  select rev,content into sr,stock$r$);
  needle:=$n$select r,(cardinality(wanted)=1$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_FINISH_REVIEW';end if;
  def:=replace(def,needle,$r$select r,(case when a ? 'reifenPlan' then a->'reifenPlan'->>'source'='stock' and r->'id'=a->'reifenPlan'->'setId'
      else (cardinality(wanted)=1$r$);
  needle:=$n$and r->>'saison'<>wanted[1]) is not true as eligible$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_FINISH_REVIEW';end if;
  def:=replace(def,needle,$r$and r->>'saison'<>wanted[1]) is not true end) as eligible$r$);
  needle:=$n$     and work_text!~$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_FINISH_REVIEW';end if;
  def:=replace(def,needle,$r$     and (a ? 'reifenPlan' or work_text!~$r$);
  needle:=$n$mitbringen|bringt\M.*\mmit)\M'$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_FINISH_REVIEW';end if;
  def:=replace(def,needle,needle||')');
  needle:=$n$(b->>'reifenhotel'='true'$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_FINISH_REVIEW';end if;
  def:=replace(def,needle,$r$(b ? 'reifenPlan' or b->>'reifenhotel'='true'$r$);
  needle:=$n$  t:=clock_timestamp(); today:=$n$;
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_FINISH_REVIEW';end if;
  def:=replace(def,needle,$r$  if a ? 'reifenPlan' and mounted<>'none' and (
      a->'reifenPlan'->>'source'='stock' and p_data->'setId' is distinct from a->'reifenPlan'->'setId' or
      a->'reifenPlan'->>'source'='brought' and p_data->'setId'<>'null'::jsonb or
      a->'reifenPlan'->>'season' is not null and mounted is distinct from a->'reifenPlan'->>'season') then
    raise exception 'AH_TIRE_REVIEW';end if;
  t:=clock_timestamp(); today:=$r$);
  execute def;
end $finish$;

create function ah_core.planned_tire_set(a jsonb) returns text
language sql immutable set search_path='' as $$
  select case when a ? 'reifenPlan' then case when ah_core.tire_plan_shape(a->'reifenPlan') then a->'reifenPlan'->>'setId' end
    else coalesce(a->'reifenwechsel'->>'setId',a->'quickService'->>'setId') end
$$;
alter function ah_contacts.has_topic(jsonb,text) rename to has_topic_legacy;
create function ah_contacts.has_topic(a jsonb,topic text) returns boolean
language sql immutable set search_path='' as $$
  select case when topic='wheels' and a ? 'reifenPlan' then ah_core.tire_plan_shape(a->'reifenPlan')
    else ah_contacts.has_topic_legacy(a,topic) end
$$;
-- Stabile IDs aus vorhandenen Referenzen lesen, keine Freitext- oder Namenssuche.
create function ah_core.tire_case_key(raw text,kid bigint,fid bigint,sid bigint) returns boolean
language plpgsql immutable set search_path='' as $$
declare k jsonb;n integer;
begin
  begin k:=raw::jsonb;exception when invalid_text_representation then return false;end;
  if jsonb_typeof(k) is distinct from 'array' then return false;end if;n:=jsonb_array_length(k);
  if not (k->>0='radsatz' and n=4 or k->>0='lager' and n=7 or k->>0='montiert' and n=6) then return false;end if;
  return coalesce(k->1=to_jsonb(kid) and k->2=to_jsonb(fid) and k->3=to_jsonb(sid) and not exists(
    select from jsonb_array_elements(k) with ordinality e(v,i) where i>4 and jsonb_typeof(v) not in ('string','null')),false);
end $$;
create function ah_core.tire_dimension(r jsonb,suffix text) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(r->>('breite'||suffix) ~ '^[1-4][0-9]{2}$' and r->>('quer'||suffix) ~ '^[1-9][0-9]$' and
    r->>('rad'||suffix) ~* '^R?(1[0-9]|2[0-9])C?$',false)
$$;
create function ah_core.tire_damage_proof(r jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare x jsonb:=r->'montagePruefung';note text;valid boolean:=false;positive boolean:=false;axle text;
  why text:='';a text;b text;i integer;front_ok boolean;rear_ok boolean;rear_present boolean;
begin
  note:=replace(replace(replace(lower(coalesce(r->>'handlungsbedarf','')),'ä','ae'),'ö','oe'),'ü','ue');
  if ah_contacts.date_value(r->>'pruefDatum') is null or ah_contacts.date_value(r->>'pruefDatum')>(clock_timestamp() at time zone 'Europe/Zurich')::date then
    why:='Datierten Reifenbefund prüfen';
  elsif r ? 'ersatzbedarf' and jsonb_typeof(r->'ersatzbedarf') not in ('boolean','null') then why:='Ersatzbedarf ausdrücklich prüfen';
  elsif r ? 'ersatzbedarf' and r->'ersatzbedarf'='null'::jsonb then why:='Ersatzbedarf ausdrücklich prüfen';
  elsif r->'ersatzbedarf'='false'::jsonb or note ~ '\m(kein(e|en|er)?|ohne) (ersatz|ersatzbedarf|bedarf|schaden|schaeden|riss|risse|beschaedigung(en)?|reifenschaden|reifenschaeden|reifenriss(e)?)\M' or
    note ~ '\m(ersatz|erneuerung|wechsel|ersetzen|ersetzt|erneuern)\M[^,.;\n]{0,40}\m(nicht|kein(e|en|er)?)\M' or
    note ~ '\m(nicht|ohne|kein(e|en|er)?)\M[^,.;\n]{0,80}\m(ersatz|ersetzen|ersetzt|erneuern|erneuerung|schaden|riss)\M' or
    note ~ '\mnicht (ersetzen|erneuern|wechseln)\M' then why:='Widersprüchlichen oder verneinten Ersatzbedarf prüfen';end if;
  if jsonb_typeof(x)='object' and x->'setId'=r->'id' and x->>'day'=r->>'pruefDatum' and
    x->>'occasion'=r->>'pruefAnlass' and x->>'note'=coalesce(r->>'handlungsbedarf','') and
    x->>'grade' in ('ok','recommend','replace') and x->>'axle' in ('front','rear','all') and
    ah_contacts.timestamp_value(x->>'at') is not null and ah_contacts.timestamp_value(x->>'at')<=clock_timestamp() and
    (ah_contacts.timestamp_value(x->>'at') at time zone 'Europe/Zurich')::date::text=x->>'day' and
    jsonb_typeof(x->'profiles')='array' then
    valid:=jsonb_array_length(x->'profiles')=4;
    for i in 0..3 loop
      a:=x->'profiles'->>i;b:=r->>('pt'||(array['VL','VR','HL','HR'])[i+1]);
      if coalesce(a,'')!~'^[0-9]{1,2}(\.[0-9]{1,2})?$' or coalesce(b,'')!~'^[0-9]{1,2}(\.[0-9]{1,2})?$' then valid:=false;
      elsif a::numeric<>b::numeric or a::numeric>20 then valid:=false;end if;
    end loop;
  end if;
  if valid then
    axle:=x->>'axle';positive:=x->>'grade' in ('recommend','replace');
    if not positive and why='' then why:='Kontrolle dokumentiert keinen Ersatzbedarf';end if;
    if r ? 'ersatzAchse' and r->>'ersatzAchse' is distinct from axle and why='' then
      why:='Widersprüchliche oder ausdrücklich ungeklärte Achse prüfen';end if;
  else
    axle:=r->>'ersatzAchse';
    positive:=r->'ersatzbedarf'='true'::jsonb or r->>'zustand'='nok' and
      (note ~ '\m(ersatz|erneuerung)\M[^.;\n]{0,80}\m(notwendig|noetig|erforderlich|empfohlen)\M' or
       note ~ '\m((sommer|winter|ganzjahres|allwetter|vorder|hinter)?(reifen|pneus?)|radsatz|satz)\M[^,.;\n]{0,60}\m(ersetzen|erneuern)\M');
  end if;
  if not coalesce(positive,false) and why='' then why:='Positiven dokumentierten Ersatzbedarf prüfen';end if;
  if coalesce(axle,'') not in ('front','rear','all') and why='' then why:='Betroffene Achse ausdrücklich prüfen';end if;
  front_ok:=ah_core.tire_dimension(r,'');rear_ok:=ah_core.tire_dimension(r,'H');
  rear_present:=nullif(r->>'breiteH','') is not null or nullif(r->>'querH','') is not null or nullif(r->>'radH','') is not null;
  if not rear_present and r->'groesseSyncHinten'='true'::jsonb then rear_ok:=front_ok;end if;
  if r->'groesseSyncHinten'='true'::jsonb and rear_present and
    jsonb_build_array(r->>'breite',r->>'quer',regexp_replace(upper(r->>'rad'),'^R','')) is distinct from
    jsonb_build_array(r->>'breiteH',r->>'querH',regexp_replace(upper(r->>'radH'),'^R','')) then
    if why='' then why:='Widersprüchliche Reifendimensionen prüfen';end if;
  end if;
  if (axle in ('front','all') and not front_ok or axle in ('rear','all') and not rear_ok or
    r->'groesseSyncHinten'='false'::jsonb and (not front_ok or not rear_ok)) and why='' then
    why:='Bestätigte Reifendimensionen für die betroffene Achse prüfen';end if;
  return jsonb_build_object('eligible',why='','reason',why,'axle',axle);
end $$;
-- Eine neue bewusste Kontrolle aktualisiert auch die strukturierten Felder.
-- Damit kann eine alte Prüfung später ausdrücklich verworfen werden, ohne dass
-- sie fehlende/geleerte Angaben wieder still auffüllt.
do $inspection$
declare def text:=pg_get_functiondef('ah_core.mounted_inspection(bigint,jsonb,uuid)'::regprocedure);
  needle text:=$n$'handlungsbedarf',note,'pruefDatum',today$n$;
begin
  if strpos(def,needle)=0 then raise exception 'AH_TIRE_INSPECTION_REVIEW';end if;
  execute replace(def,needle,$r$'handlungsbedarf',note,'ersatzbedarf',grade<>'ok','ersatzAchse',
    case when grade='ok' then null else axle end,'pruefDatum',today$r$);
end $inspection$;
create function ah_core.tire_damage_basis(g text,p jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare decisions jsonb;offers jsonb;profile jsonb;doc jsonb;blocked text:='';record jsonb;at timestamptz;days integer;
begin
  select data into profile from public.ah_sales where garage_id=g and key='a:'||(p->>'customer');
  if profile ? 'tireContacts' and jsonb_typeof(profile->'tireContacts') is distinct from 'object' then
    blocked:='Bisherigen Reifenentscheid prüfen';end if;
  select coalesce(jsonb_agg(jsonb_build_object('profile',s.key,'key',e.key,'value',e.value) order by s.key,e.key),'[]'::jsonb)
    into decisions from public.ah_sales s cross join lateral jsonb_each(case when jsonb_typeof(s.data->'tireContacts')='object'
      then s.data->'tireContacts' else '{}'::jsonb end) e
    where s.garage_id=g and ah_core.tire_case_key(e.key,(p->>'customer')::bigint,(p->>'vehicle')::bigint,(p->>'setId')::bigint);
  if exists(select from jsonb_array_elements(decisions) e where jsonb_typeof(e->'value')<>'object' or
    coalesce(e->'value'->>'state','') not in ('open','contacted','sent','followup')) or
    (select count(distinct e->'value'->>'state') from jsonb_array_elements(decisions) e)>1 then
    blocked:='Kundenentscheid oder bisherigen Reifenauftrag prüfen';end if;
  select ((ah_contacts.defaults()||coalesce((select value from ah_contacts.settings where garage=g),'{}'::jsonb))->'contactDays'->>'marketing')::integer into days;
  for record in select e->'value' from jsonb_array_elements(decisions) e where e->'value'->>'state' in ('contacted','sent','followup') loop
    at:=ah_contacts.timestamp_value(record->>'at');
    if at is null or at>clock_timestamp() then blocked:='Letzten Reifenkontakt prüfen';
    elsif at>clock_timestamp()-make_interval(days=>days) then blocked:='Kontaktabstand für den Reifenbefund noch nicht erreicht';end if;
  end loop;
  select document into doc from public.ah_workshops where garage_id=g;
  select coalesce(jsonb_agg(jsonb_build_object('id',a->'id','status',a->'status','updatedAt',a->'updatedAt',
    'reference',a->'reifenOfferte','plan',ah_approvals.plan(a),'positionen',a->'positionen','material',a->'material',
    'diverses',a->'diverses','materialPlan',a->'materialPlan','teileFreigabe',a->'teileFreigabe','teileEinbau',a->'teileEinbau') order by a->>'id'),'[]'::jsonb)
    into offers from jsonb_array_elements(case when jsonb_typeof(doc->'auftraege')='array' then doc->'auftraege' else '[]'::jsonb end) a
    where a->>'kundeId'=p->>'customer' and a->>'fahrzeugId'=p->>'vehicle' and a->>'geloescht' is distinct from 'true' and
      a->>'status' is distinct from 'storniert' and coalesce(a->>'auftragstyp','')<>'intern' and coalesce(a->>'typ','')<>'intern' and
      ah_core.tire_case_key(a->>'reifenOfferte',(p->>'customer')::bigint,(p->>'vehicle')::bigint,(p->>'setId')::bigint);
  if exists(select from jsonb_array_elements(offers) e where e->>'status' is distinct from 'offerte') then
    blocked:='Passender Reifenauftrag: Auftrag/Einbau prüfen';end if;
  return jsonb_build_object('decisions',decisions,'legacyDecision',case when blocked<>'' and jsonb_typeof(profile->'tireContacts') is distinct from 'object'
    then profile->'tireContacts' end,'offers',offers,'blocked',blocked);
end $$;
do $contact$
declare def text;fn regprocedure;needle text:=$n$a->'quickService'->>'setId'$n$;
begin
  foreach fn in array array['ah_contacts.evaluate(text,jsonb,uuid)'::regprocedure,'ah_contacts.completed_proofs(jsonb,bigint,bigint,text,bigint)'::regprocedure] loop
    def:=pg_get_functiondef(fn);
    if fn='ah_contacts.completed_proofs(jsonb,bigint,bigint,text,bigint)'::regprocedure then needle:=$n$x->'quickService'->>'setId'$n$;end if;
    if strpos(def,needle)=0 then raise exception 'AH_TIRE_CONTACT_REVIEW';end if;
    def:=replace(def,needle,case when strpos(needle,'x->')=1 then 'ah_core.planned_tire_set(x)' else 'ah_core.planned_tire_set(a)' end);
    if fn='ah_contacts.evaluate(text,jsonb,uuid)'::regprocedure then
      needle:=$n$    elsif topic='tire_damage' and (ah_contacts.date_value(wheel->>'pruefDatum') is null or
      ah_contacts.date_value(wheel->>'pruefDatum')>today or (wheel->>'zustand' is distinct from 'nok' and
      nullif(btrim(wheel->>'handlungsbedarf'),'') is null)) then
      if reason='' then reason:='Dokumentierten Reifenbefund prüfen';end if;$n$;
      if strpos(def,needle)=0 then raise exception 'AH_TIRE_CONTACT_REVIEW';end if;
      def:=replace(def,needle,$r$    elsif topic='tire_damage' then
      if (ah_core.tire_damage_proof(wheel)->'eligible') is distinct from 'true'::jsonb and reason='' then
        reason:=ah_core.tire_damage_proof(wheel)->>'reason';end if;$r$);
      needle:=$n$  prior ah_contacts.proposals;$n$;
      if strpos(def,needle)=0 then raise exception 'AH_TIRE_CONTACT_REVIEW';end if;
      def:=replace(def,needle,$r$  prior ah_contacts.proposals;tire_decision jsonb;$r$);
      needle:=$n$  spacing:=(opts->'contactDays'->>purpose)::integer;$n$;
      if strpos(def,needle)=0 then raise exception 'AH_TIRE_CONTACT_REVIEW';end if;
      def:=replace(def,needle,$r$  if topic='tire_damage' then
    tire_decision:=ah_core.tire_damage_basis(g,p);
    if reason='' and tire_decision->>'blocked'<>'' then reason:=tire_decision->>'blocked';end if;
  end if;
  spacing:=(opts->'contactDays'->>purpose)::integer;$r$);
      needle:=$n$'settings',opts,'recallAfter'$n$;
      if strpos(def,needle)=0 then raise exception 'AH_TIRE_CONTACT_REVIEW';end if;
      def:=replace(def,needle,$r$'tireDecision',tire_decision,'settings',opts,'recallAfter'$r$);
      needle:=$n$      done:=ah_contacts.completed_proofs(doc,kid,fid,topic,due.set_key);$n$;
      if strpos(def,needle)=0 then raise exception 'AH_TIRE_CONTACT_REVIEW';end if;
      def:=replace(def,needle,$r$      if topic='wheels' and exists(select from jsonb_array_elements(doc->'auftraege') z where
        z->>'fahrzeugId'=fid::text and z->>'kundeId'=kid::text and z->>'geloescht' is distinct from 'true' and
        coalesce(z->>'status','') not in ('offerte','storniert') and z ? 'reifenPlan' and not ah_core.tire_plan_shape(z->'reifenPlan')) then
        if reason='' then reason:='Vorhandene Reifenplanung prüfen';end if;
      end if;
      done:=ah_contacts.completed_proofs(doc,kid,fid,topic,due.set_key);$r$);
      needle:=$n$        if not ah_contacts.has_topic(a,topic) then continue;end if;$n$;
      if strpos(def,needle)=0 then raise exception 'AH_TIRE_CONTACT_REVIEW';end if;
      def:=replace(def,needle,$r$        if topic='wheels' and a ? 'reifenPlan' and not ah_core.tire_plan_shape(a->'reifenPlan') then
          if reason='' then reason:='Reifenplanung für den bestehenden Termin prüfen';end if;continue;end if;
        if not ah_contacts.has_topic(a,topic) then continue;end if;$r$);
    end if;
    execute def;
  end loop;
end $contact$;

revoke all on function ah_core.tire_plan_shape(jsonb),ah_core.tire_plan_current(text,jsonb,jsonb),ah_core.guard_tire_plan(),
  ah_core.tire_durations_valid(jsonb),ah_core.tire_durations(text),ah_core.settings_valid(jsonb),ah_core.settings_rates_valid(jsonb),
  ah_core.planned_tire_set(jsonb),ah_core.tire_case_key(text,bigint,bigint,bigint),ah_core.tire_damage_basis(text,jsonb),
  ah_core.tire_dimension(jsonb,text),ah_core.tire_damage_proof(jsonb),
  ah_approvals.needs_tire_machine(jsonb),ah_approvals.needs_tire_machine_legacy(jsonb),
  ah_contacts.has_topic(jsonb,text),ah_contacts.has_topic_legacy(jsonb,text) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
