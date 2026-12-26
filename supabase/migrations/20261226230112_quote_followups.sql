begin;

-- Ein Eintrag entsteht erst bei einem ausdrücklich bestätigten Versand.
-- Fristen bleiben Garageneinstellungen, sie lösen selbst keine Aktion aus.
create table ah_core.quote_settings (
  garage text primary key references public.ah_workshops(garage_id),
  revision integer not null check (revision>0),
  first_days integer not null check (first_days between 1 and 120),
  second_days integer not null check (second_days between 1 and 120),
  close_days integer not null check (close_days between 1 and 120 and close_days>first_days)
);
create table ah_core.quote_followups (
  garage text not null references public.ah_workshops(garage_id),
  job bigint not null,
  customer bigint not null,
  vehicle bigint not null,
  owner_rev bigint not null,
  revision integer not null check (revision>0),
  basis jsonb not null,
  state text not null default 'open' check (state in ('open','won','lost')),
  sent_at timestamptz not null,
  channel text not null check (channel in ('wa','mail','phone','paper')),
  amount bigint not null check (amount between 1 and 9007199254740991),
  contacts integer not null default 0 check (contacts>=0),
  last_at timestamptz,
  due date,
  due_time text,
  note text not null default '' check (length(note)<=300),
  reason text not null default '' check (reason in ('','price','competitor','sold','later','silent','other')),
  closed_at timestamptz,
  changed timestamptz not null,
  undo_actor uuid,
  undo_before jsonb,
  check ((undo_actor is null)=(undo_before is null)),
  primary key (garage,job),
  check ((last_at is null)=(contacts=0)),
  check ((closed_at is null)=(state='open')),
  check (reason='' or state='lost')
);
-- Zum Erkennen wiederholter Anfragen reicht der Fingerabdruck. Keine
-- Kundendaten, Offertentexte, Notizen oder Freigabelinks im Ereignisprotokoll.
create table ah_core.quote_events (
  garage text not null references public.ah_workshops(garage_id),
  request_id uuid not null,
  actor uuid not null,
  action text not null check (action in ('settings','sent','contact','defer','won','lost','reopen','undo')),
  fingerprint bytea not null,
  job bigint,
  revision integer not null,
  channel text,
  created timestamptz not null,
  primary key (garage,request_id)
);
alter table ah_core.quote_settings enable row level security;
alter table ah_core.quote_followups enable row level security;
alter table ah_core.quote_events enable row level security;
revoke all on ah_core.quote_settings,ah_core.quote_followups,ah_core.quote_events from public,anon,authenticated;

-- Dieselben Zeilen, Rabatte und Rundungen wie bei der digitalen Freigabe.
-- Bei einem mündlich bestätigten Versand ist der MwSt.-Satz nicht mitgegeben.
create function ah_core.quote_amount_valid(a jsonb,cents bigint) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare ln jsonb; price numeric; qty numeric; discount numeric; net numeric:=0;
begin
  for ln in
    select x from (values('positionen'),('material'),('diverses')) src(k)
    cross join lateral jsonb_array_elements(nullif(a->src.k,'null'::jsonb)) x
  loop
    if coalesce(ln->>'beschreibung','') ~ '^[[:space:]]*$' and coalesce(nullif(ln->>'preis',''),'0')::numeric=0 then continue; end if;
    price:=(ln->>'preis')::numeric; qty:=(ln->>'menge')::numeric; discount:=coalesce(nullif(ln->>'rabatt','')::numeric,0);
    if coalesce(length(trim(ln->>'beschreibung')),0) not between 1 and 1500 or
       coalesce(price,0) not between 0.001 and 10000000 or coalesce(qty,0) not between 0.001 and 100000 or
       discount not between 0 and 100 then return false; end if;
    net:=net+round(round(price*qty,2)*(100-discount)/100,2);
  end loop;
  return net>0 and exists(select from (values(0),(2.6),(8.1)) rates(vat)
    where round((net+round(net*vat/5)/20)*20)*5=cents);
exception when data_exception then return false;
end $$;
revoke all on function ah_core.quote_amount_valid(jsonb,bigint) from public,anon,authenticated;

-- Ein neuer Link ist noch kein neuer Entscheid. Nur eine neuere tatsächliche
-- Antwort zur selben Fassung kann eine bereits gegebene Antwort ersetzen.
create function ah_core.quote_approval(g text,j bigint,b jsonb)
returns table(id uuid,answered timestamptz,decision text,declined_lines integer[],accepted_offer jsonb,
  offer jsonb,revoked timestamptz,expires timestamptz)
language sql stable security invoker set search_path='' as $$
  select r.id,r.answered,r.decision,r.declined_lines,r.accepted_offer,r.offer,r.revoked,r.expires
  from ah_approvals.requests r where r.garage=g and r.job=j and r.basis=b
  order by r.answered desc nulls last,r.created desc,r.id desc limit 1
$$;
revoke all on function ah_core.quote_approval(text,bigint,jsonb) from public,anon,authenticated;

-- Freigaben bleiben an die versandte Fassung gebunden. Eine Auftragsänderung
-- ist kein Beleg für einen bestimmten Zeitpunkt einer Umwandlung.
create function ah_core.quote_state(g text) returns jsonb
language sql stable security invoker set search_path='' as $$
  with jobs as (
    select a->>'id' as id,a from public.ah_workshops w
      cross join lateral jsonb_array_elements(w.document->'auftraege') a where w.garage_id=g
  ), customers as (
    select k->>'id' as id from public.ah_workshops w
      cross join lateral jsonb_array_elements(w.document->'kunden') k where w.garage_id=g
    group by k->>'id' having count(*)=1 and bool_and(k->>'geloescht' is distinct from 'true' and k->>'status' is distinct from 'inaktiv')
  ), duplicate_vins as (
    select owner_basis->>'vin' as vin from ah_vehicles.heads
    where garage=g and nullif(owner_basis->>'vin','') is not null and owner_basis->>'deleted' is distinct from 'true'
    group by owner_basis->>'vin' having count(*)>1
  ), tracked as (
    -- Die beim Versand geprüfte Halterrevision erfasst auch A→B→A und
    -- Änderungen an VIN, Aktivität und Historie. Kunden und VIN-Dubletten
    -- einmal pro Garage prüfen, ohne pro Offerte die ganze Werkstatt zu laden.
    select q.*,j.a->>'status' as status,t.id as pending_id,
      (q.basis is distinct from ah_approvals.basis(j.a) or q.owner_rev is distinct from h.owner_rev
        or c.id is null or v.vin is not null or j.a->>'schnellinfo' is not null
        or not ah_approvals.allowed(case when j.a->>'status'='fakturiert'
          then j.a||'{"status":"erledigt"}'::jsonb else j.a end)) as stale,
      r.answered,r.decision,cardinality(r.declined_lines)>0 as partial,
      case when r.decision='approved' then round((coalesce(r.accepted_offer,r.offer)->>'total')::numeric*100) end as accepted,
      case when r.decision is not null then r.decision when r.revoked is not null then 'revoked'
        when r.expires<=clock_timestamp() then 'expired' when r.id is not null then 'open' end as approval_state
    from ah_core.quote_followups q
      left join jobs j on j.id=q.job::text
      left join ah_vehicles.heads h on h.garage=q.garage and h.vehicle=q.vehicle
      left join customers c on c.id=q.customer::text
      left join duplicate_vins v on v.vin=h.owner_basis->>'vin'
      left join lateral ah_core.quote_approval(g,q.job,q.basis) r on true
      left join lateral (
        select p.id from ah_contacts.proposals p where p.garage=g and p.status='claimed'
          and p.confirmed_at is null and p.claim is not null and p.claimed_at>=q.sent_at
          and p.payload->>'purpose'='job_message' and p.payload->>'topic'='quote_followup'
          and p.payload->>'job'=q.job::text and p.payload->>'customer'=q.customer::text
          and p.payload->>'vehicle'=q.vehicle::text
        order by p.claimed_at desc,p.id desc limit 1
      ) t on true
    where q.garage=g
  )
  select jsonb_build_object('garage',g,
    'settings',jsonb_build_object('revision',coalesce(s.revision,0),'first',coalesce(s.first_days,3),
      'second',coalesce(s.second_days,7),'close',coalesce(s.close_days,30)),
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'job',q.job,'customer',q.customer,'vehicle',q.vehicle,'basis',q.basis,'revision',q.revision,
      'state',q.state,'sentAt',q.sent_at,'channel',q.channel,'amount',q.amount,'contacts',q.contacts,
      'lastAt',q.last_at,'due',q.due,'time',q.due_time,'note',q.note,'reason',q.reason,
      'closedAt',q.closed_at,'changed',q.changed,'stale',q.stale,'decisionAt',q.answered,'pending',q.pending_id is not null,
      'decision',case when q.partial then 'partial' when q.decision is not null then q.decision
        when q.stale then 'changed' when q.status<>'offerte' then 'approved' else '' end)
      ||jsonb_strip_nulls(jsonb_build_object('approvalState',q.approval_state,'acceptedAmount',q.accepted,
          'pendingId',q.pending_id,'canUndo',case when q.undo_actor=auth.uid() and q.decision is null and not q.stale and q.status='offerte' then true end))
      order by q.sent_at desc,q.job) from tracked q),'[]'::jsonb))
    from (values(g)) p(id) left join ah_core.quote_settings s on s.garage=p.id
$$;
revoke all on function ah_core.quote_state(text) from public,anon,authenticated;

create function ah_core.ah_quote_followups(p_garage text,p_actor uuid,p_action text,
  p_data jsonb default '{}',p_request_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  ctx jsonb:=public._ah_context();
  event ah_core.quote_events;
  item ah_core.quote_followups;
  rev integer; jid bigint; cid bigint; vid bigint; owner_version bigint; cents bigint;
  at_time timestamptz; day date; tm text; a jsonb; result text;
  ch text:=p_data->>'channel';
  extra jsonb; previous jsonb; fingerprint_value bytea;
begin
  if (ctx->>'admin')::boolean is not true or p_actor is distinct from auth.uid()
     or p_garage is distinct from ctx->>'garage'
     or not exists(select from public.profile where id=p_actor and aktiv is true and rolle='admin')
    then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>1048576
     or coalesce(p_action,'') not in ('list','settings','sent','contact','defer','won','lost','reopen','undo')
    then raise exception 'AH_QUOTE_INVALID'; end if;
  if p_action='list' then
    if p_data<>'{}'::jsonb then raise exception 'AH_QUOTE_INVALID'; end if;
    return ah_core.quote_state(p_garage);
  end if;
  if p_request_id is null or jsonb_typeof(p_data->'revision') is distinct from 'number'
     or p_data->>'revision' !~ '^(0|[1-9][0-9]{0,9})$' or p_data->'revision'>='2147483647'::jsonb
    then raise exception 'AH_QUOTE_INVALID'; end if;
  rev:=(p_data->>'revision')::integer;
  fingerprint_value:=sha256(convert_to(p_data::text,'UTF8'));
  -- Dieselbe Sperre wie bei Werkstattänderungen und Kundenfreigaben.
  perform pg_advisory_xact_lock(hashtextextended(p_garage,0));
  at_time:=clock_timestamp();
  select * into event from ah_core.quote_events where garage=p_garage and request_id=p_request_id;
  if found then
    if event.actor<>p_actor or event.action<>p_action or event.fingerprint<>fingerprint_value
      then raise exception 'AH_QUOTE_CONFLICT'; end if;
    return ah_core.quote_state(p_garage)||'{"replayed":true}'::jsonb;
  end if;
  if p_action='settings' then
    if p_data-array['revision','first','second','close']<>'{}'::jsonb or exists(
      select from unnest(array['first','second','close']) k where jsonb_typeof(p_data->k) is distinct from 'number'
        or p_data->>k !~ '^[1-9][0-9]{0,2}$' or p_data->k>'120'::jsonb)
        or p_data->'close'<=p_data->'first' then raise exception 'AH_QUOTE_INVALID'; end if;
    if rev<>coalesce((select revision from ah_core.quote_settings where garage=p_garage),0)
      then raise exception 'AH_QUOTE_CONFLICT'; end if;
    insert into ah_core.quote_settings(garage,revision,first_days,second_days,close_days)
      values(p_garage,rev+1,(p_data->>'first')::integer,(p_data->>'second')::integer,(p_data->>'close')::integer)
    on conflict(garage) do update set revision=excluded.revision,first_days=excluded.first_days,
      second_days=excluded.second_days,close_days=excluded.close_days;
  else
    if exists(select from unnest(array['job','customer','vehicle']) k where jsonb_typeof(p_data->k) is distinct from 'number'
        or p_data->>k !~ '^[1-9][0-9]{0,15}$' or p_data->k>'9007199254740991'::jsonb)
      then raise exception 'AH_QUOTE_INVALID'; end if;
    jid:=(p_data->>'job')::bigint; cid:=(p_data->>'customer')::bigint; vid:=(p_data->>'vehicle')::bigint;
    extra:=p_data-array['job','customer','vehicle','revision'];
    select * into item from ah_core.quote_followups where garage=p_garage and job=jid for update;
    if rev<>coalesce(item.revision,0) then raise exception 'AH_QUOTE_CONFLICT'; end if;
    select x into a from public.ah_workshops w cross join lateral jsonb_array_elements(w.document->'auftraege') x
      where w.garage_id=p_garage and x->>'id'=jid::text;
    if a->>'status' is distinct from 'offerte' or a->>'kundeId' is distinct from cid::text
       or a->>'fahrzeugId' is distinct from vid::text or not ah_approvals.current_owner(p_garage,a)
      then raise exception 'AH_QUOTE_CHANGED'; end if;
    select owner_rev into owner_version from ah_vehicles.heads where garage=p_garage and vehicle=vid;
    if not found then raise exception 'AH_QUOTE_CHANGED'; end if;
    if p_action='sent' then
      if extra-array['basis','channel','amount']<>'{}'::jsonb or coalesce(ch,'') not in ('wa','mail','phone','paper')
         or jsonb_typeof(extra->'amount') is distinct from 'number' or extra->>'amount' !~ '^[1-9][0-9]{0,15}$'
         or extra->'amount'>'9007199254740991'::jsonb then raise exception 'AH_QUOTE_INVALID'; end if;
      if extra->'basis' is distinct from ah_approvals.basis(a) then raise exception 'AH_QUOTE_CHANGED'; end if;
      if item.basis=extra->'basis' and item.owner_rev=owner_version then raise exception 'AH_QUOTE_CONFLICT'; end if;
      cents:=(extra->>'amount')::bigint;
      if not ah_core.quote_amount_valid(a,cents) then raise exception 'AH_QUOTE_INVALID'; end if;
      insert into ah_core.quote_followups(garage,job,customer,vehicle,owner_rev,revision,basis,sent_at,channel,amount,changed)
        values(p_garage,jid,cid,vid,owner_version,rev+1,extra->'basis',at_time,ch,cents,at_time)
      on conflict(garage,job) do update set customer=excluded.customer,vehicle=excluded.vehicle,owner_rev=excluded.owner_rev,
        revision=excluded.revision,basis=excluded.basis,sent_at=excluded.sent_at,channel=excluded.channel,amount=excluded.amount,
        changed=excluded.changed,state='open',contacts=0,last_at=null,due=null,due_time=null,note='',reason='',closed_at=null,
        undo_actor=null,undo_before=null;
    else
      if item.job is null or item.basis<>ah_approvals.basis(a) or item.owner_rev<>owner_version
        then raise exception 'AH_QUOTE_CHANGED'; end if;
      select decision into result from ah_core.quote_approval(p_garage,jid,item.basis);
      if result is not null then raise exception 'AH_QUOTE_CLOSED'; end if;
      if p_action<>'undo' and (item.state='open')=(p_action='reopen') then raise exception 'AH_QUOTE_CLOSED'; end if;
      -- Ein Schritt pro Offerte, nur für die Person, die ihn vorgenommen hat.
      -- Echte Kontakte und der ursprüngliche Versand bleiben immer erhalten.
      if p_action in ('won','lost','reopen','defer') then
        previous:=jsonb_build_object('due',item.due,'time',item.due_time,'note',item.note,
          'state',item.state,'reason',item.reason,'closedAt',item.closed_at);
      end if;
      if p_action='undo' then
        if extra<>'{}'::jsonb then raise exception 'AH_QUOTE_INVALID'; end if;
        if item.undo_actor is distinct from p_actor then raise exception 'AH_QUOTE_CONFLICT'; end if;
        day:=(item.undo_before->>'due')::date; tm:=item.undo_before->>'time';
        item.note:=item.undo_before->>'note'; item.state:=item.undo_before->>'state';
        item.reason:=item.undo_before->>'reason'; item.closed_at:=(item.undo_before->>'closedAt')::timestamptz;
      elsif p_action='contact' then
        if extra-'channel'<>'{}'::jsonb or coalesce(ch,'') not in ('wa','mail','phone')
          then raise exception 'AH_QUOTE_INVALID'; end if;
        item.contacts:=item.contacts+1; item.last_at:=at_time;
      elsif p_action='defer' then
        day:=ah_contacts.date_value(extra->>'due'); tm:=nullif(extra->>'time','');
        if extra-array['due','time','note']<>'{}'::jsonb or day is null or day<(at_time at time zone 'Europe/Zurich')::date
           or tm !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
           or (extra ? 'note' and jsonb_typeof(extra->'note')<>'string') or length(extra->>'note')>300
          then raise exception 'AH_QUOTE_INVALID'; end if;
        item.note:=coalesce(extra->>'note',item.note);
      else
        if (p_action='lost' and (extra-'reason'<>'{}'::jsonb or coalesce(extra->>'reason','') not in
          ('','price','competitor','sold','later','silent','other'))) or (p_action<>'lost' and extra<>'{}'::jsonb)
          then raise exception 'AH_QUOTE_INVALID'; end if;
        item.state:=case when p_action='reopen' then 'open' else p_action end;
        item.reason:=coalesce(extra->>'reason','');
        item.closed_at:=case when p_action<>'reopen' then at_time end;
      end if;
      update ah_core.quote_followups set revision=rev+1,changed=at_time,contacts=item.contacts,last_at=item.last_at,
        due=day,due_time=tm,note=item.note,state=item.state,reason=item.reason,closed_at=item.closed_at,
        undo_actor=case when previous is not null then p_actor end,undo_before=previous
        where garage=p_garage and job=jid;
    end if;
  end if;
  insert into ah_core.quote_events(garage,request_id,actor,action,fingerprint,job,revision,channel,created)
    values(p_garage,p_request_id,p_actor,p_action,fingerprint_value,jid,rev+1,ch,at_time);
  return ah_core.quote_state(p_garage);
end $$;

-- Die Kontaktverwaltung hält bereits die Garagensperre und prüft Empfänger,
-- Einwilligung, Text und Freigabe. Nur für diese Rückfragen kommt die Prüfung
-- der versandten Fassung hinzu, auch bei Aufruf aus der Kontaktübersicht.
create function ah_core.quote_contact() returns trigger
language plpgsql security definer set search_path='' as $$
declare q ah_core.quote_followups; a jsonb; drafted timestamptz; matching integer;
begin
  select min(e.at) into drafted from ah_contacts.events e
    where e.garage=new.garage and e.proposal=new.id and e.action='draft';
  select t.* into q from ah_core.quote_followups t
    join ah_vehicles.heads h on h.garage=t.garage and h.vehicle=t.vehicle and h.owner_rev=t.owner_rev
    where t.garage=new.garage and t.job::text=new.payload->>'job' and t.customer::text=new.payload->>'customer'
      and t.vehicle::text=new.payload->>'vehicle' and t.state='open' and t.sent_at<=drafted and t.changed<=drafted;
  if found then
    select count(*),jsonb_agg(x)->0 into matching,a
    from public.ah_workshops w cross join lateral jsonb_array_elements(w.document->'auftraege') x
    where w.garage_id=q.garage and x->>'id'=q.job::text;
  end if;
  if q.job is null or matching<>1 or a->>'status' is distinct from 'offerte'
     or q.basis is distinct from ah_approvals.basis(a) or not ah_approvals.current_owner(q.garage,a)
     or exists(select from ah_core.quote_approval(q.garage,q.job,q.basis) r where r.decision is not null) then
    if new.status='claimed' then raise exception 'AH_QUOTE_CHANGED'; end if;
    -- Ein tatsächlich erfolgter Versand bleibt in der Kontakthistorie,
    -- auch wenn die Offerte inzwischen geändert oder geschlossen wurde.
    return new;
  end if;
  if new.status='confirmed' then
    perform ah_core.ah_quote_followups(q.garage,auth.uid(),'contact',jsonb_build_object(
      'job',q.job,'customer',q.customer,'vehicle',q.vehicle,'revision',q.revision,'channel',new.payload->>'channel'),new.claim);
  end if;
  return new;
end $$;
revoke all on function ah_core.quote_contact() from public,anon,authenticated;
create trigger ah_quote_contact after update of status on ah_contacts.proposals
for each row when (new.payload->>'purpose'='job_message' and new.payload->>'topic'='quote_followup'
  and ((old.status='approved' and new.status='claimed') or (old.status='claimed' and new.status='confirmed')))
execute function ah_core.quote_contact();

create function public.ah_quote_followups(p_garage text,p_actor uuid,p_action text,
  p_data jsonb default '{}',p_request_id uuid default null)
returns jsonb language sql security invoker set search_path='' as $$
  select ah_core.ah_quote_followups(p_garage,p_actor,p_action,p_data,p_request_id)
$$;
revoke all on function ah_core.ah_quote_followups(text,uuid,text,jsonb,uuid),
  public.ah_quote_followups(text,uuid,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function ah_core.ah_quote_followups(text,uuid,text,jsonb,uuid),
  public.ah_quote_followups(text,uuid,text,jsonb,uuid) to authenticated;

-- Der bestehende Dispatcher prüft vor diesem Zweig die aktive Inhaberschaft.
do $dispatcher$
declare def text:=pg_get_functiondef('public.ah_operation_rpc(text,uuid,text,jsonb)'::regprocedure);
  needle text:=$n$    when 'ah_supplier_returns' then$n$;
begin
  if strpos(def,needle)=0 then raise exception 'AH_QUOTE_DISPATCHER_REVIEW'; end if;
  execute replace(def,needle,$r$    when 'ah_quote_followups' then
      if p_args-array['p_garage','p_actor','p_action','p_data','p_request_id']<>'{}'::jsonb
         or not p_args ?& array['p_garage','p_actor','p_action'] then raise exception 'AH_OPERATION_ARGUMENTS'; end if;
      answer:=public.ah_quote_followups(p_args->>'p_garage',(p_args->>'p_actor')::uuid,p_args->>'p_action',
        coalesce(p_args->'p_data','{}'),(p_args->>'p_request_id')::uuid);
    when 'ah_supplier_returns' then$r$);
end $dispatcher$;

alter function ah_billing.archive() rename to archive_before_quote_followups;
revoke all on function ah_billing.archive_before_quote_followups() from public,anon,authenticated;
create function ah_billing.archive() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a jsonb:=ah_billing.archive_before_quote_followups();
begin
  if not exists(select from public.profile where id=auth.uid() and aktiv is true and rolle='admin')
    then return a; end if;
  return a||jsonb_build_object('quoteFollowups',ah_core.quote_state(a->>'garage'));
end $$;
revoke all on function ah_billing.archive() from public,anon,authenticated;
grant execute on function ah_billing.archive() to authenticated;
notify pgrst,'reload schema';
commit;
