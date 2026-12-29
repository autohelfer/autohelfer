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

-- Getrennter Änderungsweg für begründete Leitungsentscheide. Keine Geldüberweisung.
create function ah_billing.settle(g text, actor_id uuid, req uuid, payload jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
  src ah_billing.bills; dst ah_billing.bills;
  row_in jsonb:=payload->'rows'->0;
  kind text:=row_in->>'kind'; d date:=(row_in->>'day')::date;
  cents bigint:=(row_in->>'cents')::bigint;
  reason text:=btrim(row_in->>'reason'); proof text:=btrim(row_in->>'proof');
  next_rev bigint; e jsonb; other jsonb;
  account text:=upper(regexp_replace(row_in->>'account','[[:space:]]','','g'));
  bank_key text;
begin
  if payload->>'garage' is distinct from g or payload->>'actor' is distinct from actor_id::text or
     not exists(select from public.profile where id=actor_id and rolle='admin' and aktiv is true) or
     exists(select from ah_core.operation_pairs p where (p.base=g or p.live=g) and p.owner_id<>actor_id)
    then raise exception 'AH_FIN_ROLE' using errcode='42501';end if;
  if jsonb_array_length(payload->'rows') is distinct from 1 or
     coalesce(kind,'') not in ('extra','refund','reverse','transfer','credit','loss','waive','hold') or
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
                       'reason',reason,'proof',proof,'method',case when kind='extra' then row_in->>'method' end);
  if kind='hold' then
    -- Zuerst den bestehenden Stornoweg einschliesslich Auftrag und Leistungszusagen
    -- durchlaufen. Das Geld bleibt auf dem Beleg. Keine künstliche Auszahlung.
    if src.body->>'status' not in ('ausstehend','mahnung','bezahlt') or
       coalesce((src.body->>'geloescht')::boolean,false) or src.body->>'kundeId' is null or
       (src.body->>'bezahlt')::numeric is distinct from cents::numeric/100 or
       coalesce((src.body->>'minderung')::numeric,0)<>0 then raise exception 'AH_FIN_STATE';end if;
    perform ah_billing.write_book_before_settlements(gen_random_uuid(),jsonb_build_object('action','change',
      'since',src.rev,'rows',jsonb_build_array(src.body||jsonb_build_object('_rev',src.rev,'status','storniert','updatedAt',e->'at'))));
    update ah_billing.bills set body=body||jsonb_build_object('held',true,
      'finEvents',coalesce(body->'finEvents','[]')||jsonb_build_array(e)) where garage=g and id=src.id;
    insert into ah_billing.receipts values(g,req,actor_id,payload);
    return ah_billing.read_book(coalesce((payload->>'since')::bigint,-1));
  end if;
  update ah_billing.books set revision=revision+1 where garage=g returning revision into next_rev;
  if kind='transfer' then
    select * into dst from ah_billing.bills where garage=g and id=(row_in->>'target')::bigint for update;
    if dst.id is null or dst.id=src.id or dst.rev is distinct from (row_in->>'targetRev')::bigint
       or d<coalesce((dst.body->>'datum')::date,'infinity') then raise exception 'AH_BILL_CONFLICT';end if;
    if src.body->>'held'='true' and dst.body->>'kundeId' is distinct from src.body->>'kundeId'
      then raise exception 'AH_FIN_CUSTOMER';end if;
    other:=e||jsonb_build_object('kind','receive','other',src.id);
    e:=e||jsonb_build_object('other',dst.id);
    update ah_billing.bills set body=ah_billing.settle_event(dst.body,other),rev=next_rev where garage=g and id=dst.id;
  end if;
  update ah_billing.bills set body=ah_billing.settle_event(src.body,e),rev=next_rev where garage=g and id=src.id;
  insert into ah_billing.receipts values(g,req,actor_id,payload);
  return ah_billing.read_book(coalesce((payload->>'since')::bigint,-1));
end $$;
revoke all on function ah_billing.due_amount(jsonb,boolean),ah_billing.settle_event(jsonb,jsonb),
  ah_billing.settle(text,uuid,uuid,jsonb) from public,anon,authenticated;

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
  if op='settle' then return ah_billing.settle(g,actor_id,request_id,payload);end if;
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
commit;
