-- Gespeicherte Regeln sind keine Kontaktfreigabe. Nur lokale Fachlogik, kein Versand.
begin;
create table ah_contacts.campaign_targets(
 proposal uuid primary key references ah_contacts.proposals(id),garage text not null references public.ah_workshops(garage_id),
 group_key text,group_rev integer,source jsonb not null default '{}',vehicle_ids jsonb not null,cases jsonb not null,review_basis jsonb not null,
 actor uuid not null,created timestamptz not null default clock_timestamp()
);
alter table ah_contacts.campaign_targets enable row level security;
revoke all on ah_contacts.campaign_targets from public,anon,authenticated;
create function ah_contacts.campaign_fields() returns jsonb language sql immutable set search_path='' as $$
 select jsonb_agg(jsonb_build_object('field',f,'type',t,'ops',case t when 'text' then '["eq","ne","in","contains","is_unknown"]'::jsonb
 when 'date' then '["eq","ne","gte","lte","between","within_days","older_months","is_unknown"]'::jsonb
 when 'number' then '["eq","ne","gte","lte","between","is_unknown"]'::jsonb else '["eq","ne","is_unknown"]'::jsonb end) order by f)
 from (values
 ('customer.city','text'),('customer.postcode','text'),('customer.language','text'),('customer.channel','text'),
 ('customer.lastContact','date'),('customer.lastVisit','date'),('customer.revenueCHF','number'),('customer.visits','number'),('customer.bookedWork','boolean'),
 ('vehicle.brand','text'),('vehicle.model','text'),('vehicle.ageYears','number'),('vehicle.km','number'),('vehicle.purchasedOn','date'),('vehicle.soldOn','date'),
 ('vehicle.soldByUs','boolean'),('vehicle.warrantyUntil','date'),('vehicle.openBenefits','number'),('vehicle.serviceDue','date'),('vehicle.mfkDue','date'),('vehicle.lastTopicContact','date'),('vehicle.topicContacted','boolean'),
 ('vehicle.bookedWork','boolean'),('vehicle.bookedService','boolean'),('vehicle.bookedMfk','boolean'),('vehicle.bookedWheels','boolean'),
 ('set.stored','boolean'),('set.season','text'),('set.condition','text'),('set.replacementNeed','boolean')) x(f,t)
$$;
create function ah_contacts.campaign_group_valid(v jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare c jsonb;f jsonb;b text;t text;op text;value jsonb;catalog jsonb:=ah_contacts.campaign_fields();n integer:=0;
begin
 if jsonb_typeof(v) is distinct from 'object' or v-array['version','name','purpose','topic','rules','sort','archived']<>'{}' or v->'version' is distinct from '1'::jsonb or
 jsonb_typeof(v->'name') is distinct from 'string' or coalesce(length(btrim(v->>'name')),0) not between 1 and 80 or coalesce(v->>'purpose','') not in ('marketing','appointment_invite') or
 coalesce(v->>'topic','') not in ('campaign','warranty_expiry','reactivation','service','mfk','wheels') or
 v->>'purpose'='marketing' and v->>'topic' not in ('campaign','warranty_expiry','reactivation') or
 v->>'purpose'='appointment_invite' and v->>'topic' not in ('service','mfk','wheels') or
 v ? 'archived' and jsonb_typeof(v->'archived')<>'boolean' or jsonb_typeof(v->'rules') is distinct from 'object' or
 not (v->'rules') ?& array['all','any','exclude'] or (v->'rules')-array['all','any','exclude']<>'{}' or
 jsonb_typeof(v->'sort') is distinct from 'object' or (v->'sort')-array['field','dir']<>'{}' or coalesce(v#>>'{sort,dir}','') not in ('asc','desc') or
 not (coalesce(v#>>'{sort,field}','')='customer.name' or exists(select from jsonb_array_elements(catalog) x where x->>'field'=v#>>'{sort,field}')) then return false;end if;
 foreach b in array array['all','any','exclude'] loop
  if jsonb_typeof(v->'rules'->b) is distinct from 'array' then return false;end if;
  for c in select * from jsonb_array_elements(v->'rules'->b) loop
   n:=n+1;if n>40 or jsonb_typeof(c) is distinct from 'object' or c-array['field','op','value']<>'{}' then return false;end if;
   select x into f from jsonb_array_elements(catalog) x where x->>'field'=c->>'field';t:=f->>'type';op:=c->>'op';value:=c->'value';
   if f is null or op is null or not (f->'ops') ? op then return false;end if;
   if op='is_unknown' then if c ? 'value' then return false;end if;continue;end if;
   if value is null or value='null'::jsonb then return false;end if;
   if op in ('within_days','older_months') then
    if jsonb_typeof(value)<>'number' or value::text!~'^[0-9]{1,4}$' or value::integer>(case when op='within_days' then 3650 else 1200 end) or op='older_months' and value::integer<1 then return false;end if;
   elsif op in ('in','between') then
    if jsonb_typeof(value)<>'array' or jsonb_array_length(value)<1 or jsonb_array_length(value)>30 or op='between' and jsonb_array_length(value)<>2 then return false;end if;
    if exists(select from jsonb_array_elements(value) x where case t when 'text' then jsonb_typeof(x)<>'string' or length(x#>>'{}')>120 when 'number' then jsonb_typeof(x)<>'number' else ah_contacts.date_value(x#>>'{}') is null end) then return false;end if;
    if op='between' and (t='number' and (value->>0)::numeric>(value->>1)::numeric or t='date' and value->>0>value->>1) then return false;end if;
   elsif t='text' then if jsonb_typeof(value)<>'string' or length(value#>>'{}')>120 then return false;end if;
   elsif t='number' then if jsonb_typeof(value)<>'number' or abs(value::numeric)>100000000000 then return false;end if;
   elsif t='date' then if ah_contacts.date_value(value#>>'{}') is null then return false;end if;
   elsif jsonb_typeof(value)<>'boolean' then return false;end if;
  end loop;
 end loop;return true;
exception when others then return false;
end $$;
-- Der bisherige Prüfer bleibt intern unverändert; die neue Ebene bindet nur Kampagnenfälle.
alter function ah_contacts.evaluate(text,jsonb,uuid) rename to evaluate_before_campaign;
revoke all on function ah_contacts.evaluate_before_campaign(text,jsonb,uuid) from public,anon,authenticated;
create function ah_contacts.campaign_row(g text,group_row public.ah_sales,kid bigint,ch text,ignored uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare doc jsonb;k jsonb;f jsonb;r jsonb;stock jsonb;facts jsonb;basis_facts jsonb;match_value boolean;set_filter boolean;unknown_count integer:=0;
 vehicles jsonb:='[]';ids jsonb:='[]';cases jsonb:='[]';proofs jsonb:='[]';bases jsonb:='[]';item jsonb;candidate jsonb;e jsonb;due ah_contacts.dues;
 eligible boolean:=true;have_match boolean:=false;why text:='';name text;lang text;tone text;garage_name text;cars text;plates text;
 day date:=(clock_timestamp() at time zone 'Europe/Zurich')::date;
begin
 if not ah_contacts.campaign_group_valid(group_row.data) or group_row.data->'archived'='true' then raise exception 'AH_CAMPAIGN_GROUP';end if;
 select document into doc from public.ah_workshops where garage_id=g;
 if jsonb_typeof(doc->'auftraege') is distinct from 'array' or jsonb_typeof(doc->'fahrzeuge') is distinct from 'array' or jsonb_typeof(doc->'kunden') is distinct from 'array' then raise exception 'AH_CONTACT_CALENDAR';end if;
 select x into k from jsonb_array_elements(doc->'kunden') x where x->>'id'=kid::text and x->>'geloescht' is distinct from 'true' and x->>'status' is distinct from 'inaktiv';
 if k is null then return null;end if;
 set_filter:=exists(select from jsonb_array_elements((group_row.data#>'{rules,all}')||(group_row.data#>'{rules,any}')||(group_row.data#>'{rules,exclude}')) x where x->>'field' like 'set.%');
 select content->'rows' into stock from ah_core.resources where garage=g and area='tires';
 for f in select x from jsonb_array_elements(coalesce((select jsonb_agg(x order by (x->>'id')::bigint) from jsonb_array_elements(doc->'fahrzeuge') x where x->>'kundeId'=kid::text and x->>'geloescht' is distinct from 'true' and x->>'status' is distinct from 'inaktiv'),'[null]'::jsonb)) x loop
  if f='null'::jsonb then f:=null;end if;
  for r in select x from jsonb_array_elements(case when set_filter then coalesce((select jsonb_agg(x order by (x->>'id')::bigint) from jsonb_array_elements(coalesce(stock,'[]')) x where x->>'kundeId'=kid::text and x->'fahrzeugId'=f->'id' and x->>'geloescht' is distinct from 'true' and x->>'status' is distinct from 'inaktiv' and (nullif(x->>'vin','') is null or upper(x->>'vin')=upper(f->>'vin'))),'[null]'::jsonb) else '[null]'::jsonb end) x loop
   if r='null'::jsonb then r:=null;end if;
   facts:=ah_contacts.campaign_facts(g,doc,k,f,r,ch,group_row.data->>'topic');match_value:=ah_contacts.campaign_match(facts,group_row.data->'rules',day);
   if match_value is null then unknown_count:=unknown_count+1;continue;elsif not match_value then continue;end if;
   have_match:=true;
   if f is not null and not ids @> jsonb_build_array(f->'id') then
    ids:=ids||jsonb_build_array(f->'id');vehicles:=vehicles||jsonb_build_array(jsonb_build_object('id',f->'id','plate',f->'kennzeichen','brand',f->'marke','model',f->'modell','facts',facts));
   end if;
   select coalesce(jsonb_object_agg(key,value),'{}') into basis_facts from jsonb_each(facts) where key=group_row.data#>>'{sort,field}' or exists(select from jsonb_array_elements((group_row.data#>'{rules,all}')||(group_row.data#>'{rules,any}')||(group_row.data#>'{rules,exclude}')) c where c->>'field'=key);
   bases:=bases||jsonb_build_array(jsonb_build_object('vehicle',f->'id','setId',r->'id','ownerRev',(select owner_rev from ah_vehicles.heads where garage=g and vehicle=(f->>'id')::bigint),
    'ownerBasis',jsonb_build_object('id',f->'id','customer',f->'kundeId','vin',f->'vin','history',case when jsonb_typeof(f->'besitzHistory')='array' then (select jsonb_agg(jsonb_build_object('customer',x->'kundeId','from',x->'von','until',x->'bis')) from jsonb_array_elements(f->'besitzHistory') x) end),'facts',basis_facts));
   candidate:=jsonb_strip_nulls(jsonb_build_object('vehicle',f->'id','topic',group_row.data->>'topic','setId',r->'id'));
   if group_row.data->>'purpose'='appointment_invite' then
    select * into due from ah_contacts.dues d where d.garage=g and d.customer=kid and d.vehicle=(f->>'id')::bigint and d.topic=group_row.data->>'topic' and d.set_key=coalesce((r->>'id')::bigint,0);
    candidate:=candidate||jsonb_strip_nulls(jsonb_build_object('dueId',due.id,'due',due.due_date));
   end if;
   cases:=cases||jsonb_build_array(candidate);
   item:=candidate||jsonb_build_object('purpose',group_row.data->>'purpose','customer',kid,'channel',ch,'text','Geprüfter Kampagnenentwurf','subject','Kampagne','language','de');
   e:=ah_contacts.evaluate_before_campaign(g,item,ignored);
   if group_row.data->>'purpose'='appointment_invite' and exists(select from ah_vehicles.events h where h.garage=g and h.vehicle=(f->>'id')::bigint and h.action='owner_changed' and h.at>due.changed) then e:=e||jsonb_build_object('eligible',false,'reason','Fälligkeit nach Halter- oder Identitätsänderung erneut prüfen');end if;
   if e->'eligible' is distinct from 'true'::jsonb then eligible:=false;if why='' then why:=e->>'reason';end if;end if;
   proofs:=proofs||jsonb_build_array(jsonb_build_object('permission',e->'basis'->'permission','destination',e->>'destination','lastContact',e->'basis'->'lastContact','settings',e->'basis'->'settings','reason',e->>'reason'));
  end loop;
 end loop;
 if not have_match and unknown_count=0 then return null;end if;
 if not have_match then eligible:=false;why:='Filterwerte unbekannt: Angaben zuerst prüfen';end if;
 select data->>'messageLang',data->>'tone' into lang,tone from public.ah_sales where garage_id=g and key='a:'||kid;
 name:=coalesce(nullif(btrim(k->>'firma'),''),nullif(btrim(concat_ws(' ',k->>'vorname',k->>'nachname')),''));
 if name is null then eligible:=false;if why='' then why:='Anrede und Name fehlen';end if;end if;
 if coalesce(lang,'') not in ('de','fr','it') then lang:=null;eligible:=false;if why='' then why:='Kundensprache prüfen';end if;end if;
 select string_agg(concat_ws(' ',x->>'brand',x->>'model'),' / '),string_agg(x->>'plate',' / ') into cars,plates from jsonb_array_elements(vehicles) x;
 select data#>>'{g,name}' into garage_name from ah_core.garage_settings where garage=g;
 return jsonb_build_object('customer',kid,'name',coalesce(name,''),'vehicleIds',ids,'cases',cases,'vehicles',vehicles,'channel',ch,
 'destination',ah_contacts.destination(k,ch),'language',lang,'tone',case when tone='du' then 'du' else 'sie' end,'eligible',eligible,'matched',have_match,'unknownFacts',unknown_count,'reason',case when why='' then 'Auswahl und persönlichen Text prüfen' else why end,
 'tokens',jsonb_build_object('Name',name,'Vorname',k->>'vorname','Fahrzeug',cars,'Fahrzeuge',cars,'Kontrollschild',plates,'Garage',garage_name,'Anrede',case lang when 'fr' then case when tone='du' then 'Bonjour '||coalesce(k->>'vorname',name) else 'Bonjour '||name end when 'it' then 'Buongiorno '||name else case when tone='du' then 'Hallo '||coalesce(k->>'vorname',name) else 'Grüezi '||name end end),
 'reviewBasis',jsonb_build_object('group',jsonb_build_object('key',group_row.key,'rev',group_row.rev,'purpose',group_row.data->>'purpose','topic',group_row.data->>'topic'),
 'customer',jsonb_build_array(k->'id',k->'vorname',k->'nachname',k->'firma',k->'mobile',k->'email',k->'status',k->'geloescht',lang,tone),'vehicles',bases,'cases',cases,'permissions',proofs,'eligible',eligible,'reason',why));
end $$;
create function ah_contacts.evaluate(g text,p jsonb,ignored uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare m ah_contacts.campaign_targets;s public.ah_sales;row_value jsonb;e jsonb;c jsonb;basis jsonb:='[]';why text:='';primary_e jsonb;
begin
 if not p ? 'campaign' then
  if exists(select from ah_contacts.campaign_targets where proposal=ignored) then return jsonb_build_object('eligible',false,'classification','review','reason','Kampagnenzuordnung fehlt','basis',jsonb_build_object('campaignMissing',true));end if;
  return ah_contacts.evaluate_before_campaign(g,p,ignored);
 end if;
 select * into m from ah_contacts.campaign_targets where garage=g and proposal=ignored;
 if m.proposal is not null and m.group_key is null then
  row_value:=ah_contacts.campaign_single_row(g,m.source,(p->>'customer')::bigint,(p->>'vehicle')::bigint,p->>'channel',ignored);
  e:=ah_contacts.evaluate_before_campaign(g,p-'campaign',ignored);
  if p->'campaign' is distinct from jsonb_build_object('single',m.proposal) or row_value->'eligible' is distinct from 'true'::jsonb or row_value->'reviewBasis' is distinct from m.review_basis then
   return e||jsonb_build_object('eligible',false,'classification','review','reason','Quelle, Empfänger oder Anlass geändert: Entwurf neu prüfen','basis',(e->'basis')||jsonb_build_object('single',row_value->'reviewBasis','payload',p));
  end if;
  return e||jsonb_build_object('basis',(e->'basis')||jsonb_build_object('single',row_value->'reviewBasis','payload',p));
 end if;
 select * into s from public.ah_sales where garage_id=g and key=m.group_key;
 if m.proposal is null or s.key is null or s.rev<>m.group_rev or s.data->'archived'='true' or not ah_contacts.campaign_group_valid(s.data) or
  p->'campaign' is distinct from jsonb_build_object('key',m.group_key,'rev',m.group_rev) or p->>'purpose' is distinct from s.data->>'purpose' or p->>'topic' is distinct from s.data->>'topic' then
  return jsonb_build_object('eligible',false,'classification','review','reason','Kampagnengruppe oder geprüfte Zuordnung geändert','basis',jsonb_build_object('campaign',p->'campaign','groupRev',s.rev,'missing',m.proposal is null));
 end if;
 row_value:=ah_contacts.campaign_row(g,s,(p->>'customer')::bigint,p->>'channel',ignored);
 if row_value is null or row_value->'eligible' is distinct from 'true'::jsonb or row_value->'reviewBasis' is distinct from m.review_basis or row_value->'vehicleIds' is distinct from m.vehicle_ids or row_value->'cases' is distinct from m.cases then why:='Zielgruppe, Fahrzeugauswahl oder Kontaktgrundlage geändert: gesamten Text neu prüfen';end if;
 for c in select * from jsonb_array_elements(m.cases) loop
  e:=ah_contacts.evaluate_before_campaign(g,(p-array['campaign','vehicle','topic','setId','dueId','due'])||c,ignored);
  if primary_e is null then primary_e:=e;end if;
  if e->'eligible' is distinct from 'true'::jsonb and why='' then why:=e->>'reason';end if;
  basis:=basis||jsonb_build_array(e->'basis');
 end loop;
 return jsonb_build_object('eligible',why='','classification',case when why='' then 'ready' else 'review' end,'reason',case when why='' then 'Zur Prüfung bereit' else why end,'destination',primary_e->>'destination',
 'basis',jsonb_build_object('customer',primary_e->'basis'->'customer','vehicle',primary_e->'basis'->'vehicle','plan',primary_e->'basis'->'plan','set',primary_e->'basis'->'set','destination',primary_e->>'destination','campaign',row_value->'reviewBasis','cases',basis,'payload',p,'reason',why));
exception when raise_exception then
 if sqlerrm<>'AH_CONTACT_CALENDAR' then raise;end if;
 return jsonb_build_object('eligible',false,'classification','review','reason','Kalender nicht verfügbar: Übergabe gesperrt','basis',jsonb_build_object('calendar',false,'payload',p));
end $$;
create function ah_contacts.campaign_condition(facts jsonb,c jsonb,day date) returns boolean language plpgsql immutable set search_path='' as $$
declare v jsonb:=facts->(c->>'field');a jsonb:=c->'value';op text:=c->>'op';t text;
begin
 if op='is_unknown' then return v is null or v='null'::jsonb;end if;
 if v is null or v='null'::jsonb then return null;end if;
 select x->>'type' into t from jsonb_array_elements(ah_contacts.campaign_fields()) x where x->>'field'=c->>'field';
 if op='eq' then return v=a;elsif op='ne' then return v<>a;elsif op='in' then return a @> jsonb_build_array(v);
 elsif op='contains' then return position(lower(a#>>'{}') in lower(v#>>'{}'))>0;
 elsif op='within_days' then return (v#>>'{}')::date between day and day+(a::integer);
 elsif op='older_months' then return (v#>>'{}')::date<=(day-make_interval(months=>a::integer))::date;
 elsif t='number' then
  return case op when 'gte' then v::numeric>=a::numeric when 'lte' then v::numeric<=a::numeric when 'between' then v::numeric between (a->>0)::numeric and (a->>1)::numeric end;
 else return case op when 'gte' then v#>>'{}'>=a#>>'{}' when 'lte' then v#>>'{}'<=a#>>'{}' when 'between' then v#>>'{}' between a->>0 and a->>1 end;end if;
end $$;
create function ah_contacts.campaign_match(facts jsonb,rules jsonb,day date) returns boolean language plpgsql immutable set search_path='' as $$
declare c jsonb;v boolean;all_value boolean:=true;any_value boolean:=false;exclude_value boolean:=false;
begin
 for c in select * from jsonb_array_elements(rules->'all') loop v:=ah_contacts.campaign_condition(facts,c,day);all_value:=all_value and v;end loop;
 if rules->'any'='[]'::jsonb then any_value:=true;else for c in select * from jsonb_array_elements(rules->'any') loop v:=ah_contacts.campaign_condition(facts,c,day);any_value:=any_value or v;end loop;end if;
 for c in select * from jsonb_array_elements(rules->'exclude') loop v:=ah_contacts.campaign_condition(facts,c,day);exclude_value:=exclude_value or v;end loop;
 return all_value and any_value and not exclude_value;
end $$;
create function ah_contacts.campaign_booked(doc jsonb,kid bigint,fid bigint,topic text,day date) returns boolean language plpgsql stable set search_path='' as $$
declare a jsonb;unknown_value boolean:=false;
begin
 if jsonb_typeof(doc->'auftraege') is distinct from 'array' then return null;end if;
 for a in select * from jsonb_array_elements(doc->'auftraege') loop
  if a->>'geloescht'='true' or a->>'auftragstyp'='intern' or a->>'typ'='intern' or coalesce(a->>'status','') not in ('geplant','offen','in_arbeit','fertig') then continue;end if;
  if a->>'kundeId' is distinct from kid::text then continue;end if;
  if fid is not null and a->>'fahrzeugId' is not null and a->>'fahrzeugId'<>fid::text then continue;end if;
  if a->>'schnellinfo' is not null or nullif(a->>'fahrzeugId','') is null or not exists(select from jsonb_array_elements(doc->'fahrzeuge') x where x->>'id'=a->>'fahrzeugId' and x->>'kundeId'=kid::text) then unknown_value:=true;continue;end if;
  if topic is not null and not ah_contacts.has_topic(a,topic) then continue;end if;
  if topic='wheels' and a ? 'reifenPlan' and not ah_core.tire_plan_shape(a->'reifenPlan') then unknown_value:=true;continue;end if;
  if a->>'status' in ('offen','in_arbeit','fertig') or ah_contacts.date_value(a->>'datum')>=day then return true;end if;
  unknown_value:=true;
 end loop;if unknown_value then return null;end if;return false;
end $$;
create function ah_contacts.campaign_facts(g text,doc jsonb,k jsonb,f jsonb,r jsonb,ch text,contact_topic text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p jsonb;d jsonb;v jsonb;h ah_vehicles.heads;t ah_vehicles.periods;day date:=(clock_timestamp() at time zone 'Europe/Zurich')::date;
 kid bigint:=(k->>'id')::bigint;fid bigint:=(f->>'id')::bigint;last_visit text;last_contact text;last_topic text;topic_contact boolean;visits integer;amount numeric;incomplete boolean;km numeric;age integer;born date;benefits integer;sold boolean;dates jsonb;
begin
 select data into p from public.ah_sales where garage_id=g and key='a:'||kid;
 select max(a->>'datum'),count(*) into last_visit,visits from jsonb_array_elements(doc->'auftraege') a where a->>'kundeId'=kid::text and a->>'geloescht' is distinct from 'true' and a->>'auftragstyp' is distinct from 'intern' and a->>'typ' is distinct from 'intern' and a->>'status' in ('erledigt','freigegeben','fakturiert') and ah_contacts.date_value(a->>'datum')<=day;
 select max(at) into last_contact from (
  select (confirmed_at at time zone 'Europe/Zurich')::date::text as at from ah_contacts.proposals where garage=g and payload->>'customer'=kid::text and confirmed_at is not null
  union all select (ah_contacts.timestamp_value(x->>'at') at time zone 'Europe/Zurich')::date::text from jsonb_array_elements(case when jsonb_typeof(p->'log')='array' then p->'log' else '[]'::jsonb end) x where ah_contacts.timestamp_value(x->>'at')<=clock_timestamp()
 ) logs;
 select coalesce(sum((body->>'subtotal')::numeric) filter(where jsonb_typeof(body->'subtotal')='number'),0),coalesce(bool_or(jsonb_typeof(body->'subtotal') is distinct from 'number'),false) into amount,incomplete from ah_billing.bills b where b.garage=g and body->>'kundeId'=kid::text and body->>'status'<>'storniert';
 if coalesce(f->>'km','')~'^[0-9]{1,8}$' then km:=(f->>'km')::numeric;end if;
 born:=ah_contacts.date_value(f->>'erstzulassung');if born is not null and born<=day then age:=extract(year from age(day,born));end if;
 select * into h from ah_vehicles.heads where garage=g and vehicle=fid;
 select * into t from ah_vehicles.periods q where q.garage=g and q.vehicle=fid and q.state='sold' and q.data->'buyer'=k->'id' and
  not exists(select from ah_vehicles.events e where e.garage=g and e.vehicle=fid and e.action='owner_changed' and e.id>coalesce((select max(s.id) from ah_vehicles.events s where s.garage=g and s.vehicle=fid and s.action in ('sell','attach_stock') and s.data#>>'{result,period}'=q.id::text),-1)) order by q.data->>'soldOn' desc limit 1;
 sold:=case when exists(select from ah_vehicles.periods q where q.garage=g and q.vehicle=fid and q.state='sold') or h.legacy_sold='yes' then true when h.legacy_sold='no' then false end;
 select max((q.confirmed_at at time zone 'Europe/Zurich')::date::text) into last_topic from ah_contacts.proposals q where q.garage=g and q.payload->>'customer'=kid::text and q.payload->>'topic'=contact_topic and q.confirmed_at is not null and
  (q.payload->>'vehicle'=fid::text or exists(select from ah_contacts.campaign_targets m,lateral jsonb_array_elements(m.cases) c where m.proposal=q.id and c->>'vehicle'=fid::text)) and
  (contact_topic<>'warranty_expiry' or t.id is not null and (q.confirmed_at at time zone 'Europe/Zurich')::date::text>=t.data->>'soldOn');
 topic_contact:=last_topic is not null;
 if contact_topic='warranty_expiry' and t.id is null or exists(select from jsonb_array_elements(case when jsonb_typeof(p->'log')='array' then p->'log' else '[]'::jsonb end) x where x->>'topic'=contact_topic and x->>'vehicle' is null) then topic_contact:=null;end if;
 select coalesce(sum(ah_vehicles.remaining(q)),0) into benefits from ah_vehicles.promises q where q.garage=g and q.vehicle=fid and ah_vehicles.eligible(q) and ah_vehicles.remaining(q)>0;
 select jsonb_object_agg(topic,due_date) into dates from ah_contacts.dues q where q.garage=g and q.customer=kid and q.vehicle=fid and q.state='date' and q.owner_basis=ah_contacts.owner_basis(f) and q.set_key=0;
 return jsonb_build_object('customer.city',nullif(btrim(k->>'ort'),''),'customer.postcode',nullif(btrim(k->>'plz'),''),'customer.language',case when p->>'messageLang' in ('de','fr','it') then p->>'messageLang' end,'customer.channel',ch,
 'customer.lastContact',last_contact,'customer.lastVisit',last_visit,'customer.visits',case when last_visit is not null then visits end,'customer.revenueCHF',case when not incomplete then amount end,'customer.bookedWork',ah_contacts.campaign_booked(doc,kid,null,null,day),
 'vehicle.brand',nullif(f->>'marke',''),'vehicle.model',nullif(f->>'modell',''),'vehicle.km',km,'vehicle.ageYears',age,'vehicle.purchasedOn',t.data->'boughtOn','vehicle.soldOn',t.data->'soldOn','vehicle.soldByUs',sold,
 'vehicle.warrantyUntil',case when t.data->'warranty'->>'type' in ('quality1','other') then t.data->'warranty'->'until' end,'vehicle.openBenefits',benefits,'vehicle.serviceDue',dates->'service','vehicle.mfkDue',dates->'mfk','vehicle.lastTopicContact',last_topic,'vehicle.topicContacted',topic_contact,
 'vehicle.bookedWork',ah_contacts.campaign_booked(doc,kid,fid,null,day),'vehicle.bookedService',ah_contacts.campaign_booked(doc,kid,fid,'service',day),'vehicle.bookedMfk',ah_contacts.campaign_booked(doc,kid,fid,'mfk',day),'vehicle.bookedWheels',ah_contacts.campaign_booked(doc,kid,fid,'wheels',day),
 'set.stored',case when r->>'status' in ('eingelagert','ausgegeben') then r->>'status'='eingelagert' end,'set.season',case when r->>'saison' in ('sommer','winter','allwetter') then r->>'saison' end,'set.condition',case when r->>'zustand' in ('ok','nok') then r->>'zustand' end,'set.replacementNeed',case when jsonb_typeof(r->'ersatzbedarf')='boolean' then r->'ersatzbedarf' end);
end $$;
create function ah_contacts.campaign_birthday(dob date,day date) returns boolean language plpgsql immutable set search_path='' as $$
declare upcoming date;y integer:=extract(year from day);
begin
 if dob is null or dob>day then return null;end if;
 upcoming:=make_date(y,extract(month from dob)::integer,extract(day from dob)::integer);
 if upcoming<day then upcoming:=make_date(y+1,extract(month from dob)::integer,extract(day from dob)::integer);end if;
 return upcoming<=day+30;
exception when datetime_field_overflow then return null;
end $$;
create function ah_contacts.campaign_single_row(g text,source jsonb,kid bigint,fid bigint,ch text,ignored uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare doc jsonb;k jsonb;f jsonb;p jsonb;e jsonb;s public.ah_sales;offer jsonb;safe jsonb;identity jsonb;topic text;why text:='';day date:=(clock_timestamp() at time zone 'Europe/Zurich')::date;
begin
 select document into doc from public.ah_workshops where garage_id=g;
 select x into k from jsonb_array_elements(doc->'kunden') x where x->>'id'=kid::text;
 select data into p from public.ah_sales where garage_id=g and key='a:'||kid;
 if source->>'kind'='birthday' then
  topic:='birthday';safe:=jsonb_build_object('day',day,'dob',k->'geburtsdatum');
  if source-array['kind','day','dob']<>'{}' or source->>'day' is distinct from day::text or fid is not null or source->'dob' is distinct from k->'geburtsdatum' or ah_contacts.campaign_birthday(ah_contacts.date_value(k->>'geburtsdatum'),day) is distinct from true then why:='Geburtstag im bestehenden 30-Tage-Fenster und aktuelles Datum prüfen';end if;
 elsif source->>'kind'='offer' then
  topic:='offer';select * into s from public.ah_sales where garage_id=g and key=source->>'key';offer:=s.data;
  safe:=jsonb_build_object('key',s.key,'rev',s.rev,'kind',offer->'kind','status',offer->'status','price',offer->'price','marke',offer->'marke','modell',offer->'modell','ownerId',offer->'ownerId','vehicleId',offer->'vehicleId','confirmed',offer->'confirmed','confirmedOn',offer->'confirmedOn','until',offer->'until','identity',offer->'identity',
   'wish',p->'wish','model',p->'model','budget',p->'budget','gear',p->'gear','by',p->'by');
  if source-array['kind','key','rev']<>'{}' or coalesce(source->>'key','')!~'^a:radar\.(stock|virtual)\.[A-Za-z0-9_-]{1,48}$' or s.rev is distinct from (source->>'rev')::integer or offer->>'garageId' is distinct from g or offer->>'status' is distinct from 'active' or offer->>'geloescht'='true' or jsonb_typeof(offer->'price') is distinct from 'number' or coalesce((offer->>'price')::numeric,0)<=0 or p->'wish' is distinct from 'true'::jsonb then why:='Angebot, Verfügbarkeit und aktuellen Kaufwunsch prüfen';end if;
  if offer->>'kind'='virtual' then
   select x into f from jsonb_array_elements(doc->'fahrzeuge') x where x->'id'=offer->'vehicleId';
   begin identity:=(offer->>'identity')::jsonb;exception when others then identity:=null;end;
   if offer->'ownerId'=k->'id' or f->'kundeId' is distinct from offer->'ownerId' or offer->'confirmed' is distinct from 'true'::jsonb or
    ah_contacts.date_value(offer->>'confirmedOn') is null or offer->>'confirmedOn'>day::text or ah_contacts.date_value(offer->>'until')<day or ah_contacts.date_value(offer->>'until') is null or coalesce(length(btrim(offer->>'source')),0)<3 or
    not ah_vehicles.identity_valid(g,(f->>'id')::bigint) or identity is distinct from jsonb_build_array(f->'id',f->'kundeId',regexp_replace(upper(coalesce(f->>'vin','')),'[[:space:]]','','g'),regexp_replace(ah_vehicles.stock_norm(f->>'kennzeichen'),'[^a-z0-9]','','g'),ah_vehicles.stock_norm(f->>'marke'),ah_vehicles.stock_norm(f->>'modell'),case when jsonb_typeof(f->'besitzHistory')='array' then jsonb_array_length(f->'besitzHistory') else 0 end,coalesce(f->'besitzHistory'->-1->>'von','')) then why:='Verkaufszustimmung und aktuellen Halter des angebotenen Fahrzeugs prüfen';end if;
  elsif offer->>'kind' is distinct from 'stock' then why:='Angebotsart prüfen';end if;
 else why:='Kontaktquelle fehlt';topic:='campaign';end if;
 e:=ah_contacts.evaluate_before_campaign(g,jsonb_strip_nulls(jsonb_build_object('purpose','marketing','customer',kid,'vehicle',fid,'topic',topic,'channel',ch,'text','Geprüfter Einzelentwurf','subject','Kontakt','language','de')),ignored);
 if e->'eligible' is distinct from 'true'::jsonb and why='' then why:=e->>'reason';end if;
 return jsonb_build_object('eligible',why='','reason',why,'topic',topic,'destination',e->>'destination','language',p->'messageLang','reviewBasis',jsonb_build_object('source',safe,'customer',e->'basis'->'customer','vehicle',e->'basis'->'vehicle','permission',e->'basis'->'permission','destination',e->>'destination','settings',e->'basis'->'settings','lastContact',e->'basis'->'lastContact','reason',why));
end $$;
create function ah_contacts.campaign_evaluate(g text,s public.ah_sales,ch text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare doc jsonb;k jsonb;r jsonb;rows_value jsonb:='[]';excluded jsonb:='[]';unknowns integer:=0;people integer:=0;cars integer:=0;contacts integer:=0;blocked integer:=0;ordered jsonb;field text:=s.data#>>'{sort,field}';dir text:=s.data#>>'{sort,dir}';
begin
 if ch not in ('wa','mail') or ch is null then raise exception 'AH_CAMPAIGN_CHANNEL';end if;
 select document into doc from public.ah_workshops where garage_id=g;
 if jsonb_typeof(doc->'kunden') is distinct from 'array' then raise exception 'AH_CONTACT_CALENDAR';end if;
 for k in select x from jsonb_array_elements(doc->'kunden') x where x->>'geloescht' is distinct from 'true' and x->>'status' is distinct from 'inaktiv' order by (x->>'id')::bigint loop
  r:=ah_contacts.campaign_row(g,s,(k->>'id')::bigint,ch);if r is null then continue;end if;
  unknowns:=unknowns+(r->>'unknownFacts')::integer;
  if r->'matched'='true' then rows_value:=rows_value||jsonb_build_array(r);people:=people+1;cars:=cars+jsonb_array_length(r->'vehicleIds');end if;
  if r->'eligible'='true' then contacts:=contacts+1;else blocked:=blocked+1;excluded:=excluded||jsonb_build_array(r);end if;
 end loop;
 select coalesce(jsonb_agg(x order by (v is null or v='null'::jsonb),case when dir='asc' then v end asc,case when dir='desc' then v end desc,(x->>'customer')::bigint),'[]') into ordered from
 (select x,case when field='customer.name' then to_jsonb(lower(x->>'name')) else x#>'{vehicles,0,facts}'->field end as v from jsonb_array_elements(rows_value) x) sorted;
 return jsonb_build_object('group',s.data||jsonb_build_object('id',substr(s.key,12),'key',s.key,'rev',s.rev),'stats',jsonb_build_object('persons',people,'vehicles',cars,'eligibleContacts',contacts,'excludedContacts',blocked,'unknownFacts',unknowns),'rows',ordered,'excluded',excluded);
end $$;
create function ah_contacts.campaign_manage(p_action text,p_id uuid,p_rev bigint,p_data jsonb,p_request uuid) returns jsonb language plpgsql security definer set search_path='' as $manage$
#variable_conflict use_variable
declare ctx jsonb:=public._ah_context();g text:=ctx->>'garage';actor uuid:=auth.uid();s public.ah_sales;receipt ah_contacts.requests;q ah_contacts.proposals;
 args jsonb:=jsonb_build_object('rpc','campaign','action',p_action,'id',p_id,'rev',p_rev,'data',p_data);context jsonb;result jsonb;row_value jsonb;target jsonb;p jsonb;e jsonb;saved jsonb;proposals jsonb:='[]';key text:='a:audience.'||p_id;seen bigint[]:='{}';kid bigint;identity uuid;
begin
 if (ctx->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
 if coalesce(p_action,'') not in ('list','save','archive','evaluate','draft','draft_single') or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>250000 then raise exception 'AH_CAMPAIGN_ARGUMENTS';end if;
 context:=jsonb_build_object('garage',g,'actor',actor,'mode',ah_vehicles.mode(g),'day',(clock_timestamp() at time zone 'Europe/Zurich')::date);
 if p_action='list' then
  if p_data<>'{}' or p_id is not null or p_rev is not null then raise exception 'AH_CAMPAIGN_ARGUMENTS';end if;
  return context||jsonb_build_object('fields',ah_contacts.campaign_fields(),'groups',coalesce((select jsonb_agg(x.data||jsonb_build_object('id',substr(x.key,12),'key',x.key,'rev',x.rev,'valid',ah_contacts.campaign_group_valid(x.data)) order by x.data->>'name',x.key) from public.ah_sales x where x.garage_id=g and x.key~'^a:audience\.[0-9a-f-]{36}$'),'[]'));
 end if;
 if p_action<>'draft_single' and (p_id is null or p_rev is null or p_rev<0 or p_rev>2147483647) then raise exception 'AH_CAMPAIGN_ARGUMENTS';end if;
 if p_action<>'evaluate' then
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  if p_request is null then raise exception 'AH_CAMPAIGN_REQUEST';end if;
  select * into receipt from ah_contacts.requests where garage=g and request=p_request;
  if found then if receipt.actor<>actor or receipt.arguments is distinct from args then raise exception 'AH_CAMPAIGN_REQUEST_REUSED';end if;return receipt.result||'{"replayed":true}';end if;
 end if;
 if p_action='draft_single' then
  if p_id is not null or p_rev is not null or p_data-array['source','customer','vehicle','channel','text','subject','language','reviewBasis']<>'{}' or coalesce(p_data->>'channel','') not in ('wa','mail') or
   coalesce(length(btrim(p_data->>'text')),0) not between 1 and 1800 or coalesce(length(p_data->>'subject'),0)>140 or (coalesce(p_data->>'text','')||coalesce(p_data->>'subject',''))~'[{}]' or coalesce(p_data->>'subject','')~E'[\\r\\n]' or
   p_data->>'channel'='mail' and coalesce(length(btrim(p_data->>'subject')),0)<1 or coalesce(p_data->>'language','') not in ('de','fr','it') then raise exception 'AH_CAMPAIGN_TEXT';end if;
  row_value:=ah_contacts.campaign_single_row(g,p_data->'source',(p_data->>'customer')::bigint,(p_data->>'vehicle')::bigint,p_data->>'channel');
  if row_value->'eligible' is distinct from 'true'::jsonb or p_data ? 'reviewBasis' and p_data->'reviewBasis' is distinct from row_value->'reviewBasis' then raise exception 'AH_CAMPAIGN_SELECTION_CHANGED';end if;
  if row_value->>'language' in ('de','fr','it') and row_value->>'language' is distinct from p_data->>'language' then raise exception 'AH_CAMPAIGN_TEXT';end if;
  identity:=gen_random_uuid();p:=jsonb_strip_nulls((p_data-array['source','reviewBasis'])||jsonb_build_object('purpose','marketing','topic',row_value->>'topic','campaign',jsonb_build_object('single',identity)));
  select existing.* into q from ah_contacts.proposals existing join ah_contacts.campaign_targets m on m.proposal=existing.id where m.garage=g and m.group_key is null and m.source=p_data->'source' and existing.payload->'customer'=p->'customer' and existing.payload->'channel'=p->'channel' and existing.status in ('draft','approved') and m.review_basis=row_value->'reviewBasis' order by existing.changed limit 1;
  if q.id is not null then
   if q.payload-'campaign' is distinct from p-'campaign' then raise exception 'AH_CAMPAIGN_DRAFT_EXISTS';end if;
   result:=context||jsonb_build_object('ok',true,'proposals',jsonb_build_array(ah_contacts.proposal_view(q)),'reused',true);
   insert into ah_contacts.requests(garage,request,actor,arguments,result) values(g,p_request,actor,args,result);return result;
  end if;
  insert into ah_contacts.proposals(id,garage,occurrence,status,payload,basis,reason,actor) values(identity,g,'campaign:'||identity,'review',p,'{}','Einzelquelle prüfen',actor) returning * into q;
  insert into ah_contacts.campaign_targets(proposal,garage,source,vehicle_ids,cases,review_basis,actor) values(q.id,g,p_data->'source',case when p->>'vehicle' is null then '[]'::jsonb else jsonb_build_array(p->'vehicle') end,'[]',row_value->'reviewBasis',actor);
  e:=ah_contacts.evaluate(g,p,q.id);if e->'eligible' is distinct from 'true'::jsonb then raise exception 'AH_CAMPAIGN_SELECTION_CHANGED';end if;
  update ah_contacts.proposals set status='draft',basis=e->'basis',reason='Empfänger, Einzelquelle und persönlichen Text prüfen' where id=q.id returning * into q;
  result:=context||jsonb_build_object('ok',true,'proposals',jsonb_build_array(ah_contacts.proposal_view(q)));
  insert into ah_contacts.events(garage,proposal,action,actor,details) values(g,q.id,'campaign_single_draft',actor,jsonb_build_object('source',p_data->'source','basis',q.basis));
  insert into ah_contacts.requests(garage,request,actor,arguments,result) values(g,p_request,actor,args,result);return result;
 end if;
 select * into s from public.ah_sales where garage_id=g and public.ah_sales.key=key;
 if coalesce(s.rev,0) is distinct from p_rev then raise exception 'AH_CAMPAIGN_CONFLICT';end if;
 if p_action='save' then
  if not ah_contacts.campaign_group_valid(p_data) then raise exception 'AH_CAMPAIGN_RULES';end if;
  saved:=ah_core.ah_sales_save(key,p_rev::integer,p_data||'{"archived":false}');
  result:=jsonb_build_object('ok',true,'group',saved->'data'||jsonb_build_object('id',p_id,'key',key,'rev',saved->'rev'));
 elsif p_action='archive' then
  if s.key is null or p_data<>'{}' then raise exception 'AH_CAMPAIGN_ARGUMENTS';end if;
  saved:=ah_core.ah_sales_save(key,p_rev::integer,s.data||'{"archived":true}');result:=jsonb_build_object('ok',true,'group',saved->'data'||jsonb_build_object('id',p_id,'key',key,'rev',saved->'rev'));
 elsif p_action='evaluate' then
  if s.key is null or not ah_contacts.campaign_group_valid(s.data) or s.data->'archived'='true' or p_data-array['channel']<>'{}' then raise exception 'AH_CAMPAIGN_GROUP';end if;
  return context||ah_contacts.campaign_evaluate(g,s,p_data->>'channel');
 else
  if s.key is null or not ah_contacts.campaign_group_valid(s.data) or s.data->'archived'='true' or p_data-array['channel','targets']<>'{}' or coalesce(p_data->>'channel','') not in ('wa','mail') or
   jsonb_typeof(p_data->'targets') is distinct from 'array' or jsonb_array_length(p_data->'targets') not between 1 and 35 then raise exception 'AH_CAMPAIGN_DRAFT';end if;
  for target in select * from jsonb_array_elements(p_data->'targets') loop
   if jsonb_typeof(target) is distinct from 'object' or target-array['customer','vehicleIds','cases','reviewBasis','text','subject','language']<>'{}' then raise exception 'AH_CAMPAIGN_ARGUMENTS';end if;
   kid:=(target->>'customer')::bigint;if kid=any(seen) then raise exception 'AH_CAMPAIGN_DUPLICATE';end if;seen:=seen||kid;
   row_value:=ah_contacts.campaign_row(g,s,kid,p_data->>'channel');
   if row_value is null or row_value->'eligible' is distinct from 'true'::jsonb or row_value->'vehicleIds' is distinct from target->'vehicleIds' or row_value->'cases' is distinct from target->'cases' or row_value->'reviewBasis' is distinct from target->'reviewBasis' then raise exception 'AH_CAMPAIGN_SELECTION_CHANGED';end if;
   if coalesce(length(btrim(target->>'text')),0) not between 1 and 1800 or coalesce(length(target->>'subject'),0)>140 or
    (coalesce(target->>'text','')||coalesce(target->>'subject',''))~'[{}]' or coalesce(target->>'subject','')~E'[\\r\\n]' or
    p_data->>'channel'='mail' and coalesce(length(btrim(target->>'subject')),0)<1 or target->>'language' is distinct from row_value->>'language' then raise exception 'AH_CAMPAIGN_TEXT';end if;
   identity:=gen_random_uuid();
   p:=jsonb_strip_nulls(jsonb_build_object('purpose',s.data->>'purpose','customer',kid,'channel',p_data->>'channel','text',btrim(target->>'text'),'subject',coalesce(target->>'subject',''),'language',target->>'language','campaign',jsonb_build_object('key',key,'rev',s.rev))||(row_value->'cases'->0));
   select existing.* into q from ah_contacts.proposals existing join ah_contacts.campaign_targets m on m.proposal=existing.id where m.garage=g and m.group_key=key and m.group_rev=s.rev and existing.payload->'customer'=p->'customer' and existing.payload->'channel'=p->'channel' and existing.status in ('draft','approved') and m.review_basis=row_value->'reviewBasis' order by existing.changed limit 1;
   if q.id is not null then
    if q.payload is distinct from p then raise exception 'AH_CAMPAIGN_DRAFT_EXISTS';end if;
    proposals:=proposals||jsonb_build_array(ah_contacts.proposal_view(q));continue;
   end if;
   insert into ah_contacts.proposals(id,garage,occurrence,status,payload,basis,reason,actor) values(identity,g,'campaign:'||identity,'review',p,'{}','Kampagnengrundlage wird geprüft',actor) returning * into q;
   insert into ah_contacts.campaign_targets(proposal,garage,group_key,group_rev,vehicle_ids,cases,review_basis,actor) values(q.id,g,key,s.rev,row_value->'vehicleIds',row_value->'cases',row_value->'reviewBasis',actor);
   e:=ah_contacts.evaluate(g,p,q.id);
   if e->'eligible' is distinct from 'true'::jsonb then raise exception 'AH_CAMPAIGN_SELECTION_CHANGED';end if;
   update ah_contacts.proposals set status='draft',basis=e->'basis',reason='Auswahl und persönlichen Text prüfen' where id=q.id returning * into q;
   proposals:=proposals||jsonb_build_array(ah_contacts.proposal_view(q));
   insert into ah_contacts.events(garage,proposal,action,actor,details) values(g,q.id,'campaign_draft',actor,jsonb_build_object('group',key,'rev',s.rev,'basis',q.basis));
  end loop;result:=jsonb_build_object('ok',true,'proposals',proposals);
 end if;
 result:=context||result;insert into ah_contacts.requests(garage,request,actor,arguments,result) values(g,p_request,actor,args,result);return result;
end $manage$;
create function public.ah_campaign_manage(p_action text,p_id uuid default null,p_rev bigint default null,p_data jsonb default '{}',p_request uuid default null) returns jsonb language sql security invoker set search_path='' as $$select ah_contacts.campaign_manage(p_action,p_id,p_rev,p_data,p_request)$$;
do $dispatcher$
declare def text:=pg_get_functiondef('public.ah_operation_rpc(text,uuid,text,jsonb)'::regprocedure);needle text:=$n$    when 'ah_contact_manage' then$n$;
begin
 if strpos(def,needle)=0 then raise exception 'AH_CAMPAIGN_DISPATCH_REVIEW';end if;
 execute replace(def,needle,$r$    when 'ah_campaign_manage' then
      if p_args-array['p_action','p_id','p_rev','p_data','p_request']<>'{}' or not p_args ? 'p_action' then raise exception 'AH_OPERATION_ARGUMENTS';end if;
      answer:=public.ah_campaign_manage(p_args->>'p_action',(p_args->>'p_id')::uuid,(p_args->>'p_rev')::bigint,coalesce(p_args->'p_data','{}'),(p_args->>'p_request')::uuid);
    when 'ah_contact_manage' then$r$);
end $dispatcher$;
-- Änderungen an privaten Filterquellen entwerten offene Freigaben ebenfalls.
create function ah_contacts.campaign_review(q ah_contacts.proposals) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('group',case when m.group_key is not null then jsonb_build_object('key',m.group_key,'rev',m.group_rev,'currentRev',(select rev from public.ah_sales s where s.garage_id=m.garage and s.key=m.group_key)) end,
 'vehicles',coalesce((select jsonb_agg(v order by v->>'vehicle',v->>'setId') from
  (select distinct jsonb_strip_nulls(jsonb_build_object('vehicle',c->'vehicle','setId',c->'setId')) as v from jsonb_array_elements(m.cases) c where c->>'vehicle' is not null) cases),'[]'::jsonb))
 from ah_contacts.campaign_targets m where m.proposal=q.id and m.garage=q.garage
$$;
do $existing_paths$
declare def text;needle text;
begin
 def:=pg_get_functiondef('ah_contacts.evaluate_before_campaign(text,jsonb,uuid)'::regprocedure);
 needle:=$n$nk<>1 or nf<>1 or f->>'kundeId' is distinct from kid::text or k->>'geloescht'='true' or
    f->>'geloescht'='true' or k->>'status'='inaktiv' or f->>'status'='inaktiv'$n$;
 if strpos(def,needle)=0 then raise exception 'AH_CAMPAIGN_CONTACT_REVIEW';end if;
 def:=replace(def,needle,$r$nk<>1 or k->>'geloescht'='true' or k->>'status'='inaktiv' or
    (not (purpose='marketing' and fid is null and topic in ('campaign','birthday','offer') and p->>'setId' is null and p->>'job' is null and p->>'dueId' is null) and
      (nf<>1 or f->>'kundeId' is distinct from kid::text or f->>'geloescht'='true' or f->>'status'='inaktiv'))$r$);
 execute def;
 def:=pg_get_functiondef('ah_contacts.manage(text,uuid,bigint,jsonb,uuid)'::regprocedure);
 needle:=$n$    if q.status in ('claimed','confirmed','rejected')$n$;
 if strpos(def,needle)=0 then raise exception 'AH_CAMPAIGN_DRAFT_REVIEW';end if;
 -- Die bestehende Textkorrektur behält die private Kampagnenbindung. Clients können sie nicht setzen.
 def:=replace(def,needle,$r$    if q.id is not null and exists(select from ah_contacts.campaign_targets t where t.garage=g and t.proposal=q.id) then
      p_data:=p_data||jsonb_build_object('campaign',q.payload->'campaign');
    end if;
    if q.status in ('claimed','confirmed','rejected')$r$);
 execute def;
 def:=pg_get_functiondef('ah_contacts.proposal_view(ah_contacts.proposals)'::regprocedure);
 needle:=$n$'set',e->'basis'->'set'),$n$;
 if strpos(def,needle)=0 then raise exception 'AH_CAMPAIGN_REVIEW_FIELDS';end if;
 execute replace(def,needle,$r$'set',e->'basis'->'set')||case when q.payload ? 'campaign' then jsonb_build_object('campaign',ah_contacts.campaign_review(q)) else '{}'::jsonb end,$r$);
end $existing_paths$;
create trigger ah_campaign_vehicle_changed after insert or update on ah_vehicles.heads for each row execute function ah_contacts.source_changed();
create trigger ah_campaign_bill_changed after insert or update or delete on ah_billing.bills for each row execute function ah_contacts.source_changed();
alter function ah_billing.archive() rename to archive_before_campaign;
revoke all on function ah_billing.archive_before_campaign() from public,anon,authenticated;
create function ah_billing.archive() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a jsonb:=ah_billing.archive_before_campaign();
begin return a||jsonb_build_object('campaignTargets',coalesce((select jsonb_agg(to_jsonb(t) order by created,proposal) from ah_contacts.campaign_targets t where t.garage=a->>'garage'),'[]'));end $$;
revoke all on function ah_billing.archive() from public,anon,authenticated;
grant execute on function ah_billing.archive() to authenticated;
do $acl$
declare f record;
begin
 for f in select oid::regprocedure as signature from pg_proc where pronamespace='ah_contacts'::regnamespace and (proname like 'campaign_%' or proname in ('evaluate','evaluate_before_campaign')) loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
 end loop;
end $acl$;
revoke all on function public.ah_campaign_manage(text,uuid,bigint,jsonb,uuid) from public,anon,authenticated;
grant execute on function ah_contacts.campaign_manage(text,uuid,bigint,jsonb,uuid),public.ah_campaign_manage(text,uuid,bigint,jsonb,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
