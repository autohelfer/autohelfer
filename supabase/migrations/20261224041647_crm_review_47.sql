-- Autohelfer CRM · Nachprüfung vom 24.12.2026
-- Die geprüften Endfassungen werden gemeinsam in einer Transaktion eingespielt.
-- 14, 15, 18 · Terminlinks, Planungsnamen und Montiermaschine
-- 28, 29 · Montierter Radsatz und saisonale Auswahl
-- 32, 37, 38, 39 · Ersatzwagen, Vorlagen, Zeiterfassung und To-dos

-- Ein Fahrzeug vor Ort darf per Kundenlink nicht mehr umgeplant werden.
-- Bereits getroffene Entscheidungen bleiben lesbar. Unveränderte Aufträge behalten ihre Links.
create or replace function ah_approvals.book_manage(p_action text,p_job bigint,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c jsonb:=public._ah_context();g text:=c->>'garage';doc jsonb;a jsonb;worker text:=trim(p_data->>'mechanic');
  h numeric:=(p_data->>'hours')::numeric;slot jsonb;token text:=p_data->>'token';r ah_approvals.bookings;ver bigint;
begin
  if (c->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
  if p_action<>'read' then perform pg_advisory_xact_lock(hashtextextended(g,0));end if;
  select document,revision into doc,ver from public.ah_workshops where garage_id=g;
  select x into a from jsonb_array_elements(doc->'auftraege') x where x->>'id'=p_job::text;
  if a is null then raise exception 'AH_BOOK_JOB';end if;
  if p_action='create' then
    if ver is distinct from (p_data->>'revision')::bigint or not ah_approvals.allowed(a) or a->>'status' not in ('offen','geplant')
       or (nullif(a->>'eingetroffenAm','') is not null or nullif(a->>'abgeholtAm','') is not null
       or jsonb_typeof(a->'fahrzeugannahme') is not distinct from 'object')
       or nullif(a->>'mfkDatum','') is not null or a->>'ersatzwagen'='true' or
       (nullif(a->>'abholDatum','') is not null and a->>'abholDatum'<>a->>'datum')
       or exists(select 1 from public.ah_workshop_sessions where garage_id=g and order_id=p_job and voided_at is null)
       then raise exception 'AH_BOOK_JOB';end if;
    if coalesce(token,'')!~'^[a-f0-9]{64}$' or coalesce(length(trim(p_data->>'company')),0) not between 1 and 150 or
       coalesce(length(worker),0)<1 or coalesce(jsonb_array_length(p_data->'slots'),0) not between 1 and 6 then raise exception 'AH_BOOK_INVALID';end if;
    for slot in select value from jsonb_array_elements(p_data->'slots') loop
      if ah_approvals.available(doc||jsonb_build_object('_currentPlan',
        (select content->worker from ah_core.resources where garage=g and area='capacity' for share)),a,worker,h,slot) is not true then raise exception 'AH_BOOK_TAKEN';end if;
    end loop;
    update ah_approvals.bookings set revoked=clock_timestamp() where garage=g and job=p_job and revoked is null;
    insert into ah_approvals.bookings(garage,job,actor,digest,company,mechanic,hours,basis,slots)
    values(g,p_job,(c->>'actor')::uuid,sha256(convert_to(token,'UTF8')),trim(p_data->>'company'),worker,h,ah_approvals.plan(a),p_data->'slots');
  elsif p_action='revoke' then
    update ah_approvals.bookings set revoked=clock_timestamp() where garage=g and job=p_job and id=(p_data->>'id')::uuid
      and revoked is null and chosen is null;
    if not found then raise exception 'AH_BOOK_TAKEN';end if;
  elsif p_action is distinct from 'read' then raise exception 'AH_BOOK_INVALID';end if;
  select * into r from ah_approvals.bookings where garage=g and job=p_job order by created desc limit 1;
  if not found then return null;end if;
  return (to_jsonb(r)-array['digest','basis','actor','garage'])||jsonb_build_object('valid',r.revoked is null and
    r.chosen is null and not (nullif(a->>'eingetroffenAm','') is not null or nullif(a->>'abgeholtAm','') is not null
       or jsonb_typeof(a->'fahrzeugannahme') is not distinct from 'object') and r.expires>clock_timestamp() and r.basis=ah_approvals.plan(a));
end $$;

create or replace function ah_approvals.book_customer(p_token text,p_at text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare h bytea;g text;r ah_approvals.bookings;doc jsonb;a jsonb;idx int;slot jsonb;free jsonb:='[]';dt timestamptz;
begin
  if coalesce(p_token,'')!~'^[a-f0-9]{64}$' then return null;end if;
  h:=sha256(convert_to(p_token,'UTF8'));
  select garage into g from ah_approvals.bookings where digest=h;
  if g is null then return null;end if;
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  select * into r from ah_approvals.bookings where digest=h for update;
  dt:=clock_timestamp();
  if not found or r.revoked is not null or r.expires<=dt or not exists(
    select 1 from public.profile p where p.id=r.actor and (p.garage_id::text=g or (p.rolle='admin' and p.aktiv is true and exists(select from ah_core.operation_pairs op where op.base=p.garage_id::text and op.live=g and op.owner_id=p.id and op.configured_at is not null))) and p.rolle='admin'
      and coalesce(to_jsonb(p)->>'aktiv','true')<>'false') then return null;end if;
  select document into doc from public.ah_workshops where garage_id=g for update;
  select x.value,x.ordinality-1 into a,idx from jsonb_array_elements(doc->'auftraege') with ordinality x where x.value->>'id'=r.job::text;
  if a is null or r.basis is distinct from ah_approvals.plan(a) then return null;end if;
  if r.chosen is null then
    if (nullif(a->>'eingetroffenAm','') is not null or nullif(a->>'abgeholtAm','') is not null
       or jsonb_typeof(a->'fahrzeugannahme') is not distinct from 'object') then return null; end if;
    if exists(select 1 from public.ah_workshop_sessions where garage_id=g and order_id=r.job and voided_at is null) then return null;end if;
    for slot in select value from jsonb_array_elements(r.slots) loop
      if ah_approvals.available(doc||jsonb_build_object('_currentPlan',
        (select content->r.mechanic from ah_core.resources where garage=g and area='capacity' for share)),a,r.mechanic,r.hours,slot) then free:=free||jsonb_build_array(slot->>'at');end if;
    end loop;
    if p_at is not null and free ? p_at then
      a:=a||jsonb_build_object('datum',left(p_at,10),'ankunft',right(p_at,5),'geplantH',r.hours,'mechanikerName',r.mechanic,
         'abholDatum','','abholung','','status','geplant','updatedAt',dt,'kundenBuchungAm',dt);
      update public.ah_workshops set document=jsonb_set(doc,array['auftraege',idx::text],a),revision=revision+1,
        updated_by=r.actor,updated_at=dt where garage_id=g;
      update ah_approvals.bookings set booked=dt,chosen=p_at,basis=ah_approvals.plan(a) where id=r.id returning * into r;
    end if;
  end if;
  return jsonb_build_object('company',r.company,'expires',r.expires,'chosen',r.chosen,'slots',case when r.chosen is null then free else '[]' end);
end $$;

-- Gleich geschriebene und frühere Planungsnamen der Person belegen denselben Kalender.
-- Weder historische Aufträge noch die Rechte der angemeldeten Person werden umgeschrieben.
-- Nur die digitale Auswahl bindet die eine Montiermaschine verbindlich.
-- Dieselben Arbeitsbeschreibungen und Positionen auswerten wie tmMounting und tmWindow.
create or replace function ah_approvals.needs_tire_machine(job jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare work text; part text; task text;
begin
  if coalesce(job->>'status','') not in ('offen','geplant','in_arbeit')
     or job->>'geloescht'='true' or nullif(job->>'abgeholtAm','') is not null
     or coalesce(job->>'reifenwechsel','') not in ('','false') then return false;end if;
  for work in
    select job->>'beschreibung'
    union all
    select item->>'beschreibung' from jsonb_array_elements(
      (case when jsonb_typeof(job->'positionen')='array' then job->'positionen' else '[]'::jsonb end) ||
      (case when jsonb_typeof(job->'diverses')='array' then job->'diverses' else '[]'::jsonb end)
    ) item where coalesce(item->>'typ','') in ('','arbeit','diverses')
  loop
    work:=regexp_replace(lower(work),'\mde-?\s*(?:und|&|/)\s*montieren','montieren','g');
    work:=regexp_replace(work,'\mvorne? und hinten\M','vorne','g');
    for part in select regexp_split_to_table(work,'[,;+&\n/]|\mund\M') loop
      part:=trim(regexp_replace(part,'[\s-]+',' ','g'));
      if part ~ '\m(?:abgesagt|entfällt|entfaellt|storniert|annulliert|aufschlag)\M'
         or part ~ '\m(?:kein(?:e|en|er)?|ohne|nicht|statt) (?:\d+ )?(?:neue[nr]? )?(?:wechsel|montage|ersatz|(?:sommer|winter|ganzjahres|allwetter|vorder|hinter)?(?:reifen|pneus?))'
      then continue;end if;
      task:=regexp_replace(part,'\m(?:vorne?|hinten|va|ha|vl|vr|hl|hr|auf (?:die )?felgen) ','','g');
      if task ~ '\m(?:sommer|winter|ganzjahres|allwetter|vorder|hinter)?(?:reifen|pneus?) ?(?:wechseln?|(?:um)?montage|(?:um)?montieren|tausch(?:en)?|aufziehen|umziehen|ersetzen|ersatz|erneuern)\M(?! nicht\M)'
         or task ~ '\m(?:montage|wechsel|ersatz) (?:von |der )?(?:\d+ )?(?:neue[nr]? )?(?:sommer|winter|ganzjahres|allwetter|vorder|hinter)?(?:reifen|pneus?)\M'
      then return true;end if;
    end loop;
  end loop;
  return false;
end $$;
revoke execute on function ah_approvals.needs_tire_machine(jsonb) from public,anon,authenticated;

create or replace function ah_approvals.available(doc jsonb,a jsonb,worker text,h numeric,slot jsonb) returns boolean
 language plpgsql stable set search_path='' as $$
declare stamp text:=slot->>'at'; day text:=left(stamp,10); first_min int:=ah_approvals.workminute(right(stamp,5));
  names text[]; assigned text;
  machine boolean; start_time int; finish_time int; other_time int; other_end int;
  cap numeric:=(slot->>'capacity')::numeric; m jsonb; other jsonb; t int; mins int; total int:=ceil(h*60);
begin
  if coalesce(stamp,'')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}$' or first_min is null or h is null or
    h not between 0.25 and 8.5 or cap is null or cap not between h and 8.5 or first_min+total>510 or
    day::date<=(now() at time zone 'Europe/Zurich')::date or day::date>(now() at time zone 'Europe/Zurich')::date+90 or
    extract(isodow from day::date)>5 then return false;end if;
  select x into m from jsonb_array_elements(doc->'mitarbeiter') x where trim(concat_ws(' ',x->>'vorname',x->>'nachname'))=worker;
  if m is null or m->>'aktiv'='false' or exists(select 1 from jsonb_array_elements(m->'abwesenheiten') v
      where day between v->>'von' and v->>'bis') then return false;end if;
  if not exists (
    select 1 from jsonb_array_elements(
      case when jsonb_typeof(m->'anstellungen')='array' and m->'anstellungen'<>'[]'::jsonb
           then m->'anstellungen' else jsonb_build_array(m) end
    ) as periode
    where jsonb_typeof(periode)='object'
      and coalesce(nullif(periode->>'eintritt',''),day)<=day
      and coalesce(nullif(periode->>'austritt',''),day)>=day
  ) then return false;end if;
  names:=array[lower(trim(regexp_replace(worker,'\s+',' ','g')))];
  if jsonb_typeof(m->'planNamen')='array' then
    names:=names||array(select lower(trim(regexp_replace(n,'\s+',' ','g'))) from jsonb_array_elements_text(m->'planNamen') n where nullif(trim(n),'') is not null);
  end if;
  machine:=ah_approvals.needs_tire_machine(a);
  if machine then
    start_time:=450+first_min+case when first_min>=270 then 60 else 0 end;
    finish_time:=start_time+total+case when first_min<270 and first_min+total>270 then 60 else 0 end;
  end if;
  for other in select x from jsonb_array_elements(doc->'auftraege') x where x->>'id'<>a->>'id'
    and x->>'datum'<=day and greatest(x->>'datum',x->>'abholDatum')>=day
    and coalesce(x->>'geloescht','false')<>'true' and coalesce(x->>'status','') not in ('offerte','storniert','fakturiert','freigegeben','erledigt','fertig')
  loop
    if other->>'fahrzeugId'=a->>'fahrzeugId' then return false;end if;
    -- Auch Aufträge anderer Mechaniker vor dem Buchen unter der Garagensperre prüfen.
    if machine and other->>'datum'=day and trim(other->>'ankunft') ~ '^([01]?\d|2[0-3])[:.][0-5]\d$'
       and ah_approvals.needs_tire_machine(other) then
      other_time:=split_part(replace(trim(other->>'ankunft'),'.',':'),':',1)::int*60+right(trim(other->>'ankunft'),2)::int;
      other_end:=other_time;
      if trim(other->>'geplantH') ~ '^[0-9]+([.,][0-9]+)?$' then
        other_end:=other_time+ceil(replace(trim(other->>'geplantH'),',','.')::numeric*60);
        if other_time<780 and other_end>720 and other_end>other_time then
          other_end:=other_end+780-greatest(other_time,720);
        end if;
      end if;
      if other_time=start_time or (start_time<other_end and other_time<finish_time) then return false;end if;
    end if;
    assigned:=lower(trim(regexp_replace(coalesce(nullif(other->>'mechanikerName',''),
      case when other->>'auftragstyp'='intern' then other->>'internMech' end,''),'\s+',' ','g')));
    if assigned<>'' and not (assigned=any(names)) then continue;end if;
    if nullif(other->>'abholDatum','') is not null and other->>'abholDatum'<>other->>'datum' then return false;end if;
    t:=ah_approvals.workminute(other->>'ankunft');
    if t is null or coalesce(other->>'geplantH','')!~'^[0-9]+([.][0-9]+)?$' then return false;end if;
    mins:=ceil((other->>'geplantH')::numeric*60);
    if mins<=0 or (first_min<t+mins and t<first_min+ceil(h*60)) then return false;end if;
    total:=total+mins;
  end loop;
  if jsonb_typeof(doc->'_currentPlan')='object' then
    cap:=least(cap,coalesce((doc->'_currentPlan'->'tage'->>(extract(isodow from day::date)::int)::text)::numeric,0)
      *least(100,coalesce((doc->'_currentPlan'->>'produktivitaet')::numeric,80))/100);
  end if;
  return total<=floor(cap*60);
exception when invalid_text_representation or numeric_value_out_of_range then return false;
end $$;

-- 28 · Ein bestätigter Wechsel nimmt den bisherigen Satz auch ohne Einlagerung vom Fahrzeug.
-- 29 · Eindeutige Saison wie in rlTodayMatches, auch bei mehreren eingelagerten Sätzen.
create or replace function ah_core.ah_workshop_tire_change(p_order_id bigint,p_data jsonb,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  ctx jsonb:=public._ah_context(); g text:=ctx->>'garage';
  d jsonb; a jsonb; pos int; wr bigint; sr bigint; stock jsonb; items jsonb;
  work_text text; mounting text; wanted text[]; task_rx constant text:='\m(komplett|sommer|winter|allwetter|ganzjahres)?(rad|raeder|reifen|pneus?)(\M|wechsel|montage|tausch)';
  verb_rx constant text:='(rad|raeder|reifen|pneus?|\m)(wechsel|mont(\.|ier|age|\M)|umsteck|aufzieh|umzieh|aufsteck|tausch)';
  kid text; fid text; valid boolean; candidate jsonb; matches int; prep jsonb; bound_key jsonb;
  slot text; season text; mounted text; incoming text; mode text; profiles jsonb; needs boolean;
  prior jsonb; options jsonb; entry jsonb; linked boolean; has_time boolean; eligible_count int;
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
  -- Nur eine explizite Saison schliesst andere eindeutig zugehörige Sätze aus.
  -- Unbekannte Saison, unklare Halter und fehlende Fahrzeugzuordnung bleiben Prüfgründe.
  -- matches zählt alle Sätze, damit keine neue Ersteinlagerung freigeschaltet wird.
  with candidates as (
    select r,(cardinality(wanted)=1 and r->>'kundeId'=kid and r->>'fahrzeugId'=fid
      and r->>'saison' in ('winter','sommer','allwetter') and r->>'saison'<>wanted[1]) is not true as eligible
    from jsonb_array_elements(items) r
    where r->>'status'='eingelagert' and (r->>'fahrzeugId'=fid or
      (r->>'kundeId'=kid and coalesce(r->>'fahrzeugId','')!~'^[1-9][0-9]*$'))
  )
  select count(*),count(*) filter(where eligible),(array_agg(r) filter(where eligible))[1]
    into matches,eligible_count,candidate from candidates;
  if valid and eligible_count=1 and candidate->>'kundeId'=kid and candidate->>'fahrzeugId'=fid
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
  -- Die Fahrzeugzuordnung bleibt auch ohne passende Bereitstellung gültig.
  linked:=valid;
  has_time:=coalesce((ctx->>'admin')::boolean,false) or exists(
    select 1 from public.ah_workshop_sessions where garage_id=g and order_id=p_order_id
      and mechanic_name=ctx->>'name' and voided_at is null);
  valid:=linked and (prep is not null or (matches=0 and has_time));
  -- Auch Sätze ohne Nummer lassen sich über ihre ID eindeutig zurücknehmen.
  if valid then
    select jsonb_agg(jsonb_build_object('id',r->'id','nr',nullif(btrim(r->>'einlagerungsNr'),''),'saison',r->'saison',
      'umfang',r->'umfang','mounted',coalesce((r->>'amFahrzeug')='true',r->>'abgeholtDurch' like 'Montiert · Auftrag %',false))
      || case when nullif(btrim(r->>'einlagerungsNr'),'') is null then
        jsonb_strip_nulls(jsonb_build_object('hersteller',r->'hersteller','breite',r->'breite','quer',r->'quer',
          'rad',r->'rad','pruefDatum',r->'pruefDatum')) else '{}'::jsonb end
      order by r->>'datumAus' desc nulls last) into options
    from jsonb_array_elements(items) r where r->>'status'='ausgegeben' and r->>'kundeId'=kid
      and r->>'fahrzeugId'=fid and r->>'saison' in ('winter','sommer','allwetter')
      and nullif(r->>'id','') is not null;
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
      if prior is null then raise exception 'AH_TIRE_REVIEW'; end if;
    end if;
  elsif p_data->>'returnId' is not null and p_data->>'returnId'<>'new' then raise exception 'AH_TIRE_REVIEW';
  end if;
  if mounted<>'none' and linked then
    select coalesce(jsonb_agg(case when r->>'fahrzeugId'=fid and r->>'kundeId'=kid and r->>'status'='ausgegeben'
      and r->>'geloescht' is distinct from 'true'
      and coalesce(r->>'amFahrzeug'='true',r->>'abgeholtDurch' like 'Montiert · Auftrag %',false)
      then r||'{"amFahrzeug":false}'::jsonb else r end order by idx),'[]'::jsonb)
    into items from jsonb_array_elements(items) with ordinality x(r,idx);
    -- Ohne Freigabe durch Bereitstellung braucht die Werkstatt den eigenen Zeitnachweis.
    if items is distinct from stock->'rows' and prep is null and not has_time then
      raise exception 'AH_TIRE_CHECK';
    end if;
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
    -- Niemals Eigenschaften, Fotos oder Prüfergebnisse des montierten Satzes übernehmen.
    if prior is not null then
      n:=(prior->>'id')::bigint;
      select coalesce(jsonb_agg(r order by idx),'[]'::jsonb) into items
        from jsonb_array_elements(items) with ordinality x(r,idx) where r->'id'<>prior->'id';
    end if;
    if nullif(btrim(prior->>'einlagerungsNr'),'') is null then
      if n>9007199254740991 or nr>=9007199254740991 then raise exception 'AH_SHARED_NUMBER'; end if;
      stock:=stock||jsonb_build_object('next',nr+1);
    end if;
    entry:=(coalesce(prior,'{}'::jsonb)-'amFahrzeug'-'datumAus'-'abgeholtDurch'-'bereitstellung')||
      jsonb_build_object('id',n,'einlagerungsNr',coalesce(nullif(btrim(prior->>'einlagerungsNr'),''),nr::text),'pruefAnlass','Radwechsel','kundeId',kid::bigint,'fahrzeugId',fid::bigint,
      'saison',incoming,'umfang',mode,'regal',slot,'regalManuell',slot,'datumEin',today,'status','eingelagert',
      'ptVL',profiles->>0,'ptVR',profiles->>1,'ptHL',profiles->>2,'ptHR',profiles->>3,'pruefDatum',today,
      'zustand',case when needs then 'nok' when exists(select 1 from jsonb_array_elements_text(profiles) v where v::numeric<3)
        then 'offen' else 'ok' end,'handlungsbedarf',case when needs then 'Ersatz notwendig' else '' end,
      'bemerkung',coalesce(prior->>'bemerkung','Reifenwechsel · Auftrag '||p_order_id));
    items:=jsonb_build_array(entry)||items;
    receipt:=receipt||jsonb_build_object('newId',n,'newNr',entry->>'einlagerungsNr','slot',slot,'profiles',profiles,'replace',needs,'umfang',mode);
  end if;
  if take or adding or (linked and mounted<>'none' and items is distinct from stock->'rows' and jsonb_array_length(items)>0) then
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

-- 32 · Eine reine Schnellterminreservation wird in derselben Transaktion wie der Auftrag aufgehoben.
create function ah_core.release_loaner_reservations() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  changed_jobs jsonb; fleet jsonb; ctx jsonb; active_ids jsonb:='{}'::jsonb;
  reservation jsonb; job_id text;
begin
  select jsonb_object_agg(b->>'id',b->'kundeId') into changed_jobs
    from jsonb_array_elements(old.document->'auftraege') b
    join jsonb_array_elements(new.document->'auftraege') a on b->>'id'=a->>'id'
    where b->>'ersatzwagen'='true' and a->>'ersatzwagen'='false';
  if changed_jobs is null then return new; end if;
  select content into fleet from ah_core.resources where garage=new.garage_id and area='cars' for update;
  if not found then return new; end if;

  for reservation in select r from jsonb_array_elements(fleet->'ausgaben') r
      where changed_jobs ? (r->>'auftragId') and r->>'zurueck' is distinct from 'true'
  loop
    job_id:=reservation->>'auftragId';
    -- Eine bearbeitete Ausgabe mit Vertrag, Kilometern, Fotos etc. nie löschen.
    if reservation->>'notiz' is distinct from 'Reservation aus Schnelltermin'
       or reservation->'kundeId' is distinct from changed_jobs->job_id
       or reservation->'zurueck' is distinct from 'false'::jsonb
       or reservation-array['id','fahrzeugId','kundeId','von','bis','auftragId','notiz','zurueck']<>'{}'::jsonb
       or active_ids ? job_id
    then raise exception 'AH_CONFLICT_CAR_ISSUE'; end if;
    active_ids:=active_ids||jsonb_build_object(job_id,reservation->'id');
  end loop;
  if active_ids='{}'::jsonb then return new; end if;
  ctx:=public._ah_context();
  if ctx->>'garage' is distinct from new.garage_id or ctx->>'admin' is distinct from 'true'
    then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501'; end if;
  fleet:=jsonb_set(fleet,'{ausgaben}',(
    select coalesce(jsonb_agg(r order by idx),'[]'::jsonb)
      from jsonb_array_elements(fleet->'ausgaben') with ordinality x(r,idx)
      where (active_ids->(r->>'auftragId')) is distinct from r->'id'
  ));
  perform ah_core.resources_check('cars',fleet);
  update ah_core.resources set content=fleet,rev=rev+1,changed=clock_timestamp(),actor=(ctx->>'actor')::uuid
    where garage=new.garage_id and area='cars';
  return new;
end $$;
revoke all on function ah_core.release_loaner_reservations() from public,anon,authenticated;
create trigger release_loaner_reservations after update of document on public.ah_workshops
  for each row when ((old.document->'auftraege') is distinct from (new.document->'auftraege'))
  execute function ah_core.release_loaner_reservations();

-- Vorlagen sind garagenbezogen und werden nur Administratoren angezeigt.
alter table ah_core.resources drop constraint resources_area_check,
  add constraint resources_area_check check (area in ('cars','tires','vendors','team','capacity','recurring'));

create or replace function ah_core.ah_shared(p_seen jsonb,p_area text,p_rev bigint,p_value jsonb,p_job jsonb,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb:=public._ah_context();g text:=c->>'garage';boss boolean:=(c->>'admin')::boolean;
  current_rev bigint; result jsonb; snap jsonb;
begin
  if p_area is not null then
    if p_area not in ('cars','tires','vendors','team','capacity','recurring') or (not boss and p_area<>'team') then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501'; end if;
    perform pg_advisory_xact_lock(hashtextextended(g,0));
    select rev into current_rev from ah_core.resources where garage=g and area=p_area for update;
    if coalesce(current_rev,0) is distinct from p_rev then raise exception 'AH_SHARED_CHANGED'; end if;
    perform ah_core.resources_check(p_area,p_value);
    if p_area='recurring' then
      if exists(select 1 from jsonb_array_elements(p_value) w where
        coalesce(length(trim(w->>'bezeichnung')),0) not between 1 and 100
        or coalesce(w->>'intervall','') not in ('taeglich','woechentlich','monatlich','quartalsweise','jaehrlich')
        or coalesce(w->>'naechsteFaelligkeit','')!~'^\d{4}-\d\d-\d\d$'
        or not pg_input_is_valid(w->>'naechsteFaelligkeit','date')
        or coalesce(jsonb_typeof(w->'mech'),'string')<>'string')
      then raise exception 'AH_SHARED_INVALID';end if;
      if p_job is not null then
        if p_request is null or jsonb_typeof(p_job) is distinct from 'array'
           or jsonb_array_length(p_job) not between 1 and 200 then raise exception 'AH_SHARED_JOB';end if;
        if exists(select 1 from jsonb_array_elements(p_job) a where
          a->>'auftragstyp' is distinct from 'intern' or a->>'status' is distinct from 'offen'
          or a->>'kundeId' is not null or a->>'fahrzeugId' is not null
          or a->>'datum' is distinct from a->>'wiederkehrendAm'
          or not exists(select 1 from jsonb_array_elements(p_value) w where w->'id'=a->'wiederkehrendId'
            and w->>'bezeichnung'=a->>'internObjekt' and coalesce(w->>'mech','')=a->>'internMech'
            and w->>'naechsteFaelligkeit'>a->>'datum'))
          then raise exception 'AH_SHARED_JOB';end if;
        -- Eine gemeinsame Versionsprüfung und eine Transaktion für alle Fälligkeiten und ihre Aufträge.
        snap:=ah_core.ah_workshop_patch((select jsonb_agg(jsonb_build_object(
          'kind','auftraege','id',a->'id','before',null,'after',a)) from jsonb_array_elements(p_job) a),p_request);
      end if;
    elsif p_job is not null then
      if p_area<>'cars' or p_request is null or p_job->>'status' is distinct from 'geplant'
        or not exists(select 1 from jsonb_array_elements(p_value->'ausgaben') r where r->'auftragId'=p_job->'id' and r->'kundeId'=p_job->'kundeId'
            and r->>'von'=p_job->>'datum' and r->>'bis'=p_job->>'abholDatum' and r->'zurueck'='false'::jsonb)
      then raise exception 'AH_SHARED_JOB';end if;
      snap:=ah_core.ah_workshop_patch(jsonb_build_array(jsonb_build_object('kind','auftraege','id',p_job->'id','before',null,'after',p_job)),p_request);
    end if;
    insert into ah_core.resources(garage,area,rev,content,actor) values(g,p_area,p_rev+1,p_value,(c->>'actor')::uuid)
      on conflict(garage,area) do update set rev=excluded.rev,content=excluded.content,actor=excluded.actor,changed=clock_timestamp();
    if snap is null then
      update public.ah_workshop_revisions set revision=revision where garage_id=g;
    end if;
  end if;
  select coalesce(jsonb_object_agg(area,jsonb_build_object('rev',rev,'value',content)),'{}'::jsonb) into result
    from ah_core.resources where garage=g and (boss or area='team') and
      ((p_area is null and (p_seen->>area) is distinct from rev::text) or area=p_area);
  return jsonb_build_object('garage',g,'areas',result,'snapshot',snap);
end $$;

create or replace function ah_core.ah_workshop_time(p_action text,p_order_id bigint,p_request_id uuid,p_mechanic_name text default null,p_reason text default null,p_minutes integer default null,p_session_id uuid default null) returns jsonb language plpgsql security definer
set search_path='' as $$
declare c jsonb:=public._ah_context(); g text:=c->>'garage'; d jsonb; a jsonb; m jsonb; pos integer; other record;
  active public.ah_workshop_sessions; t timestamptz; args jsonb;
begin
  args:=jsonb_build_object('action',p_action,'order',p_order_id,'name',p_mechanic_name,'reason',p_reason,'minutes',p_minutes,'session',p_session_id);
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  t:=clock_timestamp();
  select document into d from public.ah_workshops where garage_id=g for update;
  if d is null then raise exception 'AH_IMPORT_REQUIRED'; end if;
  if public._ah_request(g,p_request_id,args) then return public._ah_snapshot(g); end if;
  select value,ordinality-1 into a,pos from jsonb_array_elements(d->'auftraege') with ordinality where (value->>'id')::bigint=p_order_id;
  if a is null then raise exception 'AH_ORDER_MISSING'; end if;
  -- Ältere interne Aufträge haben nur internMech. Beim Start ausschliesslich
  -- die gespeicherte Zuordnung berücksichtigen. Eine neuere Zuteilung hat Vorrang.
  if p_action='start' and a->>'auftragstyp'='intern' and a->>'kundeId' is null and a->>'fahrzeugId' is null
     and nullif(trim(a->>'mechanikerName'),'') is null and nullif(trim(a->>'internMech'),'') is not null then
    a:=a||jsonb_build_object('mechanikerName',trim(a->>'internMech'));
  end if;
  m:=public._ah_mechanic(d,case when (c->>'admin')::boolean then coalesce(nullif(p_mechanic_name,''),a->>'mechanikerName') else c->>'name' end);
  if not (c->>'admin')::boolean and lower(coalesce(a->>'mechanikerName',''))<>lower(c->>'name') then raise exception 'AH_OWN_ORDER_REQUIRED' using errcode='42501'; end if;
  if coalesce((a->>'geloescht')::boolean,false) or a->>'status' not in ('offen','geplant','in_arbeit') then raise exception 'AH_ORDER_CLOSED'; end if;
  select * into active from public.ah_workshop_sessions where garage_id=g and order_id=p_order_id and stopped_at is null and voided_at is null;
  if active.id is not null and active.mechanic_key<>m->>'key' then raise exception 'AH_OTHER_MECHANIC_ACTIVE'; end if;
  if p_action='start' then
    for other in select distinct order_id from public.ah_workshop_sessions where garage_id=g and order_id<>p_order_id and stopped_at is null and voided_at is null and (mechanic_key=m->>'key' or lower(mechanic_name)=lower(m->>'name')) loop
      d:=public._ah_pause_order(d,g,other.order_id,t,'Fahrzeug gewechselt');
    end loop;
    if active.id is null then insert into public.ah_workshop_sessions(garage_id,order_id,mechanic_key,mechanic_id,mechanic_name,started_at,actor_id)
      values(g,p_order_id,m->>'key',m->>'id',m->>'name',t,auth.uid()); end if;
    a:=(a-'zeitPause')||jsonb_build_object('status','in_arbeit','mechanikerName',m->>'name','updatedAt',t);
    if a->>'auftragstyp'='intern' then a:=a||jsonb_build_object('internMech',m->>'name');end if;
    d:=jsonb_set(d,array['auftraege',pos::text],a);
  elsif p_action='pause' then d:=public._ah_pause_order(d,g,p_order_id,t,'Manuell pausiert');
  elsif p_action='reason' then
    if active.id is not null or a->'zeitPause' is null or p_reason not in ('Manuell pausiert','Warten auf Ersatzteil','Warten auf Kundenfreigabe','Fahrzeug gewechselt','Auftrag weitergegeben') then raise exception 'AH_INVALID_PAUSE_REASON'; end if;
    d:=jsonb_set(d,array['auftraege',pos::text,'zeitPause','grund'],to_jsonb(p_reason));
  elsif p_action='transfer' then
    perform public._ah_mechanic(d,p_reason);
    d:=public._ah_pause_order(d,g,p_order_id,t,'Auftrag weitergegeben');
    d:=jsonb_set(d,array['auftraege',pos::text,'mechanikerName'],to_jsonb(p_reason));
    if a->>'auftragstyp'='intern' then d:=jsonb_set(d,array['auftraege',pos::text,'internMech'],to_jsonb(p_reason));end if;
  elsif p_action='add_time' then
    if p_minutes is null or p_minutes<1 or p_minutes>1440 then raise exception 'AH_INVALID_MINUTES'; end if;
    insert into public.ah_workshop_sessions(garage_id,order_id,mechanic_key,mechanic_id,mechanic_name,started_at,stopped_at,extra,actor_id)
      values(g,p_order_id,m->>'key',m->>'id',m->>'name',t-make_interval(mins=>p_minutes),t,'{"manuell":true,"notiz":"Zusatzzeit"}',auth.uid());
  elsif p_action='void_time' then
    update public.ah_workshop_sessions set voided_at=t,stopped_at=coalesce(stopped_at,greatest(t,started_at)),stop_reason='Zeitbuchung entfernt'
      where id=p_session_id and garage_id=g and order_id=p_order_id and ((c->>'admin')::boolean or mechanic_key=m->>'key');
    if not found then raise exception 'AH_SESSION_MISSING'; end if;
  else raise exception 'AH_INVALID_ACTION'; end if;
  update public.ah_workshops set document=d,revision=revision+1,updated_at=t,updated_by=auth.uid() where garage_id=g;
  return public._ah_snapshot(g);
end $$;

-- Das geöffnete To-do mit den geprüften Änderungen in derselben Transaktion abschliessen.
-- Die bestehende Verwaltung prüft weiterhin Benutzer, Betrieb, Eingaben und Version.
create or replace function public.ah_callbacks_v2(p_action text default 'list',p_id uuid default null,
                                                  p_rev integer default 0,p_data jsonb default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
  if p_action='update_done' then
    perform ah_billing.callbacks_manage_v2('update',p_id,p_rev,p_data);
    return ah_billing.callbacks_manage_v2('done',p_id,p_rev+1,null);
  end if;
  return ah_billing.callbacks_manage_v2(p_action,p_id,p_rev,p_data);
end $$;
