-- Bestehenden Auftragszugang und die Trennung von Test- und Echtbetrieb verwenden.
create or replace function ah_core.mounted_inspection(p_order_id bigint,p_data jsonb,p_request_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  ctx jsonb:=public._ah_context(); g text:=ctx->>'garage';
  d jsonb; a jsonb; pos int; wr bigint; sr bigint; stock jsonb; items jsonb;
  kid text; fid text; matches int; r jsonb; viewdata jsonb; receipt jsonb;
  t timestamptz; today text; grade text; axle text; note text; km text;
  n bigint; nr bigint; spec jsonb; side text; brand text; dims text[]; suffix text;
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
  sr:=coalesce(sr,0);
  stock:=coalesce(stock,'{"rows":[],"max":50,"next":1001}'::jsonb);
  items:=stock->'rows';
  select count(*),(array_agg(v))[1] into matches,r from jsonb_array_elements(items) v
    where v->>'status'='ausgegeben' and v->>'fahrzeugId'=fid and v->>'geloescht' is distinct from 'true'
      and coalesce(v->>'amFahrzeug'='true',v->>'abgeholtDurch' like 'Montiert · Auftrag %',false);
  if matches=0 then
    if preview then
      return jsonb_build_object('revision',wr,'stockRev',sr,'createWheel',true,'km',a->>'kmEingang');
    end if;
    if p_data->'revision' is distinct from to_jsonb(wr) or p_data->'stockRev' is distinct from to_jsonb(sr)
       or p_data->'setId' is distinct from 'null'::jsonb then raise exception 'AH_CONFLICT'; end if;
    spec:=p_data->'newWheel';
    if coalesce(spec->>'season','') not in ('sommer','winter','allwetter')
       or not (spec?'front') then raise exception 'AH_TIRE_SPEC'; end if;
    select coalesce(max((v->>'id')::bigint),0)+1,
      greatest(1001,(stock->>'next')::bigint,max(substring(v->>'einlagerungsNr' from '^[0-9]+')::bigint)+1)
      into n,nr from jsonb_array_elements(items) v;
    if n>9007199254740991 or nr>=9007199254740991 then raise exception 'AH_SHARED_NUMBER'; end if;
    r:=jsonb_build_object('id',n,'einlagerungsNr',nr::text,'kundeId',a->'kundeId','fahrzeugId',a->'fahrzeugId',
      'status','ausgegeben','amFahrzeug',true,'umfang','komplett','saison',spec->>'season',
      'regal','','regalManuell','','datumEin','','erfasstAm',(clock_timestamp() at time zone 'Europe/Zurich')::date,
      'groesseSyncHinten',not (spec?'rear'),'herstellerSyncHinten',not (spec?'rear'));
    foreach side in array array['front','rear'] loop
      suffix:=case side when 'front' then '' else 'H' end;
      brand:=btrim(coalesce(spec->side,spec->'front')->>'brand');
      dims:=regexp_match(coalesce(spec->side,spec->'front')->>'size','^([1-4][0-9]{2})/([1-9][0-9]) R(1[0-9]|2[0-9])(C?)$');
      if coalesce(length(brand),0) not between 1 and 48 or brand~'[[:cntrl:]<>&"]' or dims is null
        then raise exception 'AH_TIRE_SPEC'; end if;
      r:=r||jsonb_build_object('hersteller'||suffix,brand,'breite'||suffix,dims[1],
        'quer'||suffix,dims[2],'rad'||suffix,'R'||dims[3]||dims[4]);
    end loop;
    stock:=stock||jsonb_build_object('next',nr+1);
    items:=items||jsonb_build_array(r);
  elsif matches<>1 or r->>'kundeId' is distinct from kid or nullif(btrim(r->>'einlagerungsNr'),'') is null
    or nullif(r->>'id','') is null then raise exception 'AH_TIRE_REVIEW'; end if;
  if preview then
    select jsonb_object_agg(key,value) into viewdata from jsonb_each(r) where key in
      ('id','einlagerungsNr','saison','umfang','hersteller','herstellerH','breite','quer','rad','breiteH','querH','radH');
    return jsonb_build_object('revision',wr,'stockRev',sr,'wheel',viewdata,'km',a->>'kmEingang');
  end if;
  if matches=1 and (p_data?'newWheel' or p_data->'revision' is distinct from to_jsonb(wr) or p_data->'stockRev' is distinct from to_jsonb(sr)
     or p_data->'setId' is distinct from r->'id') then raise exception 'AH_CONFLICT'; end if;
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
  insert into ah_core.resources(garage,area,rev,content,actor) values(g,'tires',sr+1,stock,auth.uid())
    on conflict(garage,area) do update set rev=excluded.rev,content=excluded.content,actor=excluded.actor,changed=t;
  a:=a||jsonb_build_object('reifenKontrolle',receipt,'updatedAt',t);
  update public.ah_workshops set document=jsonb_set(d,array['auftraege',pos::text],a),revision=wr+1,updated_at=t,updated_by=auth.uid() where garage_id=g;
  return public._ah_snapshot(g);
end $$;
revoke all on function ah_core.mounted_inspection(bigint,jsonb,uuid) from public,anon,authenticated;

