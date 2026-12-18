-- Nur für die Umteilung noch nicht begonnener Arbeiten, unabhängig vom Zeiterfassungsbefehl transfer.
begin;
create function ah_core.ah_workshop_reassign(
  p_order_id bigint,p_from text,p_to text,p_day text,p_revision bigint,p_request_id uuid,p_capacity_revision bigint
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  ctx jsonb:=public._ah_context(); g text:=ctx->>'garage';
  d jsonb; a jsonb; pos integer; rev_now bigint; cap_rev bigint;
  m jsonb; matches jsonb; cfg jsonb; dow integer; shift numeric; t timestamptz;
begin
  if (ctx->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501'; end if;
  if p_order_id is null or coalesce(btrim(p_from),'')='' or coalesce(btrim(p_to),'')=''
     or lower(btrim(p_from))=lower(btrim(p_to)) or coalesce(p_day,'')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    then raise exception 'AH_INVALID_REASSIGN'; end if;
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  select document,revision into d,rev_now from public.ah_workshops where garage_id=g for update;
  if not found then raise exception 'AH_IMPORT_REQUIRED'; end if;
  if public._ah_request(g,p_request_id,jsonb_build_object('action','reassign','order',p_order_id,'from',p_from,
      'to',p_to,'day',p_day,'revision',p_revision,'capacity',p_capacity_revision))
    then return public._ah_snapshot(g); end if;
  select rev,content->p_to into cap_rev,cfg from ah_core.resources where garage=g and area='capacity';
  if rev_now is distinct from p_revision or coalesce(cap_rev,0) is distinct from p_capacity_revision
    then raise exception 'AH_CONFLICT'; end if;
  select value,ordinality-1 into a,pos from jsonb_array_elements(d->'auftraege') with ordinality
    where value->>'id'=p_order_id::text;
  if a is null or a->>'datum' is distinct from p_day
     or coalesce(nullif(a->>'mechanikerName',''),case when a->>'auftragstyp'='intern' then a->>'internMech' end) is distinct from p_from
    then raise exception 'AH_CONFLICT'; end if;
  if a->>'status'='in_arbeit' or a->>'zeitPause' is not null or exists(
    select 1 from public.ah_workshop_sessions where garage_id=g and order_id=p_order_id and voided_at is null)
    then raise exception 'AH_ORDER_STARTED'; end if;
  if coalesce(a->>'status','') not in ('geplant','offen') or a->>'geloescht'='true' or nullif(a->>'abgeholtAm','') is not null
     or exists(select 1 from jsonb_array_elements(nullif(a->'werkstattFragen','null'::jsonb)) q
               where coalesce(q->>'status','') not in ('zugesagt','abgelehnt'))
    then raise exception 'AH_REASSIGN_BLOCKED'; end if;
  if exists(select 1 from ah_approvals.bookings b where b.garage=g and b.job=p_order_id and b.revoked is null
            and b.chosen is null and b.expires>clock_timestamp() and b.basis=ah_approvals.plan(a))
    then raise exception 'AH_BOOK_LINK_OPEN'; end if;
  -- Aufträge speichern den Namen. Bei gleichnamigen Profilen keine Person erraten.
  select jsonb_agg(x) into matches from jsonb_array_elements(d->'mitarbeiter') x
    where lower(btrim(concat_ws(' ',x->>'vorname',x->>'nachname')))=lower(p_to);
  m:=matches->0;
  if jsonb_array_length(matches) is distinct from 1 or btrim(concat_ws(' ',m->>'vorname',m->>'nachname'))<>p_to
     or m->>'aktiv'='false' or not exists(
       select 1 from jsonb_array_elements(case when jsonb_typeof(m->'anstellungen')='array'
         and m->'anstellungen'<>'[]'::jsonb then m->'anstellungen' else jsonb_build_array(m) end) period_row
       where jsonb_typeof(period_row)='object' and coalesce(nullif(period_row->>'eintritt',''),p_day)<=p_day
         and coalesce(nullif(period_row->>'austritt',''),p_day)>=p_day)
    then raise exception 'AH_MECHANIC_UNAVAILABLE'; end if;
  -- Teilabsenzen mindern die Schicht. Überbuchung bleibt bei vorhandener Schicht erlaubt.
  dow:=extract(isodow from p_day::date);
  shift:=case when cfg is null then case when dow<=4 then 8.5 when dow=5 then 7.5 else 0 end
              else coalesce((cfg->'tage'->>dow::text)::numeric,0) end;
  if dow=7 or (cfg is not null and coalesce((cfg->>'produktivitaet')::numeric,0)<=0)
     or shift<=coalesce((select sum(case when replace(v->>'stunden',',','.')~'^[0-9]+([.][0-9]+)?$'
          then coalesce(nullif(replace(v->>'stunden',',','.')::numeric,0),shift) else shift end)
          from jsonb_array_elements(nullif(m->'abwesenheiten','null'::jsonb)) v
          where p_day between v->>'von' and v->>'bis'),0)
    then raise exception 'AH_MECHANIC_UNAVAILABLE'; end if;
  -- Anders als der allgemeine Patch soll die Umteilung keinerlei Uhren und keine anderen Aufträge ändern.
  t:=clock_timestamp();
  a:=a||jsonb_build_object('mechanikerName',p_to,'updatedAt',t);
  if a->>'auftragstyp'='intern' then a:=a||jsonb_build_object('internMech',p_to); end if;
  update public.ah_workshops set document=jsonb_set(d,array['auftraege',pos::text],a),
    revision=rev_now+1,updated_at=t,updated_by=auth.uid() where garage_id=g;
  return public._ah_snapshot(g);
end $$;
create function public.ah_workshop_reassign(
  p_order_id bigint,p_from text,p_to text,p_day text,p_revision bigint,p_request_id uuid,p_capacity_revision bigint default 0
) returns jsonb language sql security invoker set search_path='' as $$
  select ah_core.ah_workshop_reassign(p_order_id,p_from,p_to,p_day,p_revision,p_request_id,p_capacity_revision)
$$;
revoke all on function public.ah_workshop_reassign(bigint,text,text,text,bigint,uuid,bigint),
  ah_core.ah_workshop_reassign(bigint,text,text,text,bigint,uuid,bigint) from public,anon,authenticated;
grant execute on function public.ah_workshop_reassign(bigint,text,text,text,bigint,uuid,bigint),
  ah_core.ah_workshop_reassign(bigint,text,text,text,bigint,uuid,bigint) to authenticated;
notify pgrst,'reload schema';
commit;
