import { PGlite } from '@electric-sql/pglite';
import { readFile,readdir } from 'node:fs/promises';

export const users = {
  admin:'11111111-1111-4111-8111-111111111111',
  pascal:'22222222-2222-4222-8222-222222222222',
  ruben:'33333333-3333-4333-8333-333333333333',
  other:'44444444-4444-4444-8444-444444444444',
};
export const garages = { own:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', other:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };
const signatures = {
  ah_registration:{p_garage:'text',p_actor:'uuid',p_action:'text',p_data:'jsonb',p_request_id:'uuid'},
  ah_quote_followups:{p_garage:'text',p_actor:'uuid',p_action:'text',p_data:'jsonb',p_request_id:'uuid'},
  ah_margin_targets:{p_garage:'text',p_actor:'uuid',p_revision:'integer',p_targets:'jsonb'},
  ah_supplier_returns:{p_garage:'text',p_actor:'uuid',p_action:'text',p_data:'jsonb',p_request_id:'uuid'},
  ah_garage_settings:{p_garage:'text',p_actor:'uuid',p_rev:'bigint',p_change:'jsonb'},
  ah_operation_state:{p_actor:'uuid',p_base:'text',p_live:'text'},
  ah_operation_start:{p_actor:'uuid',p_base:'text',p_live:'text',p_settings:'jsonb'},
  ah_operation_rpc:{p_garage:'text',p_actor:'uuid',p_rpc:'text',p_args:'jsonb'},
  ah_dashboard_layout:{p_garage:'text',p_actor:'uuid',p_rev:'bigint',p_layout:'jsonb'},
  ah_shared:{p_seen:"jsonb",p_area:"text",p_rev:"bigint",p_value:"jsonb",p_job:"jsonb",p_request:"uuid"},
  ah_subscriptions:{p_action:"text",p_id:"uuid",p_rev:"int",p_data:"jsonb"},
  ah_fleet_import:{p_rows:"jsonb",p_request:"uuid"},
  ah_pilot_manage:{p_action:"text",p_data:"jsonb"},ah_pilot_accept:{p_code:"text",p_data:"jsonb"},
  ah_camt_reconcile:{p_entries:"jsonb",p_since:"bigint"},
  ah_callbacks:{p_action:"text",p_id:"uuid",p_rev:"integer",p_data:"jsonb"},
  ah_callbacks_v2:{p_action:"text",p_id:"uuid",p_rev:"integer",p_data:"jsonb"},
  ah_book_manage:{p_action:"text",p_job:"bigint",p_data:"jsonb"},
  ah_book_customer:{p_token:"text",p_at:"text"},
  ah_garage_archive:{},
  ah_cost_sheet:{p_job:"bigint",p_revision:"int",p_values:"jsonb"},
  ah_approval_manage:{p_action:"text",p_job:"bigint",p_data:"jsonb"},
  ah_approval_customer:{p_token:"text",p_choice:"text"},
  ah_invoice_state:{p_revision:"bigint"},
  ah_invoice_commit:{p_request_id:"uuid",p_payload:"jsonb"},
  ah_sales_read:{p_key:'text'},
  ah_sales_save:{p_key:'text',p_rev:'integer',p_data:'jsonb'},
  ah_contact_manage:{p_action:'text',p_id:'uuid',p_rev:'bigint',p_data:'jsonb',p_request:'uuid'},
  ah_campaign_manage:{p_action:'text',p_id:'uuid',p_rev:'bigint',p_data:'jsonb',p_request:'uuid'},
  ah_vehicle_history:{p_action:'text',p_vehicle:'bigint',p_id:'uuid',p_rev:'bigint',p_data:'jsonb',p_request:'uuid'},
  ah_vehicle_intake:{p_job:'bigint',p_data:'jsonb',p_request:'uuid'},
  ah_workshop_tire_change:{p_order_id:'bigint',p_data:'jsonb',p_request_id:'uuid'},
  ah_workshop_snapshot:{},
  ah_workshop_command_status:{p_request_id:'uuid'},
  ah_workshop_import:{p_data:'jsonb',p_request_id:'uuid'},
  ah_workshop_reserve_ids:{p_request_id:'uuid',p_size:'integer'},
  ah_workshop_patch:{p_operations:'jsonb',p_request_id:'uuid'},
  ah_workshop_time:{p_action:'text',p_order_id:'bigint',p_request_id:'uuid',p_mechanic_name:'text',p_reason:'text',p_minutes:'integer',p_session_id:'uuid'},
};

export function seedWorkshop() {
  const employees=[{id:1,vorname:'Pascal',nachname:'Runser'},{id:2,vorname:'Ruben',nachname:'Costa'},{id:3,vorname:'Ammar',nachname:'Demir'}];
  return {
    kunden:[{id:1,vorname:'Sandra',nachname:'Meier',firma:'',kundenArt:'privat',telefon:'',mobile:'',email:''}],
    fahrzeuge:['VW Golf','Audi A3','Peugeot Boxer','Škoda Octavia'].map((name,i)=>({id:i+1,kundeId:1,marke:name.split(' ')[0],modell:name.split(' ').slice(1).join(' '),kennzeichen:'BL'+(123450+i),status:'aktiv'})),
    auftraege:[1,2,3,4].map(id=>({id,kundeId:1,fahrzeugId:id,datum:new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Zurich'}),status:'geplant',mechanikerName:id<3?'Pascal Runser':id===3?'Ruben Costa':'Ammar Demir',beschreibung:['Service','Bremsen vorne','Klimaservice','Diagnose'][id-1],geplantH:2,ankunft:'08:00',abholung:'16:00',positionen:[],material:[],diverses:[],zeiterfassung:[],checkliste:[],mechFotos:[],mechNotizen:'',kosten:0})),
    mitarbeiter:employees,_c:{k:1,f:4,a:4,m:3},
  };
}

export async function workshopDatabase({legacyHelpers=false,stopBefore=null}={}) {
  const db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
    -- Künstliche Anmeldungen. Als eingeloggte Person ist kein Zugriff auf die Sitzungstabellen möglich.
    create table auth.sessions(id uuid primary key default gen_random_uuid(),user_id uuid not null,not_after timestamptz);
    create table auth.refresh_tokens(id bigint generated always as identity,user_id text,session_id uuid references auth.sessions(id) on delete cascade);
    create function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,
        jsonb_build_object('session_id',auth.uid(),'sub',auth.uid(),'is_anonymous',false))
    $$;
    create table public.garagen(id uuid primary key default gen_random_uuid(),name text not null,email text);
    create table public.profile(id uuid primary key,garage_id uuid,rolle text,vorname text,nachname text,aktiv boolean default true);
    alter table public.profile enable row level security;
    grant select,update on public.profile to authenticated;
    create policy own_profile_read on public.profile for select to authenticated using(id=auth.uid());
    create policy own_profile_update on public.profile for update to authenticated using(id=auth.uid());
    grant usage on schema auth to authenticated;`);
  await db.query(`insert into public.profile(id,garage_id,rolle,vorname,nachname) values ($1,$5,'admin','Test','Leitung'),($2,$5,'mechaniker','Pascal','Runser'),($3,$5,'mechaniker','Ruben','Costa'),($4,$6,'admin','Andere','Garage')`,[...Object.values(users),garages.own,garages.other]);
  await db.exec('insert into auth.sessions(id,user_id) select id,id from public.profile');
  if(legacyHelpers)await db.exec(`
    create function public.meine_garage_id() returns uuid language sql stable security definer set search_path=public as $$ SELECT garage_id FROM profile WHERE id = auth.uid(); $$;
    create function public.meine_rolle() returns text language sql stable security definer set search_path=public as $$ SELECT rolle FROM profile WHERE id = auth.uid(); $$;
  `);
  const migrations=new URL('../../supabase/migrations/',import.meta.url);
  for(const file of (await readdir(migrations)).filter(file=>file.endsWith('.sql')&&(!stopBefore||file<stopBefore)).sort()) await db.exec(await readFile(new URL(file,migrations),'utf8'));
  async function authenticated(user,fn) {
    return db.transaction(async tx=>{
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[user||'']);
      if(user)await tx.query("insert into auth.sessions(id,user_id) values($1::uuid,$1::uuid) on conflict do nothing",[user]);
      await tx.exec('set local role authenticated');
      return fn(tx);
    });
  }
  async function rpc(name,args={},user=users.admin) {
    const signature=signatures[name];
    if(!signature) throw new Error('Unknown test RPC');
    const entries=Object.entries(args);
    for(const [key] of entries) if(!signature[key]) throw new Error('Unknown argument: '+key);
    const params=entries.map(([key],i)=>`${key}=>$${i+1}::${signature[key]}`).join(',');
    // Leere Layout- und Einstellungsabrufe erwarten SQL NULL wie bei PostgREST.
    const values=entries.map(([key,value])=>signature[key]==='jsonb'&&!(['p_layout','p_change','p_targets'].includes(key)&&value===null)?JSON.stringify(value):value);
    return authenticated(user,async tx=>(await tx.query(`select public.${name}(${params}) as result`,values)).rows[0].result);
  }
  return {db,rpc,authenticated,close:()=>db.close()};
}
