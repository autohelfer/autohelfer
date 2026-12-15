-- Bei der Auswahl und beim Einlösen eines Terminlinks muss eine Anstellung bestehen.
-- Profile ohne Historie behalten ihre bisherigen (auch offenen) Datumsgrenzen.
create or replace function ah_approvals.available(doc jsonb,a jsonb,worker text,h numeric,slot jsonb) returns boolean
 language plpgsql stable set search_path='' as $$
declare stamp text:=slot->>'at'; day text:=left(stamp,10); first_min int:=ah_approvals.workminute(right(stamp,5));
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
  for other in select x from jsonb_array_elements(doc->'auftraege') x where x->>'id'<>a->>'id'
    and x->>'datum'<=day and greatest(x->>'datum',x->>'abholDatum')>=day
    and coalesce(x->>'geloescht','false')<>'true' and coalesce(x->>'status','') not in ('offerte','storniert','fakturiert','freigegeben','erledigt','fertig')
  loop
    if other->>'fahrzeugId'=a->>'fahrzeugId' then return false;end if;
    if coalesce(other->>'mechanikerName','') not in ('',worker) then continue;end if;
    if nullif(other->>'abholDatum','') is not null and other->>'abholDatum'<>other->>'datum' then return false;end if;
    t:=ah_approvals.workminute(other->>'ankunft');
    if t is null or coalesce(other->>'geplantH','')!~'^[0-9]+([.][0-9]+)?$' then return false;end if;
    mins:=ceil((other->>'geplantH')::numeric*60);
    if mins<=0 or (first_min<t+mins and t<first_min+ceil(h*60)) then return false;end if;
    total:=total+mins;
  end loop;
  return total<=floor(cap*60);
end $$;
