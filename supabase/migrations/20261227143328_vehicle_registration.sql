begin;
-- Fahrzeugausweise gehören weder in den Werkstatt-Snapshot noch in den allgemeinen
-- Archivexport. Der gemeinsam sichtbare Fahrzeugdatensatz enthält nur bestätigte Felder.
create schema ah_documents;
revoke all on schema ah_documents from public,anon,authenticated;
grant usage on schema ah_documents to authenticated;

create table ah_documents.archive(
  id uuid primary key default gen_random_uuid(),
  garage text not null references public.ah_workshops(garage_id),
  vehicle bigint not null check(vehicle>0),
  vehicle_created text, vin text, stamm text,
  actor uuid not null, request uuid not null, unique(garage,request),
  created timestamptz not null default clock_timestamp(),
  mime text not null, body bytea not null check(octet_length(body) between 8 and 8388608)
);
create index registration_history on ah_documents.archive(garage,vehicle,created desc);
create table ah_documents.transfers(
  code text primary key check(code ~ '^[0-9]{6}$'),
  garage text not null references public.ah_workshops(garage_id),
  actor uuid not null, expires timestamptz not null,
  mime text, body bytea check(octet_length(body) between 8 and 8388608)
);
create index registration_expiry on ah_documents.transfers(expires);
alter table ah_documents.archive enable row level security;
alter table ah_documents.transfers enable row level security;
revoke all on ah_documents.archive,ah_documents.transfers from public,anon,authenticated;

-- Keine externen Links, HTML oder SVG. Der Dateikopf und die Grösse werden
-- auch dann geprüft, wenn ein Client die lokale Dateiauswahl umgeht.
create function ah_documents.unpack(m text,b text) returns bytea
language plpgsql immutable set search_path='' as $$
declare content bytea;
begin
  if b is null or m is null or octet_length(b)>11184812 then raise exception 'AH_REG_FILE';end if;
  begin
    content:=decode(b,'base64');
  exception when data_exception then raise exception 'AH_REG_FILE';
  end;
  if octet_length(content) not between 8 and 8388608 or not (case m
    when 'image/jpeg' then substr(content,1,3)=decode('ffd8ff','hex')
    when 'image/png' then substr(content,1,8)=decode('89504e470d0a1a0a','hex')
    when 'image/webp' then substr(content,1,4)=decode('52494646','hex') and substr(content,9,4)=decode('57454250','hex')
    when 'application/pdf' then substr(content,1,5)=decode('255044462d','hex')
    else false end) then raise exception 'AH_REG_FILE';end if;
  return content;
end $$;

-- Pro Sitzung nur eine Übertragung. Kurzcode allein genügt nie als Berechtigung.
-- Der PC bestätigt den Abruf mit cancel, damit ein Netzunterbruch beim Abruf
-- nicht zum Verlust der Datei führt. Abgelaufene Codes sind sofort gesperrt.
create function ah_documents.transfer(g text,u uuid,a text,d jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare t ah_documents.transfers; code_in text:=d->>'code'; raw bytea; m text:=d->>'mime';
begin
  if a='start' then
    if d<>'{}'::jsonb then raise exception 'AH_REG_ARGUMENTS';end if;
    perform pg_advisory_xact_lock(hashtextextended(g||u::text,91));
    delete from ah_documents.transfers where expires<=clock_timestamp();
    if (select count(*) from ah_documents.transfers where garage=g and actor=u)>=8
      then raise exception 'AH_REG_PAIR_LIMIT';end if;
    for i in 1..8 loop
      raw:=uuid_send(gen_random_uuid());
      code_in:=lpad(((get_byte(raw,0)*65536+get_byte(raw,1)*256+get_byte(raw,2))%1000000)::text,6,'0');
      insert into ah_documents.transfers(code,garage,actor,expires)
        values(code_in,g,u,clock_timestamp()+interval '5 minutes')
        on conflict do nothing returning * into t;
      if found then return jsonb_build_object('code',t.code,'expires',t.expires);end if;
    end loop;
    raise exception 'AH_REG_PAIR_LIMIT';
  end if;
  if coalesce(code_in,'')!~'^[0-9]{6}$' then raise exception 'AH_REG_PAIR_EXPIRED';end if;
  if a='cancel' then
    delete from ah_documents.transfers where code=code_in and garage=g and actor=u;
    return '{"ok":true}';
  end if;
  select * into t from ah_documents.transfers where code=code_in and garage=g and actor=u for update;
  if not found or t.expires<=clock_timestamp() then raise exception 'AH_REG_PAIR_EXPIRED';end if;
  if a='poll' then
    if t.body is null then return '{"ready":false}';end if;
    return jsonb_build_object('ready',true,'mime',t.mime,'body',replace(encode(t.body,'base64'),chr(10),''));
  end if;
  if a='send' then
    raw:=ah_documents.unpack(m,d->>'body');
    if t.body is null then
      update ah_documents.transfers set mime=m,body=raw where code=code_in and garage=g and actor=u
        and expires>clock_timestamp();
      if not found then raise exception 'AH_REG_PAIR_EXPIRED';end if;
    elsif t.mime is distinct from m or t.body<>raw then raise exception 'AH_REG_PAIR_USED';
    end if;
    return '{"ok":true}';
  end if;
  raise exception 'AH_REG_ARGUMENTS';
end $$;

-- Zweiter Abgleich im Garagen-Lock, wenn ein anderer PC inzwischen denselben
-- Kunden angelegt hat. Der Name allein ist bei Familien nicht eindeutig.
create function ah_documents.same_customer(a jsonb,b jsonb) returns boolean
language sql immutable set search_path='' as $$
  select (case when nullif(btrim(a->>'firma'),'') is not null then
      lower(btrim(a->>'firma'))=lower(btrim(b->>'firma'))
    else nullif(btrim(b->>'firma'),'') is null and
      lower(btrim(a->>'vorname'))=lower(btrim(b->>'vorname')) and
      lower(btrim(a->>'nachname'))=lower(btrim(b->>'nachname')) end)
    and (nullif(a->>'geburtsdatum','') is null or nullif(b->>'geburtsdatum','') is null
      or a->>'geburtsdatum'=b->>'geburtsdatum')
    and (nullif(a->>'geburtsdatum','')=b->>'geburtsdatum' or
      (nullif(lower(btrim(a->>'strasse')),'')=lower(btrim(b->>'strasse')) and
       nullif(btrim(a->>'plz'),'')=btrim(b->>'plz') and
       nullif(lower(btrim(a->>'ort')),'')=lower(btrim(b->>'ort'))))
$$;

-- Schlüssel und Vorzustand beider Datensätze unter demselben Lock wie der
-- Werkstatt-Patch prüfen, auch wenn nur das Original abgelegt werden soll.
create function ah_documents.save(g text,u uuid,d jsonb,r uuid) returns jsonb
language plpgsql set search_path='' as $$
declare vehicle_id bigint:=(d->>'vehicle')::bigint; customer_id bigint:=(d->>'customer')::bigint;
  doc jsonb; snap jsonb; file_id uuid; content bytea; record_before jsonb; record_after jsonb;
  old_vehicle jsonb; f jsonb; k jsonb; kind text; target bigint; ops jsonb:=d->'operations';
  op jsonb; allowed text[]; serial text; frame text; request_info jsonb;
begin
  if r is null or not (d ?& array['beforeCustomer','beforeVehicle','vehicle','customer','operations'])
    or (d-array['beforeCustomer','beforeVehicle','vehicle','customer','operations','body','mime'])<>'{}'
    or coalesce(vehicle_id,0)<1 or coalesce(customer_id,0)<1
    or jsonb_typeof(ops) is distinct from 'array' or jsonb_array_length(ops)>2
    or exists(select from jsonb_array_elements(ops) x where coalesce(x->>'kind','') not in ('kunden','fahrzeuge'))
    or exists(select from jsonb_array_elements(ops) x group by x->>'kind' having count(*)>1)
    then raise exception 'AH_REG_ARGUMENTS';end if;
  if d->>'body' is not null or d->>'mime' is not null then
    content:=ah_documents.unpack(d->>'mime',d->>'body');
  elsif ops='[]'::jsonb then raise exception 'AH_REG_ARGUMENTS';end if;
  -- In der Befehlshistorie nur ein Fingerabdruck für die Wiederholungsprüfung,
  -- weder eine zweite Datei noch eine Kopie des Ausweistexts.
  request_info:=jsonb_build_object('action','registration',
    'digest',encode(sha256(convert_to((d-'body')::text,'UTF8')||coalesce(sha256(content),''::bytea)),'hex'));
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  select document into doc from public.ah_workshops where garage_id=g for update;
  if not found then raise exception 'AH_IMPORT_REQUIRED';end if;
  if public._ah_request(g,r,request_info) then
    select id into file_id from ah_documents.archive where garage=g and request=r and actor=u;
    return jsonb_build_object('snapshot',public._ah_snapshot(g),'id',file_id);
  end if;

  foreach kind in array array['kunden','fahrzeuge'] loop
    if kind='kunden' then
      target:=customer_id;
      record_before:=nullif(d->'beforeCustomer','null'::jsonb);
      allowed:=array['vorname','nachname','firma','strasse','plz','ort','geburtsdatum'];
      if record_before is null then allowed:=allowed||array['id','createdAt','kundenArt','telefon','mobile','email'];end if;
    else
      target:=vehicle_id;
      record_before:=nullif(d->'beforeVehicle','null'::jsonb);
      old_vehicle:=record_before;
      allowed:=array['kennzeichen','vin','marke','modell','typ','erstzulassung','leistung','stammnummer',
        'typengenehmigung','versicherung','treibstoff','kundeId','besitzHistory','fahrerName','fahrerMobile'];
      if record_before is null then allowed:=allowed||array['id','createdAt','status'];end if;
    end if;
    if (select count(*) from jsonb_array_elements(doc->kind) x where x->>'id'=target::text)>1
      or (select x-'updatedAt' from jsonb_array_elements(doc->kind) x where x->>'id'=target::text limit 1)
         is distinct from (record_before-'updatedAt')
      then raise exception 'AH_CONFLICT_REGISTRATION';end if;
    if record_before->>'geloescht'='true' or record_before->>'status'='inaktiv' then raise exception 'AH_REG_IDENTITY';end if;
    select x into op from jsonb_array_elements(ops) x where x->>'kind'=kind;
    if op is null then
      if record_before is null then raise exception 'AH_REG_IDENTITY';end if;
      continue;
    end if;
    record_after:=op->'after';
    if (op-array['kind','id','before','after'])<>'{}'::jsonb or op->'id' is distinct from to_jsonb(target) or jsonb_typeof(record_after) is distinct from 'object'
      or record_after->'id' is distinct from to_jsonb(target)
      or (nullif(op->'before','null'::jsonb)-'updatedAt') is distinct from (record_before-'updatedAt')
      then raise exception 'AH_CONFLICT_REGISTRATION';end if;
    if kind='fahrzeuge' and record_after->'treibstoff' is distinct from record_before->'treibstoff'
      and not (coalesce(record_after->>'treibstoff','') in ('benzin','diesel','hybrid','plug-in-hybrid','elektro','gas','wasserstoff','andere')
        or (record_before is null and record_after->>'treibstoff'='')) then raise exception 'AH_REG_FIELDS';end if;
    if (record_after-allowed-'updatedAt') is distinct from (coalesce(record_before,'{}'::jsonb)-allowed-'updatedAt')
      then raise exception 'AH_REG_FIELDS';end if;
    -- Keine verschachtelten oder übergrossen Nutzdaten in einem Textfeld.
    if exists(select from unnest(allowed) a where a not in ('id','kundeId','besitzHistory')
      and record_before->a is distinct from record_after->a and
      (jsonb_typeof(record_after->a) is distinct from 'string' or length(record_after->>a)>120
        or record_after->>a ~ '[<>[:cntrl:]]')) then raise exception 'AH_REG_FIELDS';end if;
    if kind='kunden' and record_before is null then
      if (nullif(btrim(record_after->>'firma'),'') is null and
          (nullif(btrim(record_after->>'vorname'),'') is null or nullif(btrim(record_after->>'nachname'),'') is null))
        or exists(select from jsonb_array_elements(doc->'kunden') x
          where x->>'geloescht' is distinct from 'true' and ah_documents.same_customer(record_after,x))
        then raise exception 'AH_REG_IDENTITY';end if;
    elsif kind='fahrzeuge' then
      if record_after->'kundeId' is distinct from to_jsonb(customer_id)
        or (record_before is null and (nullif(btrim(record_after->>'kennzeichen'),'') is null
          or nullif(btrim(record_after->>'marke'),'') is null))
        or (record_before->'vin' is distinct from record_after->'vin' and
          coalesce(record_after->>'vin','') !~ '^([A-HJ-NPR-Z0-9]{17})?$')
        or (record_before->'stammnummer' is distinct from record_after->'stammnummer' and
          regexp_replace(record_after->>'stammnummer','[.[:space:]]','','g') !~ '^[0-9]{9}$')
        then raise exception 'AH_REG_IDENTITY';end if;
      if record_before is not null then
        if record_before->'kundeId' is distinct from record_after->'kundeId' then
          if jsonb_typeof(record_after->'besitzHistory') is distinct from 'array'
            or jsonb_array_length(record_after->'besitzHistory')=0
            or coalesce(record_after->>'fahrerName','')<>'' or coalesce(record_after->>'fahrerMobile','')<>''
            then raise exception 'AH_REG_IDENTITY';end if;
        elsif record_before->'besitzHistory' is distinct from record_after->'besitzHistory'
          or record_before->'fahrerName' is distinct from record_after->'fahrerName'
          or record_before->'fahrerMobile' is distinct from record_after->'fahrerMobile'
          then raise exception 'AH_REG_FIELDS';end if;
      end if;
    end if;
  end loop;

  if ops='[]'::jsonb then snap:=public._ah_snapshot(g);
  else snap:=ah_core.ah_workshop_patch(ops,gen_random_uuid());end if;
  select x into f from jsonb_array_elements(snap->'data'->'fahrzeuge') x where x->>'id'=vehicle_id::text;
  select x into k from jsonb_array_elements(snap->'data'->'kunden') x where x->>'id'=customer_id::text;
  frame:=nullif(regexp_replace(upper(f->>'vin'),'[[:space:]]','','g'),'');
  serial:=nullif(regexp_replace(f->>'stammnummer','[.[:space:]]','','g'),'');
  if k is null or f->>'kundeId' is distinct from customer_id::text or k->>'geloescht'='true' or k->>'status'='inaktiv'
    or ah_vehicles.identity_valid(g,vehicle_id) is not true
    or (coalesce(btrim(old_vehicle->>'vin'),'')<>'' and
        regexp_replace(upper(old_vehicle->>'vin'),'[[:space:]]','','g') is distinct from frame)
    or (coalesce(btrim(old_vehicle->>'stammnummer'),'')<>'' and
        regexp_replace(old_vehicle->>'stammnummer','[.[:space:]]','','g') is distinct from serial)
    or (serial is not null and exists(select from jsonb_array_elements(snap->'data'->'fahrzeuge') x
        where x->>'id'<>vehicle_id::text and x->>'geloescht' is distinct from 'true' and
        regexp_replace(x->>'stammnummer','[.[:space:]]','','g')=serial))
    then raise exception 'AH_REG_IDENTITY';end if;
  if content is not null then
    insert into ah_documents.archive(garage,vehicle,vehicle_created,vin,stamm,actor,request,mime,body)
      values(g,vehicle_id,f->>'createdAt',frame,serial,u,r,d->>'mime',content) returning id into file_id;
  end if;
  return jsonb_build_object('snapshot',snap,'id',file_id);
end $$;

create function ah_documents.registration(p_garage text,p_actor uuid,p_action text,p_data jsonb,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ctx jsonb:=public._ah_context(); fid bigint; f jsonb; result jsonb; file_id uuid;
begin
  if (ctx->>'admin')::boolean is not true or p_actor is distinct from auth.uid()
    or p_garage is distinct from ctx->>'garage'
    or not exists(select from public.profile where id=p_actor and aktiv is true and rolle='admin')
    then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'AH_REG_ARGUMENTS';end if;
  if p_action in ('start','poll','send','cancel') then
    return ah_documents.transfer(p_garage,p_actor,p_action,p_data);
  elsif p_action='save' then
    return ah_documents.save(p_garage,p_actor,p_data,p_request_id);
  elsif p_action in ('list','read') then
    fid:=(p_data->>'vehicle')::bigint;
    if p_action='read' then
      file_id:=(p_data->>'id')::uuid;
      if file_id is null then raise exception 'AH_REG_ARGUMENTS';end if;
    end if;
    -- Ein Halterwechsel ändert die Fahrzeugakte nicht. Bei wiederverwendeter
    -- ID oder inzwischen geänderter Fahrzeugidentität keine alten Bilder ausliefern.
    select jsonb_agg(x)->0 into f from public.ah_workshops w,lateral jsonb_array_elements(w.document->'fahrzeuge') x
      where w.garage_id=p_garage and x->>'id'=fid::text having count(*)=1;
    if f is null or f->>'geloescht'='true' then raise exception 'AH_REG_IDENTITY';end if;
    select case when file_id is null then
      jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('id',a.id,'created',a.created,'mime',a.mime,
        'size',octet_length(a.body)) order by a.created desc,a.id),'[]'::jsonb))
      else (jsonb_agg(jsonb_build_object('mime',a.mime,'body',replace(encode(a.body,'base64'),chr(10),''))) filter(where file_id is not null))->0 end
      into result from ah_documents.archive a
      where a.garage=p_garage and a.vehicle=fid and (file_id is null or a.id=file_id)
        and a.vehicle_created is not distinct from f->>'createdAt'
        and (a.vin is null or a.vin=regexp_replace(upper(f->>'vin'),'[[:space:]]','','g'))
        and (a.stamm is null or a.stamm=regexp_replace(f->>'stammnummer','[.[:space:]]','','g'));
    if result is null then raise exception 'AH_REG_MISSING';end if;
    return result;
  end if;
  raise exception 'AH_REG_ARGUMENTS';
end $$;

create function public.ah_registration(p_garage text,p_actor uuid,p_action text,p_data jsonb default '{}',p_request_id uuid default null)
returns jsonb language sql security invoker set search_path='' as $$
  select ah_documents.registration(p_garage,p_actor,p_action,p_data,p_request_id)
$$;
revoke all on all functions in schema ah_documents from public,anon,authenticated;
revoke all on function public.ah_registration(text,uuid,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function ah_documents.registration(text,uuid,text,jsonb,uuid),
  public.ah_registration(text,uuid,text,jsonb,uuid) to authenticated;

do $dispatcher$
declare def text:=pg_get_functiondef('public.ah_operation_rpc(text,uuid,text,jsonb)'::regprocedure);
  needle text:=$n$    when 'ah_quote_followups' then$n$;
begin
  if strpos(def,needle)=0 then raise exception 'AH_REG_DISPATCHER_REVIEW';end if;
  execute replace(def,needle,$r$    when 'ah_registration' then
      if p_args-array['p_garage','p_actor','p_action','p_data','p_request_id']<>'{}'::jsonb
         or not p_args ?& array['p_garage','p_actor','p_action'] then raise exception 'AH_OPERATION_ARGUMENTS';end if;
      answer:=public.ah_registration(p_args->>'p_garage',(p_args->>'p_actor')::uuid,p_args->>'p_action',
        coalesce(p_args->'p_data','{}'),(p_args->>'p_request_id')::uuid);
    when 'ah_quote_followups' then$r$);
end $dispatcher$;

-- Lokale Prüfdatenbanken laufen ohne pg_cron. In der Garage werden auch
-- abgebrochene Übergaben ohne weitere Benutzeraktion automatisch entfernt.
do $expiry$
begin
  if exists(select from pg_extension where extname='pg_cron') then
    perform cron.schedule('autohelfer-registration-expiry','* * * * *',
      'delete from ah_documents.transfers where expires <= now();');
  end if;
end $expiry$;
notify pgrst,'reload schema';
commit;
