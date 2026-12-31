begin;

-- Die bestehende API bleibt für beide Betriebsarten gleich. Nur ein einzelner
-- Auftrag mit ausdrücklich gewählter Reservation darf beide Stände ändern.
alter function ah_core.ah_workshop_patch(jsonb,uuid) rename to patch_workshop_data;
revoke all on function ah_core.patch_workshop_data(jsonb,uuid) from public,anon,authenticated;

create function ah_core.ah_workshop_patch(p_operations jsonb,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  ctx jsonb;
  g text;
  op jsonb:=p_operations->0;
  with_car boolean:=op->>'kind'='move_loaner';
  numbers text[]:=case when with_car then array['id','rev','issue','vehicle'] else array['id'] end;
  src jsonb:=op->'before';
  dst jsonb:=op->'after';
  orders jsonb;
  saved_job jsonb;
  fleet jsonb;
  version bigint;
  reservation jsonb;
  pos integer;
  today date;
  first_day text:=dst->>'datum';
  last_day text:=coalesce(nullif(dst->>'abholDatum',''),first_day);
begin
  if coalesce(op->>'kind','') not in ('move_loaner','move_appointment') then
    return ah_core.patch_workshop_data(p_operations,p_request_id);
  end if;
  ctx:=public._ah_context();
  g:=ctx->>'garage';
  if ctx->>'admin' is distinct from 'true' then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501'; end if;
  if jsonb_typeof(p_operations) is distinct from 'array' or jsonb_array_length(p_operations)<>1
     or op-array['kind','before','after']-numbers<>'{}'::jsonb
     or jsonb_typeof(src) is distinct from 'object' or jsonb_typeof(dst) is distinct from 'object'
     or op->'id' is distinct from src->'id' or op->'id' is distinct from dst->'id'
     or exists(select from unnest(numbers) k
       where jsonb_typeof(op->k) is distinct from 'number' or op->>k!~'^[1-9][0-9]{0,15}$')
    then raise exception 'AH_INVALID_PATCH'; end if;

  perform pg_advisory_xact_lock(hashtextextended(g,0));
  select document->'auftraege' into orders from public.ah_workshops where garage_id=g for update;
  if not found then raise exception 'AH_IMPORT_REQUIRED'; end if;
  -- Die Anfrage bindet auch Wagen, Ausgabe und Revision. Bei Wiederholung
  -- vor jeder Prüfung des inzwischen veränderten Vorzustands zurückkehren.
  if public._ah_request(g,p_request_id,jsonb_build_object('action',op->>'kind','operations',p_operations))
    then return public._ah_snapshot(g); end if;
  select a into saved_job from jsonb_array_elements(orders) a where a->'id'=op->'id';
  if saved_job is null or saved_job-array['updatedAt','zeiterfassung','zeitPause']
       is distinct from src-array['updatedAt','zeiterfassung','zeitPause']
    then raise exception 'AH_CONFLICT: auftraege/%',op->>'id'; end if;
  -- Zeitbuchungen sind vom Auftragsdokument getrennt. Auch ein bereits
  -- beendeter Einsatz schliesst ein nachträgliches Verschieben aus.
  if coalesce(saved_job->>'status','') not in ('offen','geplant')
     or saved_job->>'geloescht'='true' or dst->>'geloescht'='true'
     or nullif(saved_job->>'eingetroffenAm','') is not null or nullif(saved_job->>'abgeholtAm','') is not null
     or saved_job->>'fahrzeugannahme' is not null or saved_job->>'zeitPause' is not null
     or exists(select from public.ah_workshop_sessions where garage_id=g and order_id=(op->>'id')::bigint
               and voided_at is null)
    then raise exception 'AH_CONFLICT: Auftrag bereits begonnen'; end if;
  if coalesce(dst->>'status','') not in ('offen','geplant')
    then raise exception 'AH_INVALID_PATCH'; end if;
  if exists(select from ah_approvals.bookings b where b.garage=g and b.job=(op->>'id')::bigint
       and b.revoked is null and b.chosen is null and b.expires>clock_timestamp()
       and b.basis=ah_approvals.plan(saved_job))
    then raise exception 'AH_BOOK_LINK_OPEN'; end if;
  select content,rev into fleet,version from ah_core.resources where garage=g and area='cars' for update;
  today:=(clock_timestamp() at time zone 'Europe/Zurich')::date;

  if coalesce(first_day,'')!~'^\d{4}-\d\d-\d\d$' or last_day!~'^\d{4}-\d\d-\d\d$'
     or not pg_input_is_valid(first_day,'date') or not pg_input_is_valid(last_day,'date')
     or first_day::date<today or last_day::date<first_day::date
    then raise exception 'AH_SHARED_DATE'; end if;

  if not with_car then
    -- Eine zwischenzeitliche Zuteilung darf auch bei unverändertem Auftrag
    -- und voller Übereinstimmung der bisherigen Felder nicht verloren gehen.
    if exists(select from jsonb_array_elements(fleet->'ausgaben') r
         where r->>'auftragId'=saved_job->>'id' and r->'zurueck' is distinct from 'true'::jsonb)
      then raise exception 'AH_CONFLICT_CAR_ISSUE'; end if;
  else
    if version is distinct from (op->>'rev')::bigint then raise exception 'AH_SHARED_CHANGED'; end if;
    -- Nur eine einfache, noch nicht ausgegebene Schnellterminreservation.
    -- Frühere Abweichungen oder manuell ergänzte Vertragsdaten nie überschreiben.
    select value,ordinality-1 into reservation,pos
      from jsonb_array_elements(fleet->'ausgaben') with ordinality
      where value->'id'=op->'issue';
    if saved_job->'ersatzwagen' is distinct from 'true'::jsonb or dst->'ersatzwagen' is distinct from 'true'::jsonb
       or dst->>'wartekunde'='true'
       or jsonb_typeof(saved_job->'kundeId') is distinct from 'number' or dst->'kundeId' is distinct from saved_job->'kundeId'
       or reservation->'auftragId' is distinct from saved_job->'id' or reservation->'kundeId' is distinct from saved_job->'kundeId'
       or reservation->'zurueck' is distinct from 'false'::jsonb
       or reservation->>'notiz' is distinct from 'Reservation aus Schnelltermin'
       or reservation-array['id','fahrzeugId','kundeId','von','bis','auftragId','notiz','zurueck']<>'{}'::jsonb
       or reservation->>'von' is null or reservation->>'bis' is null
       or reservation->>'von' is distinct from saved_job->>'datum'
       or reservation->>'bis' is distinct from coalesce(nullif(saved_job->>'abholDatum',''),saved_job->>'datum')
       or (reservation->>'von')::date<today
       or exists(select from jsonb_array_elements(fleet->'ausgaben') r
           where r->>'auftragId'=saved_job->>'id' and r->'zurueck' is distinct from 'true'::jsonb and r->'id'<>op->'issue')
      then raise exception 'AH_CONFLICT_CAR_ISSUE'; end if;
    if not exists(select from jsonb_array_elements(fleet->'fahrzeuge') f where f->'id'=op->'vehicle')
       or exists(select from jsonb_array_elements(fleet->'ausgaben') r where r->'fahrzeugId'=op->'vehicle'
         and r->'zurueck' is distinct from 'true'::jsonb and nullif(r->>'bis','')::date<today)
      then raise exception 'AH_SHARED_BUSY'; end if;

    reservation:=reservation||jsonb_build_object('fahrzeugId',op->'vehicle','von',first_day,'bis',last_day);
    fleet:=jsonb_set(fleet,array['ausgaben',pos::text],reservation);
    -- Einschliesslich Rückgabetag prüfen. Bei Fehler im Kernpatch wird auch
    -- diese Änderung samt Revisionsnummer und Anfrage zurückgerollt.
    perform ah_core.resources_check('cars',fleet);
    update ah_core.resources set content=fleet,rev=rev+1,changed=clock_timestamp(),actor=(ctx->>'actor')::uuid
      where garage=g and area='cars';
  end if;
  return ah_core.patch_workshop_data(jsonb_build_array(jsonb_build_object(
    'kind','auftraege','id',op->'id','before',src,'after',dst)),gen_random_uuid());
end $$;
revoke all on function ah_core.ah_workshop_patch(jsonb,uuid) from public,anon;
grant execute on function ah_core.ah_workshop_patch(jsonb,uuid) to authenticated;

-- Auch ältere Clients dürfen eine verknüpfte Reservation nicht zurücklassen.
-- Nach release_loaner_reservations prüfen, damit das ausdrückliche Abwählen
-- weiterhin möglich ist. Reine Uhrzeitänderungen berühren das Wagenbuch nicht.
create function ah_core.check_loaner_dates() returns trigger
language plpgsql security invoker set search_path='' as $$
declare issues jsonb;
begin
  select content->'ausgaben' into issues from ah_core.resources where garage=new.garage_id and area='cars';
  if issues is null or issues='[]'::jsonb then return new; end if;
  if exists(
    select from jsonb_array_elements(issues) r
      join jsonb_array_elements(new.document->'auftraege') a on a->>'id'=r->>'auftragId'
      join jsonb_array_elements(old.document->'auftraege') b on b->>'id'=a->>'id'
    where r->'zurueck' is distinct from 'true'::jsonb
      and (b->>'datum' is distinct from a->>'datum' or b->'kundeId' is distinct from a->'kundeId'
        or coalesce(nullif(b->>'abholDatum',''),b->>'datum') is distinct from coalesce(nullif(a->>'abholDatum',''),a->>'datum'))
      and (r->>'von' is distinct from a->>'datum' or r->'kundeId' is distinct from a->'kundeId'
        or r->>'bis' is distinct from coalesce(nullif(a->>'abholDatum',''),a->>'datum'))
  ) then raise exception 'AH_CONFLICT_CAR_ISSUE'; end if;
  return new;
end $$;
revoke all on function ah_core.check_loaner_dates() from public,anon,authenticated;
create trigger verify_loaner_dates after update of document on public.ah_workshops
  for each row when (old.document->'auftraege' is distinct from new.document->'auftraege')
  execute function ah_core.check_loaner_dates();

commit;
