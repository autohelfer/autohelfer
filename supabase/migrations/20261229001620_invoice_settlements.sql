-- FIN-01. Die bestehende RPC und der Dispatcher für den Echtbetrieb bleiben erhalten.
-- Historische Belege bleiben unangetastet. Neue Bewegungen sind Teil der Belegrevision.
begin;

create function ah_billing.due_amount(b jsonb, with_fee boolean default true) returns numeric
language plpgsql immutable set search_path='' as $$
declare
  total numeric:=coalesce((b->>'total')::numeric,coalesce((b->>'subtotal')::numeric,(b->>'betrag')::numeric)+(coalesce((b->>'mwstBetrag')::numeric,0)));
  stage text:=b->>'mahnstufe';
  fee numeric:=0;
begin
  if total is null or total<=0 then raise exception 'AH_FIN_AMOUNT';end if;
  if with_fee and coalesce(stage,'0') not in ('0','') then
    stage:=case stage when 'erinnerung' then '1' else replace(stage,'mahnung','') end;
    fee:=nullif(b->'snapshot'->'firma'->>('mahnung'||stage||'_gebuehr'),'')::numeric;
    if stage not in ('1','2','3') or fee is null or fee<0 then raise exception 'AH_FIN_POLICY';end if;
    if b->>'waivedStage'=stage then fee:=greatest(0,fee-(b->>'waived')::numeric);end if;
  end if;
  return round((total+fee)*20)/20-coalesce((b->>'minderung')::numeric,0);
end $$;

-- Bei Ausstellung zusätzliche Serverzeit nur für neue Zahlungseingänge setzen.
-- Der historische Import muss bytegleich wiederholbar bleiben.
create function ah_billing.initial_payment() returns trigger
language plpgsql set search_path='' as $$
begin
  if current_setting('autohelfer.invoice_action',true)='issue' and new.body->>'status'='bezahlt' then
    new.body:=jsonb_set(new.body,'{zahlungen,0}',new.body#>'{zahlungen,0}'||
      jsonb_build_object('actor',auth.uid(),'erfasstAm',clock_timestamp()));
  end if;
  return new;
end $$;
revoke all on function ah_billing.initial_payment() from public,anon,authenticated;
create trigger ah_initial_payment before insert on ah_billing.bills
for each row execute function ah_billing.initial_payment();

create or replace function ah_billing.record_payment() returns trigger
language plpgsql set search_path='' as $$
declare
  paid_before numeric:=coalesce(nullif(old.body->>'bezahlt','')::numeric,0);
  delta numeric:=coalesce(nullif(new.body->>'bezahlt','')::numeric,0)-paid_before;
  history jsonb:=coalesce(old.body->'zahlungen','[]');
begin
  if delta=0 then return new; end if;
  if paid_before>0 and history='[]'::jsonb then
    history:=jsonb_build_array(jsonb_build_object('betrag',paid_before,'art',coalesce(old.body->>'zahlungsart','Übernommener Betrag'),
      'datum',old.body->>'bezahltAm'));
  end if;
  new.body:=jsonb_set(new.body,'{zahlungen}',history||jsonb_build_array(jsonb_build_object(
    'betrag',delta,'erfasstAm',clock_timestamp(),'actor',auth.uid(),'art',coalesce(new.body->>'zahlungsart','Einzahlung'),
    'datum',coalesce(new.body->>'bezahltAm',to_char(now() at time zone 'Europe/Zurich','YYYY-MM-DD')))));
  return new;
end $$;

-- Die Bewegung bleibt auch nach einer Korrektur sichtbar. Bei Umbuchungen entstehen
-- zwei verknüpfte Einträge in derselben Transaktion. Der Zahlungstrigger führt
-- die vorhandene Historie einschliesslich älterer Summenbelege weiter.
create function ah_billing.settle_event(b jsonb, e jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
  kind text:=e->>'kind';
  amount numeric:=(e->>'cents')::numeric/100;
  paid numeric:=coalesce((b->>'bezahlt')::numeric,0);
  held boolean:=coalesce((b->>'held')::boolean,false) and b->>'status'='storniert';
  due numeric:=case when held then 0 else ah_billing.due_amount(b) end;
  delta numeric:=0;
  label text;
begin
  if (held and kind not in ('refund','transfer')) or
     (not held and b->>'status' not in ('ausstehend','mahnung','bezahlt')) or paid<0 or
     (b->>'status'='bezahlt' and paid<due) or coalesce((b->>'geloescht')::boolean,false)
     then raise exception 'AH_FIN_STATE';end if;
  case kind
    when 'extra' then
      if paid+amount<=due then raise exception 'AH_FIN_AMOUNT';end if;
      delta:=amount; label:=e->>'method';
    when 'refund' then delta:=-amount; label:='Rückzahlung';
    when 'reverse' then delta:=-amount; label:='Gegenbuchung';
    when 'transfer' then delta:=-amount; label:='Umbuchung ausgehend';
    when 'receive' then
      if amount>due-paid then raise exception 'AH_FIN_AMOUNT';end if;
      delta:=amount; label:='Umbuchung eingehend';
    when 'waive' then
      if paid<ah_billing.due_amount(b,false) or amount<>due-paid then raise exception 'AH_FIN_AMOUNT';end if;
      b:=b||jsonb_build_object('waived',amount,'waivedStage',replace(replace(b->>'mahnstufe','erinnerung','1'),'mahnung',''));
      due:=due-amount;
    when 'credit','loss' then
      if amount>ah_billing.due_amount(b,false) or (kind='loss' and amount>ah_billing.due_amount(b,false)-paid) then
        raise exception 'AH_FIN_AMOUNT';end if;
      b:=b||jsonb_build_object('minderung',coalesce((b->>'minderung')::numeric,0)+amount);
      due:=due-amount;
    else raise exception 'AH_FIN_KIND';
  end case;
  if paid+delta<0 then raise exception 'AH_FIN_AMOUNT';end if;
  if delta<>0 then
    paid:=paid+delta;
    b:=b||jsonb_build_object('bezahlt',paid,'bezahltAm',e->>'day','zahlungsart',label);
  end if;
  return b||jsonb_build_object('finEvents',coalesce(b->'finEvents','[]')||jsonb_build_array(e),
    'updatedAt',e->'at','status',case when held then 'storniert' when paid>=due then 'bezahlt'
      when coalesce(b->>'mahnstufe','0') not in ('','0') then 'mahnung' else 'ausstehend' end);
end $$;

-- Persönliche Finanzrechte werden ausschliesslich durch die Datenbankverwaltung
-- vergeben. Kein Client kann sich selbst zur Geschäftsleitung erklären.
create table ah_billing.finance_access(
  garage text not null references public.ah_workshops(garage_id),
  actor uuid not null references public.profile(id),
  may_enter boolean not null default false,
  may_approve boolean not null default false,
  primary key(garage,actor)
);
create table ah_billing.finance_requests(
  garage text not null references public.ah_workshops(garage_id),
  id uuid not null,
  entry jsonb not null,
  author uuid not null, author_name text not null,
  created timestamptz not null default clock_timestamp(),
  status text not null default 'pending' check(status in ('pending','applying','approved','rejected','withdrawn')),
  reviewer uuid, reviewer_name text, decided timestamptz, decision_note text,
  applying_xid xid8,
  primary key(garage,id),
  check(status in ('pending','withdrawn') or author<>reviewer),
  check((status='applying')=(applying_xid is not null))
);
create index finance_pending on ah_billing.finance_requests(garage,status,created);
alter table ah_billing.finance_requests enable row level security;
alter table ah_billing.finance_access enable row level security;
revoke all on ah_billing.finance_requests,ah_billing.finance_access from public,anon,authenticated;

-- Der bestehende Stornoweg ruft den Werkstatt- und Fahrzeugabgleich auf.
-- Nur innerhalb der laufenden Buchung eines fremden, unveränderten Antrags
-- darf er den zugehörigen Echtbetrieb sehen. Der Zustand 'applying' wird
-- nie separat bestätigt. Der aktuelle Transaktionsschlüssel gilt nur hier.
do $scope$
declare
  fn text:=pg_get_functiondef('ah_core.operation_context()'::regprocedure);
  needle text:='o.owner_id=auth.uid() and o.configured_at is not null';
begin
  if strpos(fn,needle)=0 or strpos(fn,'finance_requests')<>0 then raise exception 'AH_FIN_SCOPE_REVIEW';end if;
  execute replace(fn,needle,$sql$o.configured_at is not null and
        (o.owner_id=auth.uid() or exists(
          select 1 from ah_billing.finance_requests q
          join ah_billing.finance_access a on a.garage=q.garage and a.actor=q.reviewer and a.may_approve
          where q.garage=o.live and q.reviewer=auth.uid() and q.author<>auth.uid()
            and q.status='applying' and q.entry->>'kind'='hold'
            and q.applying_xid=pg_current_xact_id_if_assigned()
        ))$sql$);
end $scope$;

-- Getrennter Änderungsweg für begründete Leitungsentscheide. Keine Geldüberweisung.
create function ah_billing.settle(g text, actor_id uuid, req uuid, row_in jsonb, submission jsonb, preview boolean)
returns void language plpgsql set search_path='' as $$
declare
  src ah_billing.bills; dst ah_billing.bills;
  kind text:=row_in->>'kind'; d date:=(row_in->>'day')::date;
  cents bigint:=(row_in->>'cents')::bigint;
  reason text:=btrim(row_in->>'reason'); proof text:=btrim(row_in->>'proof');
  next_rev bigint; e jsonb; other jsonb;
  account text:=upper(regexp_replace(row_in->>'account','[[:space:]]','','g'));
  bank_key text;
begin
  if actor_id is distinct from auth.uid() or preview is null then raise exception 'AH_FIN_ROLE';end if;
  if coalesce(kind,'') not in ('extra','refund','reverse','transfer','credit','loss','waive','hold') or
     cents is null or cents not between 1 and 99999999999 or cents%5<>0 or
     jsonb_typeof(row_in->'proof') is distinct from 'string' or jsonb_typeof(row_in->'reason') is distinct from 'string' or
     reason!~'[^[:space:]]' or proof!~'[^[:space:]]' or
     coalesce(length(reason),0) not between 3 and 240 or coalesce(length(proof),0) not between 2 and 100 or
     (kind='extra' and coalesce(row_in->>'method','') not in ('Bar','Twint','Karte','Überweisung'))
    then raise exception 'AH_FIN_INPUT';end if;
  select * into src from ah_billing.bills where garage=g and id=(row_in->>'id')::bigint for update;
  if src.id is null or src.rev is distinct from (row_in->>'rev')::bigint then raise exception 'AH_BILL_CONFLICT';end if;
  if not isfinite(d) or d is null or d>(now() at time zone 'Europe/Zurich')::date or d<coalesce((src.body->>'datum')::date,'infinity')
     then raise exception 'AH_FIN_DATE';end if;
  if exists(select from ah_billing.bills b cross join lateral jsonb_array_elements(b.body->'finEvents') x
      where b.garage=g and (b.id=src.id or kind in ('extra','refund','credit'))
        and lower(x->>'proof')=lower(proof) and x->>'kind'=kind) then raise exception 'AH_FIN_DUPLICATE';end if;
  -- Auch manuell belegte Mehrzahlungen gegen die Kennungen aus camt.053 prüfen.
  if kind='extra' and row_in->>'method'='Überweisung' then
    if account is null or account!~'^(CH|LI)[0-9]{7}[0-9A-Z]{12}$' or upper(proof) in ('NOTPROVIDED','NONREF','UNKNOWN','N/A')
      then raise exception 'AH_FIN_INPUT';end if;
    bank_key:=encode(sha256(convert_to(account||'|'||proof,'UTF8')),'hex');
    if exists(select from ah_billing.bank_matches where garage=g and fingerprint=bank_key)
      then raise exception 'AH_FIN_DUPLICATE';end if;
  end if;
  e:=jsonb_build_object('id',req,'actor',actor_id,'name',public._ah_context()->>'name','bankKey',bank_key,'at',clock_timestamp(),'kind',kind,'day',d,'cents',cents,
                       'reason',reason,'proof',proof,'method',case when kind='extra' then row_in->>'method' end)||coalesce(submission,'{}'::jsonb);
  if kind='hold' then
    -- Zuerst den bestehenden Stornoweg einschliesslich Auftrag und Leistungszusagen
    -- durchlaufen. Das Geld bleibt auf dem Beleg. Keine künstliche Auszahlung.
    if src.body->>'status' not in ('ausstehend','mahnung','bezahlt') or
       coalesce((src.body->>'geloescht')::boolean,false) or src.body->>'kundeId' is null or
       (src.body->>'bezahlt')::numeric is distinct from cents::numeric/100 or
       coalesce((src.body->>'minderung')::numeric,0)<>0 then raise exception 'AH_FIN_STATE';end if;
    if preview then return;end if;
    perform ah_billing.write_book_before_settlements(gen_random_uuid(),jsonb_build_object('action','change',
      'since',src.rev,'rows',jsonb_build_array(src.body||jsonb_build_object('_rev',src.rev,'status','storniert','updatedAt',e->'at'))));
    update ah_billing.bills set body=body||jsonb_build_object('held',true,
      'finEvents',coalesce(body->'finEvents','[]')||jsonb_build_array(e)) where garage=g and id=src.id;
    return;
  end if;
  if not preview then
    update ah_billing.books set revision=revision+1 where garage=g returning revision into next_rev;
  end if;
  if kind='transfer' then
    select * into dst from ah_billing.bills where garage=g and id=(row_in->>'target')::bigint for update;
    if dst.id is null or dst.id=src.id or dst.rev is distinct from (row_in->>'targetRev')::bigint
       or d<coalesce((dst.body->>'datum')::date,'infinity') then raise exception 'AH_BILL_CONFLICT';end if;
    if src.body->>'held'='true' and dst.body->>'kundeId' is distinct from src.body->>'kundeId'
      then raise exception 'AH_FIN_CUSTOMER';end if;
    other:=e||jsonb_build_object('kind','receive','other',src.id);
    e:=e||jsonb_build_object('other',dst.id);
    dst.body:=ah_billing.settle_event(dst.body,other);
    if not preview then update ah_billing.bills set body=dst.body,rev=next_rev where garage=g and id=dst.id;end if;
  end if;
  src.body:=ah_billing.settle_event(src.body,e);
  if not preview then update ah_billing.bills set body=src.body,rev=next_rev where garage=g and id=src.id;end if;
end $$;
revoke all on function ah_billing.due_amount(jsonb,boolean),ah_billing.settle_event(jsonb,jsonb),
  ah_billing.settle(text,uuid,uuid,jsonb,jsonb,boolean) from public,anon,authenticated;

-- Die frühere Funktion verwendet ihren Namen als Parameterqualifikation.
-- Beim Umbenennen auch diesen Verweis ändern, die Fahrzeugprüfung bleibt erhalten.
do $$
declare def text;
begin
  alter function ah_billing.write_book(uuid,jsonb) rename to write_book_before_settlements;
  def:=pg_get_functiondef('ah_billing.write_book_before_settlements(uuid,jsonb)'::regprocedure);
  execute replace(def,'write_book.request_id','write_book_before_settlements.request_id');
end $$;
revoke all on function ah_billing.write_book_before_settlements(uuid,jsonb) from public,anon,authenticated;

create function ah_billing.write_book(request_id uuid,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  ctx jsonb:=public._ah_context(); g text:=ctx->>'garage'; actor_id uuid:=auth.uid();
  prior ah_billing.receipts; op text:=payload->>'action'; item jsonb; old_bill jsonb;
  paid numeric; prev numeric; pay_day date; due numeric; method text;
begin
  if (ctx->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
  if request_id is null or jsonb_typeof(payload->'rows') is distinct from 'array' or
     jsonb_array_length(payload->'rows') not between 1 and 500 then raise exception 'AH_BAD_BILL';end if;
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  select * into prior from ah_billing.receipts r where garage=g and r.request_id=write_book.request_id;
  if found then
    if prior.actor<>actor_id or prior.payload<>payload then raise exception 'AH_REQUEST_REUSED';end if;
    return ah_billing.read_book(-1);
  end if;
  if op='settle' then raise exception 'AH_FIN_REVIEW';end if;
  for item in select value from jsonb_array_elements(payload->'rows') loop
    if op in ('issue','import') and item ?| array['finEvents','minderung','waived','waivedStage','held'] then raise exception 'AH_FIN_INPUT';end if;
    if op='import' then continue;end if;
    if item?'bezahlt' and jsonb_typeof(item->'bezahlt') not in ('number','string')
      then raise exception 'AH_FIN_INPUT';end if;
    paid:=coalesce((item->>'bezahlt')::numeric,0);prev:=0;
    if op='change' then
      select body into old_bill from ah_billing.bills where garage=g and id=(item->>'id')::bigint
        and rev=(item->>'_rev')::bigint;
      if not found then raise exception 'AH_BILL_CONFLICT';end if;
      prev:=coalesce((old_bill->>'bezahlt')::numeric,0);
      if item->>'status'='storniert' and (prev<>0 or paid<>0 or old_bill->>'status'='bezahlt'
         or coalesce((old_bill->>'minderung')::numeric,0)>0) then raise exception 'AH_FIN_CANCEL';end if;
      if item->'mahnstufe' is distinct from old_bill->'mahnstufe' and
         (old_bill->>'status'='bezahlt' or (prev>=ah_billing.due_amount(old_bill,false) and
           ah_billing.due_amount(old_bill)>prev and ah_billing.due_amount(item)<ah_billing.due_amount(old_bill)))
        then raise exception 'AH_FIN_WAIVE';end if;
      if paid=prev then
        if item->>'status' in ('mahnung','ausstehend') and
           item->'mahnstufe' is distinct from old_bill->'mahnstufe' and
           (paid>=ah_billing.due_amount(item) or
             ((item->>'status'='mahnung')<>(coalesce(item->>'mahnstufe','0') not in ('0','')))) then
          raise exception 'AH_FIN_STATE';end if;
        if (item->'bezahltAm' is distinct from old_bill->'bezahltAm' or item->'zahlungsart' is distinct from old_bill->'zahlungsart')
          then raise exception 'AH_FIN_INPUT';end if;
        if item->>'status' is distinct from old_bill->>'status' and item->>'status'<>'storniert' then
          if old_bill->>'status'='bezahlt' or (item->>'status'='bezahlt' and
            (item->'mahnstufe' is not distinct from old_bill->'mahnstufe' or paid<ah_billing.due_amount(item))) then
            raise exception 'AH_FIN_STATE';end if;
        end if;
        continue;
      end if;
      if old_bill->>'status' not in ('ausstehend','mahnung') or
         item->'mahnstufe' is distinct from old_bill->'mahnstufe' or
         item->'mahnung_log' is distinct from old_bill->'mahnung_log' then raise exception 'AH_FIN_STATE';end if;
    elsif op='issue' then
      if item ?| array['mahnstufe','mahnung_log'] then raise exception 'AH_FIN_INPUT';end if;
      if item->>'status'='ausstehend' and paid=0 and not(item ?| array['zahlungen','zahlungsart','bezahltAm']) then continue;end if;
      if item->>'status'<>'bezahlt' or paid is distinct from (item->>'total')::numeric or
        item->'zahlungen' is distinct from jsonb_build_array(jsonb_build_object('betrag',paid,'datum',item->>'bezahltAm','art',item->>'zahlungsart'))
        then raise exception 'AH_FIN_INPUT';end if;
    end if;
    method:=item->>'zahlungsart'; pay_day:=(item->>'bezahltAm')::date;
    if not isfinite(pay_day) or pay_day is null or pay_day>(now() at time zone 'Europe/Zurich')::date or
       pay_day<coalesce((item->>'datum')::date,'infinity') then raise exception 'AH_FIN_DATE';end if;
    if coalesce(method,'') not in ('Bar','Twint','Karte','Überweisung') and not
      (coalesce(method,'')='camt.053' and exists(select from ah_billing.bank_matches bm where bm.garage=g and
        bm.bill=(item->>'id')::bigint and bm.bill_revision=(item->>'_rev')::bigint and bm.recorded>=transaction_timestamp() and bm.amount=paid-prev and bm.booked=pay_day)) then raise exception 'AH_FIN_INPUT';end if;
    due:=ah_billing.due_amount(item);
    if paid<=prev or paid>due or (paid-prev)*20<>trunc((paid-prev)*20) or
       item->>'status' is distinct from (case when paid=due then 'bezahlt' else old_bill->>'status' end)
      then raise exception 'AH_FIN_AMOUNT';end if;
  end loop;
  perform set_config('autohelfer.invoice_action',op,true);
  return ah_billing.write_book_before_settlements(request_id,payload);
end $$;
revoke all on function ah_billing.write_book(uuid,jsonb) from public,anon,authenticated;
grant execute on function ah_billing.write_book(uuid,jsonb) to authenticated;
create or replace function public.ah_invoice_commit(p_request_id uuid,p_payload jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select ah_billing.write_book(p_request_id,p_payload) $$;

-- Jede Bankkennung bleibt je Garage einmalig (Primärschlüssel). Wird die
-- Rechnung durch eine belegte Korrektur erneut offen, darf ein neuer Eingang
-- nur einmal auf die nun gültige Revision gebucht werden. Alte Zuordnungen
-- behalten ihre Werte, ohne ihnen nachträglich eine Revision zuzuschreiben.
alter table ah_billing.bank_matches
  add column bill_revision bigint,
  add constraint bank_matches_bill_revision_key unique(garage,bill,bill_revision),
  drop constraint bank_matches_garage_bill_key;

-- Bei Restzahlungen und Korrekturen muss der Benutzer die Buchung einzeln prüfen.
-- Kontobewegung und Belegänderung werden zusammen bestätigt oder zurückgerollt.
create or replace function ah_billing.reconcile(p_entries jsonb,p_since bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c jsonb:=public._ah_context();g text:=c->>'garage';e jsonb;r ah_billing.bills;
  changes jsonb:='[]';d date; amt numeric;q text; paid numeric; due numeric;
begin
 if (c->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';end if;
 if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) not between 1 and 250 then
    raise exception 'AH_BANK_INVALID';end if;
 perform pg_advisory_xact_lock(hashtextextended(g,0));
 for e in select value from jsonb_array_elements(p_entries) loop
   select * into r from ah_billing.bills b where b.garage=g and b.id=(e->>'id')::bigint;
   d:=(e->>'date')::date;amt:=(e->>'amount')::numeric;q:=e->>'qrr';
   if r.id is null or r.rev is distinct from (e->>'rev')::bigint or coalesce(r.body->>'status','') not in ('ausstehend','mahnung')
      or coalesce((r.body->>'geloescht')::boolean,false)
      or amt is null or amt<=0 or round(amt,2)<>amt or (e->>'currency') is distinct from 'CHF'
      or q is null or q!~'^[0-9]{27}$' or r.body->>'qrr' is distinct from q
      or d is null or nullif(r.body->>'datum','') is null or d<(r.body->>'datum')::date or d>(now() at time zone 'Europe/Zurich')::date
      or (select count(*) from ah_billing.bills b where b.garage=g and b.body->>'qrr'=q)<>1
      then raise exception 'AH_BANK_CONFLICT'; end if;
   paid:=coalesce((r.body->>'bezahlt')::numeric,0);
   due:=ah_billing.due_amount(r.body);
   if amt<>due-paid or (paid<>0 or due is distinct from (r.body->>'total')::numeric
      or r.body?'finEvents' or exists(select from ah_billing.bank_matches m where m.garage=g and m.bill=r.id))
      and e->'reviewed' is distinct from 'true'::jsonb then raise exception 'AH_BANK_CONFLICT';end if;
   if exists(select from ah_billing.bills b cross join lateral jsonb_array_elements(b.body->'finEvents') x
       where b.garage=g and x->>'bankKey'=e->>'key') then raise exception 'AH_BANK_DUPLICATE';end if;
   insert into ah_billing.bank_matches(garage,bill,bill_revision,fingerprint,amount,booked,actor)
     values(g,r.id,r.rev,e->>'key',amt,d,(c->>'actor')::uuid) on conflict do nothing;
   if not found then raise exception 'AH_BANK_DUPLICATE';end if;
   changes:=changes||jsonb_build_array(r.body||jsonb_build_object('_rev',r.rev,'status','bezahlt','bezahlt',paid+amt,
     'bezahltAm',d,'zahlungsart','camt.053','updatedAt',clock_timestamp()));
 end loop;
 return ah_billing.write_book(gen_random_uuid(),jsonb_build_object('action','change','rows',changes,'since',p_since));
end $$;

-- Korrekturen haben einen eigenen, eng begrenzten Zugang. Ein Antrag ist
-- unveränderlich. Eine Entscheidung referenziert nur seine gespeicherte ID.
create function ah_billing.finance_review(p_actor uuid,p_garage text,p_action text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid(); home text; person text; g text:=p_garage;
  pair ah_core.operation_pairs; rights ah_billing.finance_access;
  q ah_billing.finance_requests; b ah_billing.bills;
  request_key uuid; item jsonb:=p_input->'entry'; reason text;
  can_enter boolean; can_approve boolean; linked text; decisions jsonb;
  previous_mode text:=coalesce(current_setting('autohelfer.live',true),'');
begin
  if who is null or p_actor is distinct from who or g is null or
     jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text)>4096 then
    raise exception 'AH_FIN_ROLE' using errcode='42501';end if;
  select garage_id::text,btrim(concat_ws(' ',vorname,nachname)) into home,person
    from public.profile where id=who and rolle='admin' and aktiv is true for share;
  if home is null or home like 'live-%' then raise exception 'AH_FIN_ROLE' using errcode='42501';end if;
  select * into pair from ah_core.operation_pairs where base=home for share;
  if g<>home and (g is distinct from pair.live or pair.configured_at is null) then
    raise exception 'AH_FIN_ROLE' using errcode='42501';end if;
  if p_input?'live' then
    if g<>home or pair.configured_at is null or p_input->>'live' is distinct from pair.live then
      raise exception 'AH_FIN_ROLE' using errcode='42501';end if;
    g:=pair.live;
  end if;
  if g=home and pair.configured_at is not null and exists(
    select from ah_billing.finance_access where garage=pair.live and actor=who and (may_enter or may_approve))
    then linked:=pair.live;end if;
  perform pg_advisory_xact_lock(hashtextextended(g,0));
  select * into rights from ah_billing.finance_access where garage=g and actor=who for share;
  can_enter:=pair.base is null or rights.may_enter is true;
  can_approve:=rights.may_approve is true;
  if p_action='state' then
    if not can_enter and not can_approve and g<>home then raise exception 'AH_FIN_ROLE' using errcode='42501';end if;
    select coalesce(jsonb_agg(x.info order by x.pending desc,x.created desc),'[]') into decisions from (
      select r.created,r.status='pending' as pending,
        jsonb_build_object('id',r.id,'entry',r.entry,'author',r.author,'authorName',r.author_name,
          'created',r.created,'status',r.status,'reviewerName',r.reviewer_name,'decided',r.decided,
          'note',r.decision_note,'date',s.body->>'datum','targetDate',t.body->>'datum',
          'stale',s.rev is distinct from (r.entry->>'rev')::bigint or (r.entry->>'kind'='transfer'
            and t.rev is distinct from (r.entry->>'targetRev')::bigint)) info
      from ah_billing.finance_requests r
      left join ah_billing.bills s on s.garage=r.garage and s.id=(r.entry->>'id')::bigint
      left join ah_billing.bills t on t.garage=r.garage and t.id=(r.entry->>'target')::bigint
      where r.garage=g and (can_approve or (can_enter and r.author=who))
        and (r.status='pending' or r.id in (select d.id from ah_billing.finance_requests d
          where d.garage=g and d.status<>'pending' and (can_approve or d.author=who) order by d.decided desc limit 15))
    ) x;
    return jsonb_build_object('garage',g,'linked',linked,'enter',can_enter,'approve',can_approve,
      'mode',case when pair.base is null then 'standard' when g=home then 'test' else 'live' end,'requests',decisions);
  end if;

  -- Ein delegierter Zugang erhält nur den finanziellen Stand einer bestimmten
  -- Rechnung, keine Namen, Kontaktdaten, Positionen oder Werkstattdaten.
  if p_action='lookup' then
    if not can_enter or g=home or p_input->>'number' is null then raise exception 'AH_FIN_ROLE' using errcode='42501';end if;
    select * into b from ah_billing.bills z where z.garage=g and z.id=(p_input->>'id')::bigint;
    if b.id is null or (b.body->>'geloescht')::boolean is true or
       ('R-'||substring(b.body->>'datum',3,2)||lpad(b.id::text,greatest(4,length(b.id::text)),'0')) is distinct from p_input->>'number'
       then raise exception 'AH_BILL_CONFLICT';end if;
    return jsonb_build_object('id',b.id,'_rev',b.rev,'datum',b.body->>'datum','status',b.body->>'status',
      'bezahlt',coalesce((b.body->>'bezahlt')::numeric,0),'held',coalesce((b.body->>'held')::boolean,false),
      'total',ah_billing.due_amount(b.body,false),'fee',ah_billing.due_amount(b.body)-ah_billing.due_amount(b.body,false),
      'reduced',coalesce((b.body->>'minderung')::numeric,0)>0);
  end if;
  request_key:=(p_input->>'id')::uuid;
  if request_key is null then raise exception 'AH_FIN_INPUT';end if;
  select * into q from ah_billing.finance_requests where garage=g and id=request_key for update;
  if p_action='submit' then
    if not can_enter then raise exception 'AH_FIN_ROLE' using errcode='42501';end if;
    if q.id is not null then
      if q.author<>who or q.entry is distinct from item then raise exception 'AH_REQUEST_REUSED';end if;
      return jsonb_build_object('id',q.id,'status',q.status);
    end if;
    if jsonb_typeof(item) is distinct from 'object' or
       item-array['id','rev','kind','day','cents','reason','proof','account','method','target','targetRev']<>'{}'::jsonb or
       (item->>'kind'<>'transfer' and item ?| array['target','targetRev']) or
       (item->>'kind'<>'extra' and item ?| array['account','method']) or
       (item?'account' and item->>'method' is distinct from 'Überweisung') or
       jsonb_typeof(item->'cents') is distinct from 'number' or item->>'cents'!~'^[0-9]+$' or
       coalesce(item->>'day','')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'AH_FIN_INPUT';end if;
    -- Vorprüfung und Freigabe verwenden dieselben fachlichen Regeln.
    perform ah_billing.settle(g,who,request_key,item,null,true);
    if exists(select 1 from ah_billing.finance_requests r where r.garage=g and r.status='pending' and
        r.entry->>'id'=item->>'id' and r.entry->>'rev'=item->>'rev' and r.entry->>'kind'=item->>'kind'
        and lower(btrim(r.entry->>'proof'))=lower(btrim(item->>'proof'))) then raise exception 'AH_FIN_DUPLICATE';end if;
    insert into ah_billing.finance_requests(garage,id,entry,author,author_name) values(g,request_key,item,who,person);
    return jsonb_build_object('id',request_key,'status','pending');
  end if;
  if p_action is null or p_action not in ('approve','reject','withdraw') or q.id is null or
     p_input-array['id','note','live']<>'{}'::jsonb then raise exception 'AH_FIN_INPUT';end if;
  if p_action='withdraw' then
    if not can_enter or q.author<>who then raise exception 'AH_FIN_ROLE' using errcode='42501';end if;
  elsif not can_approve or q.author=who then
    raise exception 'AH_FIN_ROLE' using errcode='42501';
  end if;
  reason:=nullif(btrim(p_input->>'note'),'');
  if p_action='reject' and (reason is null or length(reason) not between 3 and 240 or reason!~'[^[:space:]]')
    then raise exception 'AH_FIN_INPUT';end if;
  if p_action<>'reject' and p_input?'note' then raise exception 'AH_FIN_INPUT';end if;
  if q.status<>'pending' then
    if q.reviewer=who and q.decision_note is not distinct from reason and
      q.status=(case p_action when 'approve' then 'approved' when 'reject' then 'rejected' else 'withdrawn' end)
      then return jsonb_build_object('id',q.id,'status',q.status);end if;
    raise exception 'AH_FIN_DECIDED';
  end if;
  if p_action='approve' then
    perform from public.profile where id=q.author and garage_id::text=home and rolle='admin' and aktiv is true for share;
    if not found then raise exception 'AH_FIN_AUTHOR';end if;
    if pair.base is not null then
      perform from ah_billing.finance_access where garage=g and actor=q.author and may_enter for share;
      if not found then raise exception 'AH_FIN_AUTHOR';end if;
    end if;
    update ah_billing.finance_requests set status='applying',reviewer=who,applying_xid=pg_current_xact_id()
      where garage=g and id=q.id;
    if g<>home and q.entry->>'kind'='hold' then perform ah_core.operation_bind(g,who);end if;
    perform ah_billing.settle(g,who,q.id,q.entry,
      jsonb_build_object('submittedBy',q.author,'submittedName',q.author_name,'submittedAt',q.created),false);
    if g<>home and q.entry->>'kind'='hold' then perform set_config('autohelfer.live',previous_mode,true);end if;
  end if;
  update ah_billing.finance_requests set applying_xid=null,reviewer=who,reviewer_name=person,decided=clock_timestamp(),
    decision_note=reason,status=case p_action when 'approve' then 'approved' when 'reject' then 'rejected' else 'withdrawn' end
    where garage=g and id=q.id returning * into q;
  return jsonb_build_object('id',q.id,'status',q.status);
end $$;
revoke all on function ah_billing.finance_review(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function ah_billing.finance_review(uuid,text,text,jsonb) to authenticated;
create function public.ah_finance_review(p_actor uuid,p_garage text,p_action text,p_input jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select ah_billing.finance_review(p_actor,p_garage,p_action,p_input)
$$;
revoke all on function public.ah_finance_review(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.ah_finance_review(uuid,text,text,jsonb) to authenticated;
commit;
