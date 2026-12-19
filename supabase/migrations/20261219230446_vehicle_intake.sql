begin;
-- Bilder, Unterschrift und Kostendach werden nur für den einzelnen Auftrag geladen.
-- Die Werkstatt erhält den Eingang und die für die Arbeit relevanten Hinweise.
create table ah_core.vehicle_intake (
  garage text not null references public.ah_workshops(garage_id),
  job bigint not null,
  request uuid not null,
  actor uuid not null,
  created timestamptz not null,
  operator_name text not null,
  protocol jsonb not null,
  primary key(garage,job),
  unique(garage,request)
);
alter table ah_core.vehicle_intake enable row level security;
revoke all on table ah_core.vehicle_intake from public,anon,authenticated;

create function ah_core.ah_vehicle_intake(p_job bigint,p_data jsonb,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  ctx jsonb:=public._ah_context(); g text:=ctx->>'garage';
  d jsonb; a jsonb; pos int; k jsonb; f jsonb; basis jsonb;
  old ah_core.vehicle_intake; t timestamptz; pic jsonb; mark jsonb; marks int:=0;
  sides text[]:='{}'; media text; summary jsonb;
begin
  if auth.uid() is null or (ctx->>'admin')::boolean is not true then
    raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';
  end if;
  if p_job is null or p_job<1 or coalesce(octet_length(p_data::text),0)>4200000 then
    raise exception 'AH_INTAKE_INVALID';
  end if;
  if p_data is not null then
    if p_request is null then raise exception 'AH_REQUEST_ID_REQUIRED'; end if;
    perform pg_advisory_xact_lock(hashtextextended(g,0));
    select document into d from public.ah_workshops where garage_id=g for update;
  else
    select document into d from public.ah_workshops where garage_id=g;
  end if;
  select value,ordinality-1 into a,pos from jsonb_array_elements(d->'auftraege') with ordinality where value->>'id'=p_job::text;
  if a is null or a->>'geloescht'='true' or a->>'auftragstyp'='intern' or a->>'typ'='intern'
    or nullif(a->>'schnellinfo','') is not null then raise exception 'AH_INTAKE_ORDER'; end if;
  select value into k from jsonb_array_elements(d->'kunden') where value->>'id'=a->>'kundeId';
  select value into f from jsonb_array_elements(d->'fahrzeuge') where value->>'id'=a->>'fahrzeugId';
  if k is null or f is null or f->>'kundeId' is distinct from k->>'id'
    or k->>'geloescht'='true' or f->>'geloescht'='true' then raise exception 'AH_INTAKE_OWNER'; end if;
  basis:=jsonb_build_object('job',p_job,'kid',k->'id','fid',f->'id',
    'terms','Ich bestätige die Angaben zur Fahrzeugannahme und zum Kostendach. Zusätzliche Arbeiten nur nach Rücksprache.',
    'name',coalesce(nullif(btrim(k->>'firma'),''),btrim(concat_ws(' ',k->>'vorname',k->>'nachname'))),
    'vehicle',btrim(concat_ws(' ',f->>'marke',f->>'modell',f->>'typ')),'plate',f->>'kennzeichen','vin',f->>'vin',
    'day',a->>'datum','time',a->>'ankunft','status',a->>'status','arrival',a->>'eingetroffenAm',
    'km',a->>'kmEingang','work',a->>'beschreibung',
    'items',(select coalesce(jsonb_agg(x->>'beschreibung' order by n),'[]'::jsonb) from
      jsonb_array_elements(case when jsonb_typeof(a->'positionen')='array' then a->'positionen' else '[]' end)
      with ordinality u(x,n) where x->>'typ'='arbeit' and nullif(btrim(x->>'beschreibung'),'') is not null));
  select * into old from ah_core.vehicle_intake where garage=g and job=p_job;
  if found then
    if old.protocol#>'{basis,kid}' is distinct from k->'id' or old.protocol#>'{basis,fid}' is distinct from f->'id'
      or (nullif(old.protocol#>>'{basis,vin}','') is not null and nullif(f->>'vin','') is not null
        and old.protocol#>>'{basis,vin}'<>f->>'vin') then raise exception 'AH_INTAKE_OWNER'; end if;
    if p_data is null then
      return jsonb_build_object('basis',basis,'protocol',old.protocol||jsonb_build_object('at',old.created,'by',old.operator_name));
    end if;
    if old.request=p_request and old.actor=auth.uid() and old.protocol=p_data then
      return jsonb_build_object('snapshot',public._ah_snapshot(g),'at',old.created,'by',old.operator_name);
    end if;
    raise exception 'AH_INTAKE_EXISTS';
  end if;
  if coalesce(a->>'status','') not in ('geplant','offen','in_arbeit') or nullif(a->>'abgeholtAm','') is not null
    or k->>'status'='inaktiv' or f->>'status'='inaktiv' then raise exception 'AH_ORDER_CLOSED'; end if;
  if p_data is null then return jsonb_build_object('basis',basis,'protocol',null); end if;
  if p_data->'basis' is distinct from basis then raise exception 'AH_INTAKE_CHANGED'; end if;
  if jsonb_typeof(p_data)<>'object' or p_data-array['basis','km','wishes','limitCents','condition','notes','photos','signature']<>'{}'
    or jsonb_typeof(p_data->'km') is distinct from 'string' or (p_data->>'km')!~ '^(0|[1-9][0-9]{0,6})$'
    or jsonb_typeof(p_data->'wishes') is distinct from 'string' or length(p_data->>'wishes')>2000
    or jsonb_typeof(p_data->'notes') is distinct from 'string' or length(p_data->>'notes')>1500
    or not (p_data?'limitCents') or (p_data->'limitCents'<>'null'::jsonb and
      (jsonb_typeof(p_data->'limitCents')<>'number' or (p_data->>'limitCents')!~ '^[0-9]{1,8}$'))
    or coalesce(p_data->>'condition','') not in ('damage','clear','unchecked')
    or jsonb_typeof(p_data->'photos') is distinct from 'array' or jsonb_array_length(p_data->'photos')>8
    then raise exception 'AH_INTAKE_INVALID'; end if;
  media:=p_data->>'signature';
  if media is null or length(media) not between 100 and 200000 or media!~ '^data:image/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$'
    or octet_length(decode(substr(media,23),'base64'))<60 then raise exception 'AH_INTAKE_SIGNATURE'; end if;
  for pic in select value from jsonb_array_elements(p_data->'photos') loop
    media:=pic->>'src';
    if jsonb_typeof(pic)<>'object' or pic-array['side','src','marks']<>'{}'
      or coalesce(pic->>'side','') not in ('front','right','rear','left','detail')
      or (pic->>'side'<>'detail' and pic->>'side'=any(sides))
      or (pic->>'side'='detail' and cardinality(array_positions(sides,'detail'))>=4)
      or media is null or length(media) not between 120 and 600000
      or media!~ '^data:image/jpeg;base64,/9j/[A-Za-z0-9+/]+=*$'
      or octet_length(decode(substr(media,24),'base64'))<70
      or jsonb_typeof(pic->'marks') is distinct from 'array' or jsonb_array_length(pic->'marks')>12
      then raise exception 'AH_INTAKE_PHOTO'; end if;
    sides:=array_append(sides,pic->>'side');
    for mark in select value from jsonb_array_elements(pic->'marks') loop
      if jsonb_typeof(mark)<>'object' or mark-array['x','y','text']<>'{}'
        or jsonb_typeof(mark->'x') is distinct from 'number' or jsonb_typeof(mark->'y') is distinct from 'number'
        or (mark->>'x')!~ '^[0-9]{1,4}$' or (mark->>'y')!~ '^[0-9]{1,4}$'
        or (mark->>'x')::int>1000 or (mark->>'y')::int>1000
        or jsonb_typeof(mark->'text') is distinct from 'string' or length(mark->>'text')>180
        then raise exception 'AH_INTAKE_MARK'; end if;
      marks:=marks+1;
    end loop;
  end loop;
  if (p_data->>'condition'='damage' and marks=0 and btrim(p_data->>'notes')='')
    or (p_data->>'condition'<>'damage' and marks>0) then raise exception 'AH_INTAKE_DAMAGE'; end if;
  t:=clock_timestamp();
  insert into ah_core.vehicle_intake(garage,job,request,actor,created,operator_name,protocol)
    values(g,p_job,p_request,auth.uid(),t,ctx->>'name',p_data);
  summary:=jsonb_build_object('job',p_job,'kid',k->'id','fid',f->'id','at',t,'wishes',p_data->>'wishes',
    'notes',p_data->>'notes','condition',p_data->>'condition','count',jsonb_array_length(p_data->'photos'),
    'hasLimit',p_data->'limitCents'<>'null'::jsonb);
  a:=a||jsonb_build_object('kmEingang',p_data->>'km','fahrzeugannahme',summary,'updatedAt',t);
  if nullif(a->>'eingetroffenAm','') is null then a:=a||jsonb_build_object('eingetroffenAm',t); end if;
  update public.ah_workshops set document=jsonb_set(d,array['auftraege',pos::text],a),
    revision=revision+1,updated_at=t,updated_by=auth.uid() where garage_id=g;
  return jsonb_build_object('snapshot',public._ah_snapshot(g),'at',t,'by',ctx->>'name');
end $$;

create function public.ah_vehicle_intake(p_job bigint,p_data jsonb default null,p_request uuid default null)
returns jsonb language sql security invoker set search_path='' as $$
  select ah_core.ah_vehicle_intake(p_job,p_data,p_request)
$$;
revoke all on function public.ah_vehicle_intake(bigint,jsonb,uuid),ah_core.ah_vehicle_intake(bigint,jsonb,uuid)
  from public,anon,authenticated;
grant execute on function public.ah_vehicle_intake(bigint,jsonb,uuid),ah_core.ah_vehicle_intake(bigint,jsonb,uuid)
  to authenticated;
notify pgrst,'reload schema';
commit;
