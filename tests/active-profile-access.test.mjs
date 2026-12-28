import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

const migrations=new URL('../supabase/migrations/',import.meta.url);
const files=(await readdir(migrations)).filter(name=>name.endsWith('_active_profile_access.sql'));
assert.equal(files.length,1);
const [migration]=files;
const legacy=['kunden','fahrzeuge','mechaniker','auftraege','rechnungen','reifenlager'];
const denied=e=>e.code==='42501';
test('Aktivität, Sitzungswiderruf und Werkstattrechte beim Upgrade',async t=>{
  const {db,rpc,close}=await workshopDatabase({legacyHelpers:true,stopBefore:migration});t.after(close);
  const sql=await readFile(new URL(migration,migrations),'utf8');
  const {admin,pascal,other}=users;
  // Explizit diese eine Sitzung verwenden. Ein neuer RPC darf hier keine erneute Anmeldung simulieren.
  const request=(uid,sid,q,args=[],claims={})=>db.transaction(async tx=>{
    await tx.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",
      [uid||'',JSON.stringify({sub:uid,session_id:sid,is_anonymous:false,...claims})]);
    await tx.exec(uid?'set local role authenticated':'set local role anon');
    return (await tx.query(q,args)).rows;
  });
  const login=async uid=>{
    const sid=randomUUID();
    await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[sid,uid]);
    await db.query('insert into auth.refresh_tokens(user_id,session_id) values($1,$2),($1,null)',[uid,sid]);
    return sid;
  };
  const count=async uid=>(await db.query(`select
    (select count(*)::int from auth.sessions where user_id=$1::uuid) as sessions,
    (select count(*)::int from auth.refresh_tokens where user_id=$1::text) as refresh`,[uid])).rows[0];
  const profile='select public.meine_garage_id() g,public.meine_rolle() r,(select count(*)::int from public.profile) as profiles';
  const noProfile=[{g:null,r:null,profiles:0}];
  const snapshot='select public.ah_workshop_snapshot() snap';
  const old=await login(pascal),otherSession=await login(other);
  const days=(await db.query("select (now() at time zone 'Europe/Zurich')::date::text today,((now() at time zone 'Europe/Zurich')::date-7)::text past")).rows[0];
  const src=seedWorkshop();
  Object.assign(src.kunden[0],{bemerkungen:'Privatvermerk',telefon:'0123456789'});
  Object.assign(src.fahrzeuge[0],{vin:'TEST0000000000001',notizen:'Privatvermerk'});
  Object.assign(src.mitarbeiter[0],{anstellungen:[{eintritt:days.past,lohn:99}],privat:'Privatvermerk'});
  Object.assign(src.mitarbeiter[1],{eintritt:days.past});
  Object.assign(src.auftraege[0],{mechanikerId:1,notizen:'Bitte Bremsen prüfen',kosten:90,marge:35,
    positionen:[{beschreibung:'Service',preis:100,menge:1,rabatt:0}]});
  Object.assign(src.auftraege[1],{status:'fertig',fahrzeugId:1,datum:days.past,mechNotizen:'Privatvermerk',
    checkliste:[{text:'Bremsen mit Privatvermerk geprüft',erledigt:true},{text:'Motor',erledigt:false}],
    maengel:[{text:'Kühlmittel, Privatvermerk'},{text:'Reifen',garageId:garages.other}]});
  Object.assign(src.auftraege[2],{notizen:'Privatvermerk',eingetroffenAm:days.today+'T09:00:00Z'});
  Object.assign(src.auftraege[3],{mechanikerName:'',notizen:'Privatvermerk'});
  for(const u of [admin,other])await rpc('ah_workshop_import',{p_data:src,p_request_id:randomUUID()},u);
  for(const tab of legacy)await db.exec(`
    create table public.${tab}(id int primary key,garage_id uuid not null);
    insert into public.${tab} values (1,'${garages.own}'),(2,'${garages.other}');
    alter table public.${tab} enable row level security;
    grant all on public.${tab} to anon,authenticated;
    create policy tenant on public.${tab} for all using(garage_id=ah_core.meine_garage_id());`);
  await db.query('update public.profile set aktiv=false where id=$1',[pascal]);
  await t.test('Alte Regeln wurden reproduziert, ein Abbruch erhält Schema und aktive Sitzungen',async()=>{
    assert.deepEqual(await request(pascal,old,profile),[{g:garages.own,r:'mechaniker',profiles:1}]);
    assert.deepEqual(await request(pascal,old,'select id from public.kunden'),[{id:1}]);
    await db.exec(sql.replace(/commit;\s*$/,'rollback;'));
    assert.deepEqual(await count(pascal),{sessions:2,refresh:2});
    assert.deepEqual(await request(pascal,old,'select id from public.kunden'),[{id:1}]);
  });
  await db.exec(sql);
  await t.test('Inaktive verlieren alle alten Geräte und Erneuerungen, andere Garagen bleiben angemeldet',async()=>{
    assert.deepEqual(await count(pascal),{sessions:0,refresh:0});
    assert.deepEqual(await count(other),{sessions:2,refresh:2});
    assert.equal((await request(other,otherSession,snapshot))[0].snap.data.auftraege.length,4);
    assert.deepEqual(await request(pascal,old,profile),noProfile);
    await assert.rejects(request(pascal,old,snapshot),denied);
    const during=await login(pascal);
    assert.deepEqual(await request(pascal,during,profile),noProfile);
    await db.query('update public.profile set aktiv=true where id=$1',[pascal]);
    for(const sid of [old,during])await assert.rejects(request(pascal,sid,snapshot),denied);
    assert.deepEqual(await count(pascal),{sessions:0,refresh:0});
  });
  const sid=await login(pascal);
  const mech=(q,args)=>request(pascal,sid,q,args);
  const snap=async()=>(await mech(snapshot))[0].snap;
  const patch=(before,after,id=before?.id||after.id)=>mech('select public.ah_workshop_patch($1,$2) snap',
    [JSON.stringify([{kind:'auftraege',id,before,after}]),randomUUID()]);
  await t.test('Nur aktive Konten mit gültiger eigener Sitzung, keine Rolle aus Profildaten im Token',async()=>{
    const timedOut=await login(pascal);
    await db.query('update auth.sessions set not_after=now() where id=$1',[timedOut]);
    for(const [testSid,claims] of [[otherSession,{}],[null,{}],[timedOut,{}],[sid,{is_anonymous:true}]]){
      assert.deepEqual(await request(pascal,testSid,profile,[],claims),noProfile);
      await assert.rejects(request(pascal,testSid,snapshot,[],claims),denied);
    }
    assert.deepEqual(await request(pascal,sid,profile,[],{user_metadata:{rolle:'admin'}}),[{g:garages.own,r:'mechaniker',profiles:1}]);
    await assert.rejects(mech("update public.profile set rolle='admin'"),denied);
    await assert.rejects(mech("update public.profile set aktiv=false"),denied);
    await assert.rejects(mech('update public.profile set garage_id=$1',[garages.other]),denied);
    await assert.rejects(mech("select public.ah_operation_state($1,$2)",[admin,garages.own]),denied);
    await assert.rejects(mech("select public.ah_operation_rpc($1,$2,'ah_workshop_snapshot','{}')",['live-'+garages.own,pascal]),denied);
  });
  await t.test('Direktzugriffe, Altbestände, API-Hilfen, Protokoll und Mandantentrennung',async()=>{
    for(const tab of legacy){
      const q='select id from public.'+tab;
      await assert.rejects(request(null,null,q),denied);
      assert.deepEqual(await mech(q),[]);
      assert.deepEqual(await request(admin,admin,q),[{id:1}]);
      assert.deepEqual(await request(other,otherSession,q),[{id:2}]);
      assert.deepEqual(await mech('delete from public.'+tab+' returning id'),[]);
      assert.deepEqual(await mech('update public.'+tab+' set id=5 returning id'),[]);
      await assert.rejects(mech('insert into public.'+tab+' values(4,$1)',[garages.own]),denied);
      await assert.rejects(request(admin,admin,'insert into public.'+tab+' values(4,$1)',[garages.other]),denied);
      await assert.rejects(mech('truncate public.'+tab),denied);
    }
    for(const q of ['select document from public.ah_workshops','select * from auth.sessions',
      'select * from auth.refresh_tokens','select * from public.ah_workshop_requests',
      'select * from ah_billing.books','select ah_core.current_login()',
      "select public._ah_snapshot_source('x')","select ah_core.workshop_patch_base('[]',null)",
      "select public.ah_shared(p_area=>'tires',p_rev=>0,p_value=>'{}')",
      'select public.ah_invoice_state()','select public.ah_garage_archive()'])await assert.rejects(mech(q),denied);
    await assert.rejects(request(null,null,snapshot),denied);
    assert.deepEqual(await mech('select garage_id from public.ah_workshops'),[{garage_id:garages.own}]);
    assert.deepEqual(await mech('select * from public.ah_workshop_sessions'),[]);
    await request(admin,admin,'insert into public.mechaniker values(3,$1)',[garages.own]);
    assert.deepEqual(await request(admin,admin,'update public.mechaniker set id=4 where id=3 returning id'),[{id:4}]);
    assert.deepEqual(await request(admin,admin,'delete from public.mechaniker where id=4 returning id'),[{id:4}]);
  });
  await t.test('Belegungen ohne private Inhalte, historische technische Themen nur bei eindeutiger Zuordnung',async()=>{
    const d=(await snap()).data,[job,past,team,empty]=d.auftraege;
    assert.equal(job.notizen,'Bitte Bremsen prüfen');assert.equal(job.kosten,undefined);
    assert.equal(d.fahrzeuge.length,1);assert.equal(d.fahrzeuge[0].vin,src.fahrzeuge[0].vin);
    assert.equal(d.kunden[0].telefon,undefined);
    assert.deepEqual(d.mitarbeiter[0].anstellungen,[{eintritt:days.past,austritt:null}]);
    assert.equal(d.mitarbeiter[1].eintritt,undefined);
    assert.equal(team.eingetroffenAm,src.auftraege[2].eingetroffenAm);
    assert.deepEqual(past.checkliste,[{text:'Bremsen',erledigt:true}]);
    assert.deepEqual(past.maengel,[{text:'Kühlung',erledigt:false}]);
    for(const slot of [team,empty,past]){
      assert.equal(slot.nurPlanung,true);assert.equal(slot.beschreibung,undefined);
      await assert.rejects(patch(slot,{...slot,notizen:'Nein'}),denied);
    }
    assert.doesNotMatch(JSON.stringify(d),/Privatvermerk|lohn|marge/);
    const change=async(fields,id=2)=>{
      const before=(await rpc('ah_workshop_snapshot')).data.auftraege[id-1];
      await rpc('ah_workshop_patch',{p_request_id:randomUUID(),p_operations:[{kind:'auftraege',id,before,after:{...before,...fields}}]});
      return (await snap()).data.auftraege[id-1];
    };
    assert.equal((await change({fahrzeugannahme:{fid:2,kid:1,job:2}})).checkliste,undefined);
    assert.equal((await change({fahrzeugannahme:null})).checkliste[0].text,'Bremsen');
    await change({datum:days.past},1);
    assert.equal((await snap()).data.auftraege[1].checkliste,undefined);
    await change({datum:days.today},1);
    assert.equal((await change({mechanikerId:2})).checkliste,undefined);
    assert.equal((await change({mechanikerId:1,datum:'2000-01-01'})).checkliste,undefined);
    assert.equal((await change({mechanikerId:2},1)).nurPlanung,true);
    await assert.rejects(rpc('ah_workshop_time',{p_action:'start',p_order_id:1,p_request_id:randomUUID()},pascal),denied);
    await assert.rejects(rpc('ah_workshop_tire_change',{p_order_id:1},pascal),denied);
    await change({mechanikerId:1},1);
  });
  await t.test('Eigene Arbeit bleibt möglich. Verdeckte Felder, Fremdaufträge und andere Kunden bleiben unverändert',async()=>{
    const [before]=(await snap()).data.auftraege;
    for(const bad of [{fahrzeugId:3},{kundeId:2},{mechanikerName:'Ruben Costa'},{mechanikerId:2},{kosten:2},{marge:50}]){
      await assert.rejects(patch(before,{...before,...bad}),denied);
    }
    await assert.rejects(patch(before,null,before.id),denied);
    await patch(before,{...before,mechNotizen:'Erledigt'});
    const [saved]=(await rpc('ah_workshop_snapshot')).data.auftraege;
    assert.equal(saved.kosten,90);assert.equal(saved.marge,35);assert.equal(saved.mechNotizen,'Erledigt');
    const id=(await rpc('ah_workshop_reserve_ids',{p_request_id:randomUUID()},pascal)).a.next;
    const copy={...before,id,status:'offen'};
    await assert.rejects(patch(null,{...copy,fahrzeugId:3}),denied);
    await patch(null,copy);
    const row=(await snap()).data.auftraege.at(-1);
    assert.equal(row.id,id);
    const drop={p_request_id:randomUUID(),p_operations:[{kind:'auftraege',id,before:row,after:{...row,geloescht:true}}]};
    const stored=await rpc('ah_workshop_patch',drop,pascal);
    const retry=await rpc('ah_workshop_patch',drop,pascal);
    assert.equal(retry.revision,stored.revision);
    assert.deepEqual(retry.data,stored.data);
    await assert.rejects(rpc('ah_workshop_patch',{...drop,p_request_id:randomUUID()},pascal),denied);
    await assert.rejects(rpc('ah_workshop_patch',drop,users.ruben),denied);
    assert.equal((await snap()).data.auftraege.at(-1).nurPlanung,true);
  });
  await t.test('Antwortverlust und Übergabe erlauben nur die identische Bestätigung in der aktuellen Sicht',async()=>{
    const before=(await snap()).data.auftraege[0],after={...before,mechNotizen:'Nur für die Werkstatt'};
    const payload={p_request_id:randomUUID(),p_operations:[{kind:'auftraege',id:1,before,after}]};
    const saved=await rpc('ah_workshop_patch',payload,pascal);
    const changed=structuredClone(payload);
    changed.p_operations[0].after.mechNotizen='Abweichende Eingabe';
    await assert.rejects(rpc('ah_workshop_patch',changed,pascal),/AH_REQUEST_REUSED/);
    assert.equal((await snap()).revision,saved.revision);
    const transferred=await rpc('ah_workshop_time',{p_action:'transfer',p_order_id:1,p_reason:'Ruben Costa',p_request_id:randomUUID()},pascal);
    const replay=await rpc('ah_workshop_patch',payload,pascal);
    assert.equal(replay.revision,transferred.revision);
    assert.deepEqual(replay.data,transferred.data);
    assert.equal(replay.data.auftraege[0].nurPlanung,true);
    assert.equal(replay.data.auftraege[0].mechNotizen,undefined);
    await assert.rejects(rpc('ah_workshop_patch',changed,pascal),denied);
    await assert.rejects(rpc('ah_workshop_patch',{...payload,p_request_id:randomUUID()},pascal),denied);
    const now=(await rpc('ah_workshop_snapshot',{},users.ruben)).data.auftraege[0];
    assert.equal(now.mechanikerId,2);
    assert.equal(now.mechNotizen,after.mechNotizen);
  });
  await t.test('Rollen- und Garagenwechsel sowie unbekannter Aktivstatus sperren alle früheren Sitzungen',async()=>{
    await db.query("update public.profile set rolle='admin' where id=$1",[pascal]);
    assert.deepEqual(await mech(profile),noProfile);
    const elevated=await login(pascal);
    assert.equal((await request(pascal,elevated,profile))[0].r,'admin');
    await db.query('update public.profile set garage_id=$2 where id=$1',[pascal,garages.other]);
    await assert.rejects(request(pascal,elevated,snapshot),denied);
    const moved=await login(pascal);
    assert.equal((await request(pascal,moved,profile))[0].g,garages.other);
    await db.query('update public.profile set aktiv=null where id=$1',[pascal]);
    assert.deepEqual(await request(pascal,moved,profile),noProfile);
    const inactive=await login(pascal);
    await assert.rejects(request(pascal,inactive,snapshot),denied);
    await db.query('delete from public.profile where id=$1',[pascal]);
    assert.deepEqual(await count(pascal),{sessions:0,refresh:0});
    assert.deepEqual(await request(pascal,inactive,profile),noProfile);
  });
  await t.test('Öffentliche Links erteilen nach einem Widerruf keine Freigabe und keine Einladung',async()=>{
    await db.query('insert into ah_billing.books(garage,legacy) values($1,true) on conflict(garage) do update set legacy=true',[garages.own]);
    const email='pilot@example.test';
    const {code}=await rpc('ah_pilot_manage',{p_action:'invite',p_data:{email,label:'Pilot'}});
    const proof=createHash('sha256').update(code+':'+email).digest('hex');
    const token=randomBytes(32).toString('hex'),job=(await rpc('ah_workshop_snapshot')).data.auftraege[0];
    const basis=Object.fromEntries(['kundeId','fahrzeugId','beschreibung','positionen','material','diverses'].map(k=>[k,job[k]]));
    await rpc('ah_approval_manage',{p_action:'create',p_job:1,p_data:{token,company:'Testgarage',vat:8.1,basis,
      preview:{company:'Testgarage',lines:[{label:'Service',qty:1,price:100,discount:0,amount:100}],net:100,vat:8.1,tax:8.1,total:108.1}}});
    const read=async()=>(await request(null,null,"select public.ah_pilot_check($1) valid,public.ah_approval_customer($2,'read') offer",[proof,token]))[0];
    const issued=await read();assert.equal(issued.valid,true);assert.ok(issued.offer);
    await db.query('update public.profile set aktiv=false where id=$1',[admin]);
    assert.deepEqual(await read(),{valid:false,offer:null});
    await assert.rejects(request(admin,admin,snapshot),denied);
    assert.ok((await request(other,otherSession,snapshot))[0].snap);
  });
  await t.test('Mit altem Admin-Token bleiben nach Reaktivierung auch indirekte und direkte Fachzugriffe gesperrt',async()=>{
    await db.query('update public.profile set aktiv=true where id=$1',[admin]);
    const fresh=await login(admin);
    assert.equal((await request(admin,fresh,profile))[0].r,'admin');
    assert.deepEqual(await request(admin,admin,profile),noProfile);
    assert.deepEqual(await request(admin,admin,'select * from public.kunden'),[]);
    for(const [q,args] of [
      ['select ah_core.ah_auteon_context($1,$2,1,null,null)',[admin,garages.own]],
      ['select ah_core.operation_state($1,$2,null)',[admin,garages.own]],
      ["select ah_core.operation_start($1,$2,null,'{}')",[admin,garages.own]],
      ['select ah_core.operation_bind($1,$2)',['live-'+garages.own,admin]],
      ['select ah_billing.archive()'],['select ah_billing.read_book(-1)'],
      ['select public.ah_shared()'],['select public.ah_garage_archive()'],
      ['select public.ah_workshop_command_status($1)',[randomUUID()]],
      ['select * from public.ah_workshop_revisions'],
      ['select garage_id from public.ah_workshops']
    ])await assert.rejects(request(admin,admin,q,args),e=>denied(e)&&/AH_PROFILE_REQUIRED/.test(e.message),q);
    assert.ok((await request(admin,fresh,snapshot))[0].snap.data.auftraege.length);
  });
});
