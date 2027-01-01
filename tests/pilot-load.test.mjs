import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

// Isoliert in PGlite. Die Aufrufe werden gleichzeitig eingereicht und in der
// lokalen Datenbank nacheinander abgearbeitet. Kein Zugriff auf ein Live-Projekt.
test('Berechtigungen für Werkstatt und Pilotgaragen bleiben beim Upgrade erhalten',async t=>{
  const {db,authenticated,rpc,close}=await workshopDatabase({legacyHelpers:true});
  t.after(close);
  const api=await db.query(`select proname,prosecdef,has_function_privilege('anon',oid,'execute') as guest,
      has_function_privilege('authenticated',oid,'execute') as member
    from pg_proc where pronamespace='public'::regnamespace order by proname`);
  assert.deepEqual(api.rows.filter(r=>r.guest).map(r=>r.proname),['ah_anfrage_public','ah_approval_customer','ah_book_customer','ah_pilot_check']);
  assert.deepEqual(api.rows.filter(r=>r.prosecdef&&r.member),[]);
  const core=(await db.query(`select proname from pg_proc where pronamespace='ah_core'::regnamespace
    and prosecdef and not has_function_privilege('anon',oid,'execute') and has_function_privilege('authenticated',oid,'execute')`)).rows;
  // Alle freigegebenen Funktionen namentlich prüfen, auch die Umteilung und das persönliche Dashboard.
  const expected=[
    '_ah_garage','ah_auteon_context','ah_garage_settings','ah_margin_targets','ah_quote_followups','ah_sales_read','ah_sales_save','ah_shared','ah_supplier_returns','ah_vehicle_intake','ah_workshop_command_status',
    'ah_workshop_import','ah_workshop_patch','ah_workshop_reassign','ah_workshop_reserve_ids',
    'ah_workshop_snapshot','ah_workshop_time','ah_workshop_tire_change','dashboard_layout','meine_garage_id','meine_rolle',
    'operation_bind','operation_start','operation_state'
  ];
  assert.deepEqual(core.map(f=>f.proname).sort(),expected);
  for(const name of expected){
    const wrapper=name==='operation_bind'?'ah_operation_rpc':name.startsWith('operation_')||name==='dashboard_layout'?'ah_'+name:name;
    assert.ok(api.rows.some(f=>f.proname===wrapper && f.member && !f.guest),wrapper);
  }
  const tables=(await db.query(`select relname from pg_class where relkind='r' and relnamespace in
      ('ah_billing'::regnamespace,'ah_approvals'::regnamespace)
      and (not relrowsecurity or has_table_privilege('anon',oid,'select,insert,update,delete')
        or has_table_privilege('authenticated',oid,'select,insert,update,delete'))`)).rows;
  assert.deepEqual(tables,[]);
  for(const u of [users.admin,users.other]){
    await rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()},u);
  }
  for(const [u,g,role] of [[users.admin,garages.own,'admin'],[users.other,garages.other,'admin'],[users.pascal,garages.own,'mechaniker']]){
    const resp=await authenticated(u,tx=>tx.query(`select public.meine_garage_id() as g,public.meine_rolle() as role,
      public._ah_garage() as selected,garage_id from public.ah_workshops`));
    assert.deepEqual(resp.rows,[{g,role,selected:g,garage_id:g}]);
  }
});
test('20 lokale Garagen · gleichzeitige Anfragen, wiederholte Aufträge und getrennte Exporte',async t=>{
  const {db,rpc,close}=await workshopDatabase();t.after(close);
  const clients=Array.from({length:20},(_,i)=>({id:randomUUID(),g:randomUUID(),name:'Testgarage-'+String(i+1).padStart(3,'0')}));
  // Gleiche lokalen Nummern und identische Anfrage-IDs sind je Garage unabhängig.
  const init=randomUUID(),batch=randomUUID();
  for(const u of clients) {
    await db.query("insert into public.profile(id,garage_id,rolle,aktiv) values($1,$2,'admin',true)",[u.id,u.g]);
    const data=seedWorkshop();data.kunden[0].nachname=u.name;
    await rpc('ah_workshop_import',{p_data:data,p_request_id:init},u.id);
  }
  const started=performance.now();
  const results=await Promise.all(clients.map(async u=>{
    const call=(name,args={})=>rpc(name,args,u.id);
    const {data}=await call('ah_workshop_snapshot');
    assert.equal(data.kunden[0].nachname,u.name);
    const before=data.auftraege[0];
    const payload={p_request_id:batch,p_operations:[{kind:'auftraege',id:before.id,before,after:{...before,notizen:u.name}}]};
    const updates=await Promise.all(Array.from({length:4},()=>call('ah_workshop_patch',payload)));
    assert.equal(new Set(updates.map(v=>v.revision)).size,1);
    const reservations=await Promise.all(Array.from({length:5},()=>call('ah_workshop_reserve_ids',{p_request_id:randomUUID()})));
    const blocks=reservations.map(r=>r.k).sort((a,b)=>a.next-b.next);
    assert.ok(blocks.every((x,i)=>x.end>=x.next&&(!i||x.next>blocks[i-1].end)));
    const s=await call('ah_workshop_snapshot');
    assert.equal(s.data.auftraege[0].notizen,u.name);
    const archive=await call('ah_garage_archive');
    assert.equal(archive.garage,u.g);
    assert.equal(archive.workshop.data.kunden[0].nachname,u.name);
    assert.equal(archive.workshop.data.auftraege[0].notizen,u.name);
    const serialized=JSON.stringify(archive);
    assert.ok(clients.every(o=>o===u||!serialized.includes(o.name)));
    return u.id;
  }));
  assert.equal(results.length,clients.length);
  t.diagnostic('20 Garagen, 240 Datenbankaufrufe nach Einrichtung in '+Math.round(performance.now()-started)+' ms (lokal, eine Datenbankverbindung)');
});
