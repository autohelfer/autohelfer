-- Rechnungen bleiben ausserhalb der an die Werkstatt verteilten Auftragsdaten.
begin;
create schema ah_billing;
revoke all on schema ah_billing from public,anon,authenticated;
grant usage on schema ah_billing to authenticated;

create table ah_billing.books(
 garage text primary key references public.ah_workshops(garage_id),
 revision bigint not null default 0,
 last_id bigint not null default 0,
 legacy boolean not null default false
);
-- Nur die bereits vorhandene Einzelgarage kann die alten, noch nicht
-- garagenbezogenen Browsereinstellungen übernehmen.
insert into ah_billing.books(garage,legacy)
select garage_id,(select count(*) from public.ah_workshops)=1 from public.ah_workshops;
create table ah_billing.bills(
 garage text references ah_billing.books(garage),
 id bigint check(id between 1 and 9007199254740991),
 rev bigint not null,
 body jsonb not null,
 primary key(garage,id)
);
create index ah_bills_order on ah_billing.bills(garage,(body->>'auftragId'));
create table ah_billing.receipts(
 garage text references ah_billing.books(garage),request_id uuid, actor uuid not null,
 payload jsonb not null,primary key(garage,request_id)
);
alter table ah_billing.books enable row level security;
alter table ah_billing.bills enable row level security;
alter table ah_billing.receipts enable row level security;
revoke all on all tables in schema ah_billing from public,anon,authenticated;

-- Wenn alte Rechnungen noch auf einem anderen Gerät liegen, bleiben die
-- bisherigen vierstelligen Nummern für deren Übernahme reserviert.
create function ah_billing.high_water(g text) returns bigint
language sql stable set search_path='' as $$
  select greatest(coalesce((select last_id from ah_billing.books where garage=g),0),
    case when exists(select 1 from public.ah_workshops w
      cross join lateral jsonb_array_elements(w.document->'auftraege') a
      where w.garage_id=g and a->>'status'='fakturiert' and not exists
        (select 1 from ah_billing.bills i where i.garage=g and i.body->>'auftragId'=a->>'id'))
      then 9999 else 0 end)
$$;
create function ah_billing.reference(d date,bid bigint) returns text
language plpgsql immutable set search_path='' as $$
declare n text:=lpad(to_char(d,'YY')||lpad(bid::text,greatest(4,length(bid::text)),'0'),26,'0');
  digits integer[]:=array[0,9,4,6,8,2,7,1,3,5]; carry integer:=0; i integer;
begin
 for i in 1..26 loop carry:=digits[1+(carry+substr(n,i,1)::int)%10]; end loop;
 return n||((10-carry)%10)::text;
end $$;

create function ah_billing.read_book(since bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c jsonb:=public._ah_context(); g text:=c->>'garage'; b ah_billing.books;
begin
 select * into b from ah_billing.books where garage=g;
 if since=-2 then
   return jsonb_build_object('legacy',coalesce(b.legacy,false) or
      (not exists(select 1 from public.ah_workshops) and (c->>'admin')::boolean));
 end if;
 if (c->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501'; end if;
 return jsonb_build_object('revision',coalesce(b.revision,0),'last',ah_billing.high_water(g),
  'rows',case when coalesce(b.revision,0)>since then coalesce((
   select jsonb_agg(i.body||jsonb_build_object('_rev',i.rev) order by i.id)
   from ah_billing.bills i where i.garage=g and i.rev>since),'[]'::jsonb) end);
end $$;

create function ah_billing.valid_qr(s text) returns boolean
language plpgsql immutable set search_path='' as $$
declare n text:=upper(regexp_replace(coalesce(s,''),'[[:space:]]','','g'));
begin
 if n!~'^(CH|LI)[0-9]{2}3[01][0-9]{15}$' then return false; end if;
 return (substr(n,5)||(case left(n,2) when 'CH' then '1217' else '2118' end)||substr(n,3,2))::numeric%97=1;
end $$;

-- Auftragsstatus und Rechnung werden in derselben Transaktion geschrieben.
-- Der bestehende Werkstatt-Lock serialisiert auch konkurrierende Geräte.
create function ah_billing.write_book(request_id uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 c jsonb:=public._ah_context(); g text:=c->>'garage'; doc jsonb; prior ah_billing.receipts;
 op text:=payload->>'action'; item jsonb; bill jsonb; a jsonb; before_bill jsonb;
 t bigint; hi bigint; bid bigint; oldrev bigint; status_new text; copy jsonb;
 edits text[]:=array['updatedAt','bezahlt','bezahltAm','zahlungsart','status','mahnstufe','mahnung_log','sent_log'];
 sub numeric; tax numeric; vat numeric; price numeric; qty numeric; discount numeric; line jsonb;
begin
 if (c->>'admin')::boolean is not true then raise exception 'AH_ADMIN_REQUIRED' using errcode='42501'; end if;
 if request_id is null or coalesce(op,'') not in ('issue','change','import')
   or jsonb_typeof(payload->'rows') is distinct from 'array'
   or jsonb_array_length(payload->'rows') not between 1 and 500
   or (op='issue' and jsonb_array_length(payload->'rows')<>1) then raise exception 'AH_BAD_BILL'; end if;
 perform pg_advisory_xact_lock(hashtextextended(g,0));
 select document into doc from public.ah_workshops where garage_id=g for update;
 if doc is null then raise exception 'AH_IMPORT_REQUIRED'; end if;
 insert into ah_billing.books(garage) values(g) on conflict do nothing;
 select * into prior from ah_billing.receipts r where r.garage=g and r.request_id=write_book.request_id;
 if found then
   if prior.actor<>auth.uid() or prior.payload<>payload then raise exception 'AH_REQUEST_REUSED'; end if;
   return ah_billing.read_book(-1);
 end if;
 select revision+1,last_id into t,hi from ah_billing.books where garage=g;
 for item in select value from jsonb_array_elements(payload->'rows') loop
   status_new:=null;
   bill:=item-'_rev';
   bid:=(bill->>'id')::bigint;
   if bid is null or jsonb_typeof(bill->'id') is distinct from 'number'
      or coalesce(bill->>'status','') not in ('bezahlt','ausstehend','mahnung','storniert')
      or octet_length(bill::text)>6000000 then raise exception 'AH_BAD_BILL'; end if;
   select body,rev into before_bill,oldrev from ah_billing.bills where garage=g and id=bid;
   select x into a from jsonb_array_elements(doc->'auftraege') x where x->>'id'=bill->>'auftragId';
   if op='change' then
     if before_bill is null or oldrev is distinct from (item->>'_rev')::bigint or
        before_bill-edits is distinct from bill-edits or before_bill->>'status'='storniert' then
       raise exception 'AH_BILL_CONFLICT';
     end if;
     if bill->>'status'='storniert' and a->>'status'='fakturiert' and not exists(
        select 1 from ah_billing.bills i where i.garage=g and i.id<>bid and i.body->>'auftragId'=a->>'id'
        and i.body->>'status'<>'storniert') then status_new:='erledigt'; end if;
     update ah_billing.bills set rev=t,body=bill where garage=g and id=bid;
   else
     if before_bill is not null then
       if op='import' and before_bill=bill then continue; end if;
       raise exception 'AH_BILL_CONFLICT';
     end if;
     if a is null or (a->>'kundeId') is distinct from (bill->>'kundeId') or not exists(
        select 1 from jsonb_array_elements(doc->'kunden') k where k->>'id'=a->>'kundeId') then
       raise exception 'AH_BILL_ORDER';
     end if;
     if bill->>'status'<>'storniert' and exists(select 1 from ah_billing.bills i where i.garage=g and
          i.body->>'auftragId'=a->>'id' and i.body->>'status'<>'storniert') then raise exception 'AH_BILL_DUPLICATE'; end if;
     if op='issue' then
       if bid<>ah_billing.high_water(g)+1 then raise exception 'AH_BILL_CONFLICT'; end if;
       if coalesce(a->>'status','') not in ('freigegeben','erledigt') or coalesce((a->>'geloescht')::boolean,false)
          or a->>'auftragstyp'='intern' or a->>'updatedAt' is distinct from payload->>'orderVersion'
          or bill->>'status' not in ('ausstehend','bezahlt') then raise exception 'AH_BILL_ORDER'; end if;
       if not ah_billing.valid_qr(bill#>>'{snapshot,firma,qr_iban}') or
          nullif(btrim(bill#>>'{snapshot,firma,name}'),'') is null or
          nullif(btrim(bill#>>'{snapshot,firma,strasse}'),'') is null or
          nullif(btrim(bill#>>'{snapshot,firma,plz}'),'') is null or
          nullif(btrim(bill#>>'{snapshot,firma,ort}'),'') is null or
          bill->>'qrr' is distinct from ah_billing.reference((bill->>'datum')::date,bid) then raise exception 'AH_BILL_QR'; end if;
       if nullif(bill->>'datum','')::date is null or jsonb_typeof(bill->'positionen') is distinct from 'array'
          or jsonb_array_length(bill->'positionen')=0 then raise exception 'AH_BAD_BILL'; end if;
       sub:=0;
       for line in select value from jsonb_array_elements(bill->'positionen') loop
         price:=(line->>'preis')::numeric; qty:=(line->>'menge')::numeric; discount:=coalesce((line->>'rabatt')::numeric,0);
         if coalesce(price,-1)<0 or coalesce(qty,0)<=0 or discount not between 0 and 100
            or nullif(btrim(line->>'beschreibung'),'') is null or
            round(round(price*qty,2)*(100-discount)/100,2) is distinct from (line->>'zwischensumme')::numeric
            then raise exception 'AH_BAD_BILL'; end if;
         sub:=sub+(line->>'zwischensumme')::numeric;
       end loop;
       vat:=(bill->>'mwst')::numeric; tax:=round(sub*vat/5)/20;
       if sub<=0 or vat is null or vat not between 0 and 100 or sub is distinct from (bill->>'subtotal')::numeric
          or tax is distinct from (bill->>'mwstBetrag')::numeric or round((sub+tax)*20)/20 is distinct from (bill->>'total')::numeric
          then raise exception 'AH_BAD_BILL'; end if;
       status_new:='fakturiert';
     elsif bill->>'status'<>'storniert' and a->>'status' in ('erledigt','freigegeben') then
       status_new:='fakturiert';
     end if;
     insert into ah_billing.bills(garage,id,rev,body) values(g,bid,t,bill);
     hi:=greatest(hi,bid);
   end if;
   if status_new is not null then
     copy:=jsonb_set(a,'{status}',to_jsonb(status_new));
     perform public.ah_workshop_patch(jsonb_build_array(jsonb_build_object('kind','auftraege','id',a->'id','before',a,'after',copy)),gen_random_uuid());
   end if;
 end loop;
 update ah_billing.books set revision=t,last_id=hi where garage=g;
 insert into ah_billing.receipts values(g,request_id,auth.uid(),payload);
 return ah_billing.read_book(coalesce((payload->>'since')::bigint,-1));
end $$;

create function public.ah_invoice_state(p_revision bigint default -1) returns jsonb
language sql stable security invoker set search_path='' as $$select ah_billing.read_book(p_revision)$$;
create function public.ah_invoice_commit(p_request_id uuid,p_payload jsonb) returns jsonb
language sql security invoker set search_path='' as $$select ah_billing.write_book(p_request_id,p_payload)$$;
revoke execute on all functions in schema ah_billing from public,anon,authenticated;
grant execute on function ah_billing.read_book(bigint),ah_billing.write_book(uuid,jsonb) to authenticated;
revoke execute on function public.ah_invoice_state(bigint),public.ah_invoice_commit(uuid,jsonb) from public,anon;
grant execute on function public.ah_invoice_state(bigint),public.ah_invoice_commit(uuid,jsonb) to authenticated;
commit;
