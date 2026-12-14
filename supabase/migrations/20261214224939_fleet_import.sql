begin;
-- Einmalige Übernahme aus einer Kundendatei mit einer Zeile je Fahrzeug.
-- Bestehende Werkstattbestände werden weder ersetzt noch zusammengeführt.
create function ah_billing.fleet_import(p_rows jsonb,p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c jsonb:=public._ah_context();g text:=c->>'garage';d jsonb;ks bigint;fs bigint;people jsonb;cars jsonb;
begin
 if (c->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 10000 or octet_length(p_rows::text)>10000000
 then raise exception 'AH_FLEET_INVALID';end if;
 perform pg_advisory_xact_lock(hashtextextended(g,0));
 select document into d from public.ah_workshops where garage_id=g for update;
 if d is null then raise exception 'AH_IMPORT_REQUIRED';end if;
 if public._ah_request(g,p_request,jsonb_build_object('action','fleet','digest',encode(sha256(convert_to(p_rows::text,'UTF8')),'hex')))
 then return public._ah_snapshot(g);end if;
 if d->'kunden' is distinct from '[]'::jsonb or d->'fahrzeuge' is distinct from '[]'::jsonb or d->'auftraege' is distinct from '[]'::jsonb
   or exists(select 1 from ah_billing.bills where garage=g) then raise exception 'AH_FLEET_NOT_EMPTY';end if;
 if exists(select 1 from jsonb_array_elements(p_rows) x where jsonb_typeof(x) is distinct from 'object'
   or coalesce(x->>'kid','') !~ '^[A-Za-z0-9_.-]{1,64}$' or coalesce(x->>'id','') !~ '^[A-Za-z0-9_.-]{1,64}$'
   or trim(coalesce(x->>'firma','')||coalesce(x->>'nachname',''))='' or btrim(coalesce(x->>'marke',''))=''
   or coalesce(x->>'km','0')!~'^[0-9]{1,8}$' or coalesce(x->>'vin','')!~'^([A-HJ-NPR-Z0-9]{17})?$'
   or exists(select 1 from jsonb_each(x) a where (jsonb_typeof(a.value)<>'string' and a.key<>'km') or length(a.value::text)>330
    or a.key not in ('kid','id','vorname','nachname','firma','strasse','plz','ort','email','telefon','mobile','marke','modell','kennzeichen','vin','erstzulassung','km')))
 then raise exception 'AH_FLEET_INVALID';end if;
 if exists(select 1 from jsonb_array_elements(p_rows) r group by r->>'id' having count(*)>1)
   or exists(select 1 from jsonb_array_elements(p_rows) r where coalesce(r->>'vin','')<>'' group by r->>'vin' having count(*)>1)
   or exists(select 1 from jsonb_array_elements(p_rows) r group by r->>'kid' having
     count(distinct (r-array['id','marke','modell','kennzeichen','vin','erstzulassung','km']))>1)
 then raise exception 'AH_FLEET_CONFLICT';end if;
 ks:=coalesce((d#>>'{_c,k}')::bigint,0);fs:=coalesce((d#>>'{_c,f}')::bigint,0);
 with raw as (select x.row,x.n from jsonb_array_elements(p_rows) with ordinality as x(row,n)),
 customers as (
   select distinct on (row->>'kid') row->>'kid' as kid,row-array['kid','id','marke','modell','kennzeichen','vin','erstzulassung','km'] as person,n
   from raw order by row->>'kid',n
 ), ids as (select kid,person,ks+row_number() over(order by n) as k from customers)
 select (select jsonb_agg('{"vorname":"","nachname":"","firma":"","telefon":"","mobile":"","email":"","strasse":"","plz":"","ort":""}'::jsonb||person||jsonb_build_object('id',k,'importNr',kid,'createdAt',now(),'updatedAt',now(),
      'kundenArt',case when coalesce(person->>'firma','')<>'' then 'firma' else 'privat' end) order by k) from ids),
   (select jsonb_agg('{"kennzeichen":"","vin":"","modell":"","erstzulassung":""}'::jsonb||(r.row-array['kid','id','vorname','nachname','firma','strasse','plz','ort','email','telefon','mobile'])||
     jsonb_build_object('id',fs+r.n,'importNr',r.row->>'id','kundeId',i.k,'status','aktiv','createdAt',now(),'updatedAt',now())
     order by r.n) from raw r join ids i on r.row->>'kid'=i.kid) into people,cars;
 d:=jsonb_set(jsonb_set(d,'{kunden}',people),'{fahrzeuge}',cars);
 d:=jsonb_set(jsonb_set(d,'{_c,k}',to_jsonb(ks+jsonb_array_length(people))),'{_c,f}',to_jsonb(fs+jsonb_array_length(cars)));
 update public.ah_workshops set document=d,revision=revision+1,updated_at=clock_timestamp(),updated_by=auth.uid() where garage_id=g;
 return public._ah_snapshot(g);
end $$;
create function public.ah_fleet_import(p_rows jsonb,p_request uuid) returns jsonb
 language sql security invoker set search_path='' as $$select ah_billing.fleet_import(p_rows,p_request)$$;
revoke execute on function public.ah_fleet_import(jsonb,uuid),ah_billing.fleet_import(jsonb,uuid) from public,anon,authenticated;
grant execute on function public.ah_fleet_import(jsonb,uuid),ah_billing.fleet_import(jsonb,uuid) to authenticated;
commit;
