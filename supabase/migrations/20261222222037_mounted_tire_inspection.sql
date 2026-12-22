-- Bestehenden Auftragszugang und die Trennung von Test- und Echtbetrieb verwenden.
create or replace function ah_core.mounted_inspection(p_order_id bigint,p_data jsonb,p_request_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  ctx jsonb:=public._ah_context(); g text:=ctx->>'garage';
  d jsonb; a jsonb; pos int; wr bigint; sr bigint; stock jsonb; items jsonb;
  kid text; fid text; matches int; r jsonb; viewdata jsonb; receipt jsonb;
  t timestamptz; today text; grade text; axle text; note text; km text;
  profiles jsonb; preview boolean:=p_data->>'action'='inspect_view';
begin
  if p_order_id is null or p_order_id<1 or coalesce(p_data->>'action','') not in ('inspect_view','inspect_save')
     or octet_length(p_data::text)>2048 then raise exception 'AH_TIRE_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  select document,revision into d,wr from public.ah_workshops where garage_id=g for update;
  if not found then raise exception 'AH_IMPORT_REQUIRED'; end if;
  select value,ordinality-1 into a,pos from jsonb_array_elements(d->'auftraege') with ordinality
    where value->>'id'=p_order_id::text;
  if a is null or nullif(ctx->>'name','') is null or ((ctx->>'admin')::boolean is not true and
    (a->>'mechanikerName' is distinct from ctx->>'name' or
     (select count(*) from public.profile p where p.garage_id::text=g and p.rolle='mechaniker' and p.aktiv is not false
       and btrim(concat_ws(' ',p.vorname,p.nachname))=ctx->>'name')<>1 or
     not exists(select 1 from public.ah_workshop_sessions where garage_id=g and order_id=p_order_id
       and mechanic_name=ctx->>'name' and voided_at is null and stopped_at is null)))
    then raise exception 'AH_OWN_ORDER_REQUIRED' using errcode='42501'; end if;
  if not preview and public._ah_request(g,p_request_id,jsonb_build_object(
     'action','mounted_inspection','order',p_order_id,'data',p_data)) then return public._ah_snapshot(g); end if;
  if coalesce(a->>'status','') not in ('in_arbeit','geplant','offen') or a->>'geloescht'='true'
     or a->>'auftragstyp'='intern' or a->>'typ'='intern' or a->>'reifenwechsel' is not null
     or nullif(a->>'abgeholtAm','') is not null then raise exception 'AH_ORDER_CLOSED'; end if;
  kid:=a->>'kundeId'; fid:=a->>'fahrzeugId';
  if not exists(select 1 from jsonb_array_elements(d->'kunden') k where k->>'id'=kid
       and k->>'geloescht' is distinct from 'true' and k->>'status' is distinct from 'inaktiv')
     or not exists(select 1 from jsonb_array_elements(d->'fahrzeuge') f where f->>'id'=fid and f->>'kundeId'=kid
       and f->>'geloescht' is distinct from 'true' and f->>'status' is distinct from 'inaktiv')
    then raise exception 'AH_TIRE_REVIEW'; end if;
  select rev,content into sr,stock from ah_core.resources where garage=g and area='tires' for update;
  items:=stock->'rows';
  select count(*),(array_agg(v))[1] into matches,r from jsonb_array_elements(items) v
    where v->>'status'='ausgegeben' and v->>'fahrzeugId'=fid and v->>'geloescht' is distinct from 'true'
      and coalesce(v->>'amFahrzeug'='true',v->>'abgeholtDurch' like 'Montiert · Auftrag %',false);
  if matches<>1 or r->>'kundeId' is distinct from kid or nullif(btrim(r->>'einlagerungsNr'),'') is null
    or nullif(r->>'id','') is null then raise exception 'AH_TIRE_REVIEW'; end if;
  if preview then
    select jsonb_object_agg(key,value) into viewdata from jsonb_each(r) where key in
      ('id','einlagerungsNr','saison','umfang','hersteller','herstellerH','breite','quer','rad','breiteH','querH','radH');
    return jsonb_build_object('revision',wr,'stockRev',sr,'wheel',viewdata,'km',a->>'kmEingang');
  end if;
  if p_data->'revision' is distinct from to_jsonb(wr) or p_data->'stockRev' is distinct from to_jsonb(sr)
     or p_data->'setId' is distinct from r->'id' then raise exception 'AH_CONFLICT'; end if;
  grade:=p_data->>'grade'; axle:=p_data->>'axle'; profiles:=p_data->'profiles';km:=p_data->>'km';
  if coalesce(grade,'') not in ('ok','recommend','replace') or coalesce(axle,'') not in ('front','rear','all')
     or coalesce(km,'')!~'^[0-9]{1,7}$' or jsonb_typeof(profiles) is distinct from 'array'
     or jsonb_array_length(profiles)<>4 or exists(select 1 from jsonb_array_elements_text(profiles) v
       where case when coalesce(v,'')~'^[0-9]{1,2}(\.[0-9]{1,2})?$' then v::numeric>20 else true end)
     then raise exception 'AH_TIRE_INVALID'; end if;
  if grade='ok' and exists(select 1 from jsonb_array_elements_text(profiles) v where v::numeric<3)
    then raise exception 'AH_TIRE_PROFILE'; end if;
  note:=case when grade='ok' then '' else 'Ersatz '||
    case axle when 'front' then 'vorne ' when 'rear' then 'hinten ' else 'vorne und hinten ' end||
    case grade when 'recommend' then 'empfohlen' else 'notwendig' end end;
  t:=clock_timestamp();today:=(t at time zone 'Europe/Zurich')::date::text;
  receipt:=jsonb_build_object('at',t,'day',today,'mechanic',ctx->>'name','km',km::integer,
    'occasion',case when a->>'beschreibung'~*'(service|inspektion|wartung)' then 'Service'
      when a->>'beschreibung'~*'(radwechsel|reifenwechsel)' then 'Radwechsel' else 'Reifenkontrolle' end,
    'setId',r->'id','nr',r->'einlagerungsNr','orderId',p_order_id,'profiles',profiles,'grade',grade,
    'axle',case when grade='ok' then 'all' else axle end,'note',note);
  r:=r||jsonb_build_object('ptVL',profiles->>0,'ptVR',profiles->>1,'ptHL',profiles->>2,'ptHR',profiles->>3,
    'zustand',case grade when 'ok' then 'ok' when 'recommend' then 'offen' else 'nok' end,
    'handlungsbedarf',note,'pruefDatum',today,'pruefAnlass',receipt->>'occasion','montagePruefung',receipt);
  select jsonb_agg(case when v->'id'=r->'id' then r else v end order by i) into items
    from jsonb_array_elements(items) with ordinality x(v,i);
  stock:=stock||jsonb_build_object('rows',items);
  perform ah_core.resources_check('tires',stock);
  update ah_core.resources set content=stock,rev=sr+1,actor=auth.uid(),changed=t where garage=g and area='tires';
  a:=a||jsonb_build_object('reifenKontrolle',receipt,'updatedAt',t);
  update public.ah_workshops set document=jsonb_set(d,array['auftraege',pos::text],a),revision=wr+1,updated_at=t,updated_by=auth.uid() where garage_id=g;
  return public._ah_snapshot(g);
end $$;
revoke all on function ah_core.mounted_inspection(bigint,jsonb,uuid) from public,anon,authenticated;

create or replace function ah_core.ah_workshop_tire_change(p_order_id bigint,p_data jsonb,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  ctx jsonb:=public._ah_context(); g text:=ctx->>'garage';
  d jsonb; a jsonb; pos int; wr bigint; sr bigint; stock jsonb; items jsonb;
  work_text text; mounting text; wanted text[]; task_rx constant text:='\m(komplett|sommer|winter|allwetter|ganzjahres)?(rad|raeder|reifen|pneus?)(\M|wechsel|montage|tausch)';
  verb_rx constant text:='(rad|raeder|reifen|pneus?|\m)(wechsel|mont(\.|ier|age|\M)|umsteck|aufzieh|umzieh|aufsteck|tausch)';
  kid text; fid text; valid boolean; candidate jsonb; matches int; prep jsonb; bound_key jsonb;
  slot text; season text; mounted text; incoming text; mode text; profiles jsonb; needs boolean;
  prior jsonb; options jsonb; entry jsonb;
  take boolean; adding boolean; n bigint; nr bigint; receipt jsonb; t timestamptz; today text;
begin
  if p_data->>'action' in ('inspect_view','inspect_save') then
    return ah_core.mounted_inspection(p_order_id,p_data,p_request_id);
  end if;
  if p_order_id is null or p_order_id<1 or coalesce(octet_length(p_data::text),0)>4096 then raise exception 'AH_TIRE_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  select document,revision into d,wr from public.ah_workshops where garage_id=g for update;
  if not found then raise exception 'AH_IMPORT_REQUIRED'; end if;
  if p_data is not null and public._ah_request(g,p_request_id,jsonb_build_object(
        'action','tire_change','order',p_order_id,'data',p_data)) then return public._ah_snapshot(g); end if;
  select value,ordinality-1 into a,pos from jsonb_array_elements(d->'auftraege') with ordinality
    where value->>'id'=p_order_id::text;
  if a is null or ((ctx->>'admin')::boolean is not true and
     (nullif(ctx->>'name','') is null or a->>'mechanikerName' is distinct from ctx->>'name'
      or (select count(*) from public.profile p where p.garage_id::text=g and p.rolle='mechaniker' and p.aktiv is not false
         and btrim(concat_ws(' ',p.vorname,p.nachname))=ctx->>'name')<>1))
    then raise exception 'AH_OWN_ORDER_REQUIRED' using errcode='42501'; end if;
  if coalesce(a->>'status','') not in ('in_arbeit','geplant','offen') or a->>'geloescht'='true'
     or a->>'auftragstyp'='intern' or a->>'typ'='intern' or a->>'reifenwechsel' is not null
     or nullif(a->>'abgeholtAm','') is not null then raise exception 'AH_ORDER_CLOSED'; end if;
  if (a->>'status'<>'in_arbeit' and nullif(a->>'datum','') is not null and nullif(a->>'eingetroffenAm','') is null
         and a->>'zeitPause' is null and not exists(select 1 from public.ah_workshop_sessions
           where garage_id=g and order_id=p_order_id and voided_at is null))
     or exists(select 1 from jsonb_array_elements(nullif(a->'checkliste','null'::jsonb)) q
        where q->>'erledigt' is distinct from 'true')
     or (a->'zeitPause'->>'grund'='Warten auf Kundenfreigabe' and
         coalesce(jsonb_array_length(nullif(a->'werkstattFragen','null'::jsonb)),0)=0)
    then raise exception 'AH_TIRE_CHECK'; end if;
  if exists(select 1 from public.ah_workshop_sessions where garage_id=g and order_id=p_order_id
            and stopped_at is null and voided_at is null and mechanic_name is distinct from a->>'mechanikerName')
    then raise exception 'AH_OTHER_MECHANIC_ACTIVE'; end if;
  work_text:=ah_core.tire_work(a);
  select string_agg(part,E'\n') into mounting from regexp_split_to_table(work_text,E'[\\n,+;/&]') part
    where part~task_rx and part~verb_rx and part!~'\m(aufschlag|demont|abmont|kein(e|en|er)?\M|nicht\M)';
  if mounting is null then raise exception 'AH_TIRE_INVALID'; end if;
  select array_agg(distinct replace(m[1],'ganzjahres','allwetter')) into wanted
    from regexp_matches(mounting,'\m(sommer|winter|allwetter|ganzjahres)(reifen|raeder|rad|pneus?)','g') m;

  select rev,content into sr,stock from ah_core.resources where garage=g and area='tires' for update;
  sr:=coalesce(sr,0);
  stock:=coalesce(stock,'{"rows":[],"max":50,"next":1001}'::jsonb);
  items:=stock->'rows';
  kid:=a->>'kundeId'; fid:=a->>'fahrzeugId';
  valid:=coalesce(kid,'')~'^[1-9][0-9]*$' and coalesce(fid,'')~'^[1-9][0-9]*$'
    and exists(select 1 from jsonb_array_elements(d->'kunden') k where k->>'id'=kid
      and k->>'geloescht' is distinct from 'true' and k->>'status' is distinct from 'inaktiv')
    and exists(select 1 from jsonb_array_elements(d->'fahrzeuge') f where f->>'id'=fid and f->>'kundeId'=kid
      and f->>'geloescht' is distinct from 'true' and f->>'status' is distinct from 'inaktiv');
  -- Bei einer widersprüchlichen oder fehlenden Verknüpfung keinen Satz vorschlagen.
  select count(*),(array_agg(r))[1] into matches,candidate from jsonb_array_elements(items) r
    where r->>'status'='eingelagert' and (r->>'fahrzeugId'=fid or
      (r->>'kundeId'=kid and coalesce(r->>'fahrzeugId','')!~'^[1-9][0-9]*$'));
  if valid and matches=1 and candidate->>'kundeId'=kid and candidate->>'fahrzeugId'=fid
     and candidate->>'zustand' is distinct from 'nok' and btrim(coalesce(candidate->>'handlungsbedarf',''))=''
     and candidate->>'saison' in ('winter','sommer','allwetter') and nullif(a->>'datum','') is not null
     and work_text!~'\m(kein(e|en|er)?|nicht|neue[nsr]?|mitgebracht|mitbringen|bringt\M.*\mmit)\M'
     and not exists(select 1 from jsonb_array_elements(d->'auftraege') b where b->>'id'<>p_order_id::text
        and b->>'fahrzeugId'=fid and b->>'datum'=a->>'datum' and b->>'geloescht' is distinct from 'true'
        and b->>'status' in ('offen','geplant','in_arbeit') and (b->>'reifenhotel'='true'
          or (ah_core.tire_work(b)~task_rx and ah_core.tire_work(b)~verb_rx))) then
    -- rlPrepKey enthält auch Datum, Lagerplatz, Umfang und Einlagerungsnummer.
    slot:=coalesce(nullif(candidate->>'regal',''),candidate->>'regalManuell','');
    begin bound_key:=(candidate->>'bereitstellung')::jsonb;
    exception when invalid_text_representation then bound_key:=null; end;
    season:=candidate->>'saison';
    if bound_key=jsonb_build_array(a->'id',a->'datum',a->'kundeId',a->'fahrzeugId',
        candidate->'id',candidate->'einlagerungsNr',candidate->'kundeId',candidate->'fahrzeugId',
        season,candidate->'umfang',slot,coalesce(candidate->>'datumEin',''))
       and (wanted=array[season] or (wanted is null and (season='allwetter' or
         (substring(a->>'datum',6,2) in ('10','11','12','01','02','03'))=(season='winter'))))
    then
      prep:=jsonb_build_object('id',candidate->'id','einlagerungsNr',candidate->'einlagerungsNr',
        'saison',season,'umfang',candidate->'umfang','regal',slot);
    end if;
  end if;
  -- Eine Ersteinlagerung aus der Werkstatt erfordert einen echten Zeitnachweis.
  valid:=valid and (prep is not null or (matches=0 and ((ctx->>'admin')::boolean or exists(
    select 1 from public.ah_workshop_sessions where garage_id=g and order_id=p_order_id
      and mechanic_name=ctx->>'name' and voided_at is null))));
  -- Nur zur Rücknahme passende Nummern des autorisierten Fahrzeugs.
  if valid then
    select jsonb_agg(jsonb_build_object('id',r->'id','nr',r->'einlagerungsNr','saison',r->'saison',
      'umfang',r->'umfang','mounted',coalesce((r->>'amFahrzeug')='true',r->>'abgeholtDurch' like 'Montiert · Auftrag %',false))
      order by r->>'datumAus' desc nulls last) into options
    from jsonb_array_elements(items) r where r->>'status'='ausgegeben' and r->>'kundeId'=kid
      and r->>'fahrzeugId'=fid and r->>'saison' in ('winter','sommer','allwetter')
      and nullif(trim(r->>'einlagerungsNr'),'') is not null;
  end if;
  if p_data is null then
    return (case when options is null then '{}'::jsonb else jsonb_build_object('returns',options) end)||jsonb_build_object('revision',wr,'stockRev',sr,'prepared',prep,'canStore',valid,'review',not valid);
  end if;
  if p_data->'revision' is distinct from to_jsonb(wr) or p_data->'stockRev' is distinct from to_jsonb(sr)
    then raise exception 'AH_CONFLICT'; end if;
  mounted:=p_data->>'mounted'; incoming:=p_data->>'store'; mode:=p_data->>'umfang';
  profiles:=p_data->'profiles'; slot:=btrim(coalesce(p_data->>'slot',''));
  take:=p_data->>'setId' is not null; adding:=incoming<>'none';
  if (mounted='none' and (take or adding)) or coalesce(mounted,'') not in ('winter','sommer','allwetter','none')
     or coalesce(incoming,'') not in ('winter','sommer','allwetter','none')
     or not (p_data?'setId') then raise exception 'AH_TIRE_INVALID'; end if;
  if (take and (prep is null or prep->'id' is distinct from p_data->'setId' or season<>mounted))
     or (adding and (not valid or (matches>0 and not take))) then raise exception 'AH_TIRE_REVIEW'; end if;
  t:=clock_timestamp(); today:=(t at time zone 'Europe/Zurich')::date::text;
  receipt:=jsonb_build_object('at',t,'mounted',mounted,'setId',p_data->'setId','store',incoming);
  if adding and exists(select 1 from jsonb_array_elements(options) o where o->>'saison'=incoming) then
    -- Bestehende Sätze nur nach expliziter Auswahl zurückbuchen. Keine Zuordnung allein nach Saison.
    if p_data->>'returnId' is distinct from 'new' then
      select r into prior from jsonb_array_elements(items) r where r->'id'=p_data->'returnId'
        and r->>'status'='ausgegeben' and r->>'kundeId'=kid and r->>'fahrzeugId'=fid and r->>'saison'=incoming;
      if prior is null or nullif(trim(prior->>'einlagerungsNr'),'') is null then raise exception 'AH_TIRE_REVIEW'; end if;
    end if;
  elsif p_data->>'returnId' is not null and p_data->>'returnId'<>'new' then raise exception 'AH_TIRE_REVIEW';
  end if;
  if mounted<>'none' and valid then
    select coalesce(jsonb_agg(case when r->>'fahrzeugId'=fid and r->>'kundeId'=kid and r->>'status'='ausgegeben'
      and (r->>'amFahrzeug'='true' or r->>'abgeholtDurch' like 'Montiert · Auftrag %')
      then r||'{"amFahrzeug":false}'::jsonb else r end order by idx),'[]'::jsonb)
    into items from jsonb_array_elements(items) with ordinality x(r,idx);
  end if;
  if take then
    select jsonb_agg(case when r->'id'=prep->'id' then (r-'bereitstellung')||
      jsonb_build_object('status','ausgegeben','amFahrzeug',true,'regal','','regalManuell','','datumAus',today,'abgeholtDurch','Montiert · Auftrag '||p_order_id)
      else r end order by idx) into items from jsonb_array_elements(items) with ordinality x(r,idx);
    receipt:=receipt||jsonb_build_object('issuedNr',prep->'einlagerungsNr','issuedUmfang',prep->'umfang');
  end if;
  if adding then
    if coalesce(mode,'') not in ('reifen','komplett') or length(slot)>20
       or slot~'[[:cntrl:]]' or jsonb_typeof(p_data->'replace') is distinct from 'boolean'
       or jsonb_typeof(profiles) is distinct from 'array' or jsonb_array_length(profiles)<>4
       or exists(select 1 from jsonb_array_elements_text(profiles) v
          where case when coalesce(v,'')~'^[0-9]{1,2}(\.[0-9]{1,2})?$' then v::numeric>20 else true end)
      then raise exception 'AH_TIRE_INVALID'; end if;
    if slot<>'' and exists(select 1 from jsonb_array_elements(items) r where r->>'status' is distinct from 'ausgegeben'
        and upper(btrim(coalesce(nullif(r->>'regal',''),r->>'regalManuell')))=upper(slot))
      then raise exception 'AH_SHARED_SLOT'; end if;
    needs:=(p_data->>'replace')::boolean;
    select coalesce(max((r->>'id')::bigint),0)+1,
      greatest(1001,(stock->>'next')::bigint,max(substring(r->>'einlagerungsNr' from '^[0-9]+')::bigint)+1)
      into n,nr from jsonb_array_elements(items) r;
    if n>9007199254740991 or nr>=9007199254740991 then raise exception 'AH_SHARED_NUMBER'; end if;
    -- Niemals Eigenschaften, Fotos oder Prüfergebnisse des montierten Satzes übernehmen.
    if prior is not null then
      n:=(prior->>'id')::bigint;
      select coalesce(jsonb_agg(r order by idx),'[]'::jsonb) into items
        from jsonb_array_elements(items) with ordinality x(r,idx) where r->'id'<>prior->'id';
    end if;
    entry:=(coalesce(prior,'{}'::jsonb)-'amFahrzeug'-'datumAus'-'abgeholtDurch'-'bereitstellung')||
      jsonb_build_object('id',n,'einlagerungsNr',coalesce(prior->>'einlagerungsNr',nr::text),'pruefAnlass','Radwechsel','kundeId',kid::bigint,'fahrzeugId',fid::bigint,
      'saison',incoming,'umfang',mode,'regal',slot,'regalManuell',slot,'datumEin',today,'status','eingelagert',
      'ptVL',profiles->>0,'ptVR',profiles->>1,'ptHL',profiles->>2,'ptHR',profiles->>3,'pruefDatum',today,
      'zustand',case when needs then 'nok' when exists(select 1 from jsonb_array_elements_text(profiles) v where v::numeric<3)
        then 'offen' else 'ok' end,'handlungsbedarf',case when needs then 'Ersatz notwendig' else '' end,
      'bemerkung',coalesce(prior->>'bemerkung','Reifenwechsel · Auftrag '||p_order_id));
    items:=jsonb_build_array(entry)||items;
    if prior is null then
    stock:=stock||jsonb_build_object('next',nr+1); end if;
    receipt:=receipt||jsonb_build_object('newId',n,'newNr',entry->>'einlagerungsNr','slot',slot,'profiles',profiles,'replace',needs,'umfang',mode);
  end if;
  if take or adding or (valid and mounted<>'none' and items is distinct from stock->'rows' and jsonb_array_length(items)>0) then
    stock:=stock||jsonb_build_object('rows',items);
    perform ah_core.resources_check('tires',stock);
    insert into ah_core.resources(garage,area,rev,content,actor) values(g,'tires',sr+1,stock,auth.uid())
      on conflict(garage,area) do update set rev=excluded.rev,content=excluded.content,actor=excluded.actor,changed=t;
  end if;
  d:=public._ah_pause_order(d,g,p_order_id,t,'Auftrag abgeschlossen');
  a:=(a-'zeitPause')||jsonb_build_object('status','fertig','updatedAt',t,'reifenwechsel',receipt);
  update public.ah_workshops set document=jsonb_set(d,array['auftraege',pos::text],a),
    revision=wr+1,updated_at=t,updated_by=auth.uid() where garage_id=g;
  return public._ah_snapshot(g);
end $$;

