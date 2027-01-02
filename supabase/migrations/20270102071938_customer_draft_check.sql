-- Ein Lesestand für manuelle Entwürfe. Keine Reservierung und kein Versandvermerk.
begin;
create function ah_contacts.draft_check(g text, p jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $check$
declare
  ctx jsonb:=public._ah_context();
  kid text:=p->>'customer';
  ch text:=p->>'channel';
  target text:=p->>'dest';
  bill text:=p->>'invoice';
  w public.ah_workshops;
  customer jsonb;
begin
  if (ctx->>'admin')::boolean is not true or ctx->>'garage' is distinct from g
    or ctx->>'actor' is distinct from auth.uid()::text then
    raise exception 'AH_ADMIN_REQUIRED' using errcode='42501';
  end if;
  if jsonb_typeof(p) is distinct from 'object' or
      p-array['customer','channel','invoice','dest']<>'{}'::jsonb or
      coalesce(kid,'')!~'^[1-9][0-9]{0,15}$' or coalesce(ch,'') not in ('wa','mail') or
      jsonb_typeof(p->'dest') is distinct from 'string' or coalesce(target,'')='' or
      (ch='mail' and ah_contacts.canonical_destination(target,ch) is distinct from target) or
      (ch='wa' and target!~'^[1-9][0-9]{7,14}$') or
      (bill is not null and bill!~'^[1-9][0-9]{0,15}$') then
    raise exception 'AH_CONTACT_ARGUMENTS' using errcode='22023';
  end if;
  select * into strict w from public.ah_workshops where garage_id=g;
  select k into strict customer from jsonb_array_elements(w.document->'kunden') k where k->>'id'=kid;
  if customer->>'status'='inaktiv' or customer->>'geloescht'='true' then raise exception 'AH_CONTACT_CUSTOMER';end if;
  -- Die Sperre gilt für die Person oder das gemeinsame Ziel. Für abweichend geschriebene
  -- Altdaten prüft der Client zusätzlich die bisherigen Rufnummernvarianten.
  return jsonb_build_object(
    'actor',ctx->>'actor','garage',g,'revision',w.revision,
    'customer',kid,'channel',ch,'invoice',bill,'dest',target,
    'invoiceRev',(select b.rev from ah_billing.bills b where b.garage=g and b.id=bill::bigint
      and b.body->>'kundeId'=kid and b.body->>'status' is distinct from 'storniert'
      and b.body->>'geloescht' is distinct from 'true'),
    'tiresRev',(select r.rev from ah_core.resources r where r.garage=g and r.area='tires'),
    'profileRev',coalesce((select s.rev from public.ah_sales s where s.garage_id=g and s.key='a:'||kid),0))
    || (select jsonb_build_object(
      'blocked',coalesce(bool_or(v.owner=kid or v.dest=target or ah_contacts.canonical_destination(v.dest,ch)=target),false),
      'stops',coalesce(jsonb_agg(jsonb_build_object('channel',ch,'state','stop','dest',v.dest))
        filter(where v.dest is not null and v.dest<>ah_contacts.canonical_destination(v.dest,ch)),'[]'::jsonb))
      from (
        select case when c.customer::text=kid then kid end as owner,c.dest from ah_contacts.consents c
          where c.garage=g and c.channel=ch and c.state='stop'
        union all
        select case when s.key='a:'||kid then kid end,s.data->ch->>'dest' from public.ah_sales s
          where s.garage_id=g and s.data->ch->>'state'='stop'
      ) v);
end $check$;
revoke all on function ah_contacts.draft_check(text,jsonb) from public,anon,authenticated;

-- Den bestehenden Admin- und Betriebsartweg beibehalten. Bei abweichender Vorversion abbrechen.
do $extend$
declare
  def text:=pg_get_functiondef('ah_contacts.manage(text,uuid,bigint,jsonb,uuid)'::regprocedure);
  needle text:=$n$if p_action in ('state','read') then$n$;
  extra text:=$extra$if p_action='read' and p_data ? 'draftCheck' then
    if p_id is not null or p_rev is not null or p_request is not null or p_data-'draftCheck'<>'{}'::jsonb then
      raise exception 'AH_CONTACT_ARGUMENTS' using errcode='22023';
    end if;
    -- Dieselbe Transaktionssperre wie bei Profil, Einwilligung, Kundenkarte und Zahlung.
    perform pg_advisory_xact_lock(hashtextextended(g,0));
    return ah_contacts.draft_check(g,p_data->'draftCheck');
  end if;
  $extra$;
begin
  if array_length(string_to_array(def,needle),1)<>2 or strpos(def,'draft_check(')>0 then
    raise exception 'AH_CONTACT_DRAFT_REVIEW';
  end if;
  execute replace(def,needle,extra||needle);
end $extend$;
commit;
