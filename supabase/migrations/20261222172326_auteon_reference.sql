begin;

-- Die bestehende Signatur und die Ausführungsrechte bleiben unverändert.
create or replace function ah_core.ah_auteon_context(p_actor uuid,p_garage text,p_job bigint,p_claim text,p_expected jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $context$
declare
  base_id text; mode_id text;
  -- Leerraum wie in ahPartLinks.vin, auch beim Einfügen aus einem PDF.
  spaces constant text := '[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]';
  vin text; vin_problem boolean; job_ref text;
  blank constant text := '^'||spaces||'*$';
  customer_field text;
  doc jsonb; a jsonb; k jsonb; f jsonb; items jsonb; result jsonb;
begin
  if p_actor is null or p_actor is distinct from auth.uid() or nullif(p_garage,'') is null then
    raise exception 'AH_AUTEON_DENIED' using errcode='42501';
  end if;
  select garage_id::text into base_id from public.profile
    where id=p_actor and rolle='admin' and aktiv is true;
  if base_id is null or (p_garage<>base_id and p_garage not like 'live-%') then
    raise exception 'AH_AUTEON_DENIED' using errcode='42501';
  end if;
  -- Dieselbe Prüfung wie beim Betriebswechsel, inkl. Inhaber und Einrichtung.
  mode_id:=ah_core.operation_state(p_actor,base_id,case when p_garage<>base_id then p_garage end)->>'mode';
  if p_claim is not null and p_claim !~ '^[0-9a-f]{64}$' then
    raise exception 'AH_AUTEON_CLAIM' using errcode='22023';
  end if;

  if p_claim is null then
    select document into doc from public.ah_workshops where garage_id=p_garage;
  else
    -- Zuordnung und Reservierung gegen gleichzeitige Auftragsänderungen schützen.
    select document into doc from public.ah_workshops where garage_id=p_garage for share;
  end if;
  -- Mehrdeutige IDs sperren, selbst bei fehlerhaften alten Importen.
  begin
    select value into strict a from jsonb_array_elements(doc->'auftraege') where value->>'id'=p_job::text;
    select value into strict k from jsonb_array_elements(doc->'kunden') where value->>'id'=a->>'kundeId';
    select value into strict f from jsonb_array_elements(doc->'fahrzeuge') where value->>'id'=a->>'fahrzeugId';
  exception when no_data_found or too_many_rows then
    raise exception 'AH_AUTEON_ORDER' using errcode='22023';
  end;
  if p_job not between 1 and 9007199254740991 or a->'id' is distinct from to_jsonb(p_job)
    or jsonb_typeof(k->'id')<>'number' or jsonb_typeof(f->'id')<>'number'
    or k->>'id' !~ '^[1-9][0-9]*$' or f->>'id' !~ '^[1-9][0-9]*$'
    or (k->>'id')::numeric>9007199254740991 or (f->>'id')::numeric>9007199254740991
    or a->'kundeId' is distinct from k->'id' or a->'fahrzeugId' is distinct from f->'id'
    or f->'kundeId' is distinct from k->'id'
    or a->>'geloescht'='true' or k->>'geloescht'='true' or f->>'geloescht'='true'
    or k->>'status'='inaktiv' or f->>'status'='inaktiv'
    or a->>'auftragstyp'='intern' or a->>'typ'='intern' or nullif(a->>'schnellinfo','') is not null
    or coalesce(a->>'status','') not in ('offerte','geplant','offen','in_arbeit')
    or nullif(a->>'abgeholtAm','') is not null
    or jsonb_typeof(a->'updatedAt') not in ('string','null')
    or jsonb_typeof(a->'teileLogistik') not in ('object','null')
    or jsonb_typeof(a->'material') not in ('array','null') then
    raise exception 'AH_AUTEON_ORDER' using errcode='22023';
  end if;

  -- Die VIN nur bei eindeutiger Zuordnung in genau diesem Werkstattbereich freigeben.
  -- Auch ein inaktives Fahrzeug kann dieselbe VIN tragen.
  vin:=upper(regexp_replace(coalesce(f->>'vin','') collate "C",spaces,'','g'));
  vin_problem:=vin<>'' and (
    jsonb_typeof(f->'vin')<>'string' or vin collate "C" !~ '^[A-HJ-NPR-Z0-9]{17}$'
    or vin=repeat(left(vin,1),17)
    or exists(select 1 from jsonb_array_elements(doc->'fahrzeuge') other
      where other->'id' is distinct from f->'id' and other->>'geloescht' is distinct from 'true'
        and upper(regexp_replace((other->>'vin') collate "C",spaces,'','g'))=vin));
  if vin_problem then vin:=''; end if;

  -- Wie auftragNr/fmtNr. Ohne gültiges Datum keine Jahreszahl raten.
  job_ref:='Autohelfer '||p_job::text;
  if a->>'datum' ~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$' then
    begin
      perform (a->>'datum')::date;
      job_ref:=(case when a->>'status'='offerte' then 'O-' else 'A-' end)
        ||substr(a->>'datum',3,2)||lpad(p_job::text,greatest(4,length(p_job::text)),'0');
    exception when invalid_datetime_format or datetime_field_overflow then null;
    end;
  end if;

  -- Keine Texte, Preise, Bilder oder Logistikreferenzen übernehmen. Die Reihenfolge
  -- muss erhalten bleiben. Bei separatem Logistikeintrag keine automatische Suche.
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'artNr',case when jsonb_typeof(item->'artNr') in ('string','number') then item->'artNr' end,
    'menge',case when jsonb_typeof(item->'menge') in ('string','number') then item->'menge' end,
    'bestellStatus',case when (a->'teileLogistik') ? ('material:'||(n-1)::text)
      or jsonb_typeof(item->'bestellStatus') not in ('string','null')
      or jsonb_typeof(item->'menge') not in ('string','number','null')
      then to_jsonb('check'::text) else item->'bestellStatus' end
  )) order by n),'[]'::jsonb) into items
  from jsonb_array_elements(nullif(a->'material','null'::jsonb)) with ordinality lines(item,n);
  result:=jsonb_build_object('garage',p_garage,'mode',mode_id,'job',p_job,
    'kid',k->'id','fid',f->'id','version',coalesce(a->>'updatedAt',''),'material',items,
    'vin',vin,'vinProblem',vin_problem,'reference',job_ref);

  -- Nur geprüfte Felder desselben Auftrags, keine Ansprechperson oder Kontaktdaten.
  -- operation_state hat im Echtbetrieb auch Inhaber, Bereich und Einrichtung geprüft.
  if (mode_id='test' and p_garage=base_id) or (mode_id='live' and p_garage<>base_id) then
    customer_field:=case
      when k->>'kundenArt'='firma' then 'firma'
      when k->>'kundenArt'='privat' then 'nachname'
      -- Bei Altbeständen ohne Kundenart nur eine eindeutige Angabe verwenden.
      when coalesce(k->>'kundenArt','')='' then case
        when coalesce(k->>'firma','') ~ blank then 'nachname'
        when coalesce(k->>'nachname','') ~ blank then 'firma'
      end
    end;
    result:=result||jsonb_build_object('referenceParts',jsonb_build_object(
      'customer',case when jsonb_typeof(k->customer_field)='string'
        and length(k->>customer_field)<=256 and k->>customer_field !~ blank
        then k->>customer_field else '' end,
      'brand',case when jsonb_typeof(f->'marke')='string'
        and length(f->>'marke')<=256 and f->>'marke' !~ blank then f->>'marke' else '' end,
      'model',case when jsonb_typeof(f->'modell')='string'
        and length(f->>'modell')<=256 and f->>'modell' !~ blank then f->>'modell' else '' end));
  end if;
  if p_claim is not null then
    -- Den zuerst gelesenen Kontext unter derselben Zeilensperre prüfen.
    -- Bei Änderungen bleibt der Vorgang für eine neue Vorschau verfügbar.
    if p_expected is distinct from result then
      raise exception 'AH_AUTEON_STALE' using errcode='22023';
    end if;
    insert into ah_core.auteon_claims(garage,job,claim,actor)
      values(p_garage,p_job,p_claim,p_actor) on conflict do nothing;
    result:=result||jsonb_build_object('claimed',found);
  end if;
  return result;
end $context$;

commit;
