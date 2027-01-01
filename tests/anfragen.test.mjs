import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

const migration='20270101020500_online_anfragen.sql';
const adminRpc='ah_anfragen_v1',publicRpc='ah_anfrage_public';
const cfg={enabled:true,name:'Testgarage',contact:'info@example.test',privacy:'Nur für Terminanfragen.\nKontakt siehe oben.'};
const input={version:1,consent:true,name:'Alina Beispiel',phone:'+41 (0)77 123 45 67',vehicle:'Testmobil',work:'Radwechsel',window:'Montag früh'};
const link={customer:1,vehicle:1,job:1};
const day=86400000;
const change=(r,state,patch={})=>({id:r.id,rev:r.rev,customer:r.customer,vehicle:r.vehicle,job:r.job,state,...patch});
function api(w,p_garage=garages.own,user=users.admin){
  const manage=(p_action,p_data={},p_request_id=null,p_actor=user)=>w.rpc(adminRpc,{p_garage,p_actor,p_action,p_data,p_request_id},user);
  const list=()=>manage('list');
  const configure=(rev,patch={},id=randomUUID())=>manage('configure',{rev,...cfg,...patch},id);
  const update=(data,id=randomUUID())=>manage('update',data,id);
  const info=p_key=>w.rpc(publicRpc,{p_key},null);
  const submit=(p_key,p_data=input,p_request=randomUUID())=>w.rpc(publicRpc,{p_key,p_data,p_request},null);
  return {list,manage,configure,update,info,submit};
}
async function fixture(t,upgrade=false){
  const w=await workshopDatabase(upgrade?{stopBefore:migration}:{});
  t.after(w.close);
  for(const user of [users.admin,users.other]){
    const data=seedWorkshop();
    data.kunden.push({id:2,vorname:'Erna',nachname:'Muster',kundenArt:'privat'});
    data._c.k=2;
    data.auftraege[1].datum='2000-01-01';
    data.auftraege[2].status='offen';
    data.auftraege[3].auftragstyp='intern';
    await w.rpc('ah_workshop_import',{p_data:data,p_request_id:randomUUID()},user);
  }
  const before=await w.rpc('ah_workshop_snapshot');
  if(upgrade)await w.db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
  return {...w,before,...api(w),other:api(w,garages.other,users.other)};
}

test('Online-Anfragen · bestehende Garage, Datenschutz und Rechte',async t=>{
  const w=await fixture(t,true);
  const {db,info,list,submit,configure,manage,other,authenticated}=w;
  await t.test('Freiwillig, kein Altbestand, geschlossene Tabellen und Funktionen',async()=>{
    const initial=await list();
    assert.deepEqual(initial.rows,[]);
    assert.equal(initial.settings.key,null);
    assert.equal(initial.settings.enabled,false);
    assert.equal(initial.settings.rev,0);
    assert.deepEqual(await other.list(),initial);
    for(const key of [null,'','x'.repeat(64),randomBytes(32).toString('hex'),garages.own])
      await assert.rejects(info(key),/AH_INQUIRY_DISABLED/);
    const acl=(await db.query(`select proname,has_function_privilege('authenticated',oid,'execute') a,
      has_function_privilege('anon',oid,'execute') b from pg_proc where pronamespace='ah_inquiries'::regnamespace order by proname`)).rows;
    assert.deepEqual(acl.filter(x=>x.a).map(x=>x.proname),['manage','receive']);
    assert.deepEqual(acl.filter(x=>x.b).map(x=>x.proname),['receive']);
    const tables=(await db.query(`select relname,relrowsecurity,
      has_table_privilege('anon',oid,'select,insert,update,delete') guest,
      has_table_privilege('authenticated',oid,'select,insert,update,delete') member
      from pg_class where relkind='r' and relnamespace='ah_inquiries'::regnamespace`)).rows;
    assert.equal(tables.length,3);
    for(const r of tables)assert.ok(r.relrowsecurity&&!r.guest&&!r.member,r.relname);
    await assert.rejects(authenticated(users.admin,tx=>tx.query('select ah_inquiries.purge(null)')),/permission denied/);
    await assert.rejects(db.transaction(async tx=>{
      await tx.exec('set local role anon');
      return tx.query("select public.ah_anfragen_v1($1,$2,'list')",[garages.own,users.admin]);
    }),/permission denied/);
  });
  await t.test('Keine fremde Garage, falsche Benutzerkennung, Mechanikerrolle oder inaktive Person',async()=>{
    for(const user of [users.pascal,users.other,null]){
      const f=api(w,garages.own,user);
      await assert.rejects(f.list(),/AH_INQUIRY_DENIED/);
      await assert.rejects(f.configure(0),/AH_INQUIRY_DENIED/);
      await assert.rejects(f.manage('list',{},null,users.admin),/AH_INQUIRY_DENIED/);
    }
    await assert.rejects(manage('list',{},null,users.other),/AH_INQUIRY_DENIED/);
    for(const active of [false,null]){
      await db.query('update public.profile set aktiv=$1 where id=$2',[active,users.admin]);
      await assert.rejects(list(),/AH_INQUIRY_DENIED/);
    }
    await db.query('update public.profile set aktiv=true where id=$1',[users.admin]);
    await assert.rejects(manage('configure',{rev:0,...cfg}),/AH_INQUIRY_INVALID/);
    await assert.rejects(manage('list',{id:1}),/AH_INQUIRY_INVALID/);
    await assert.rejects(manage('delete'),/AH_INQUIRY_INVALID/);
    for(const patch of [{enabled:'yes'},{contact:''},{contact:'intranet'},{contact:'name@example.test, b@example.test'},
      {rotate:1},{privacy:' '},{privacy:false},{privacy:'x'.repeat(501)},{key:'chosen'},{name:'\nTest'},{rev:'0'}])
      await assert.rejects(configure(0,patch),/AH_INQUIRY_INVALID/);
  });
  const firstId=randomUUID(),first=await configure(0,{},firstId),key=first.settings.key;
  await t.test('Nur genehmigte Angaben werden öffentlich, Wiederholung und Widerruf bleiben getrennt',async()=>{
    assert.match(key,/^[0-9a-f]{64}$/);
    assert.deepEqual(await configure(0,{},firstId),first);
    await assert.rejects(configure(0,{rotate:true},firstId),/AH_INQUIRY_RETRY/);
    await assert.rejects(configure(0),/AH_INQUIRY_STALE/);
    const published={name:cfg.name,contact:cfg.contact,privacy:cfg.privacy,version:1,consent:first.settings.consent};
    assert.match(published.consent,/Terminanfrage/);
    assert.deepEqual(await info(key),published);
    assert.deepEqual(await w.rpc(publicRpc,{p_key:key,p_request:null,p_data:null},null),published);
    await assert.rejects(submit(key,input,null),/AH_INQUIRY_INVALID/);
    await assert.rejects(submit(key,null),/AH_INQUIRY_INVALID/);
    const req=randomUUID();
    assert.deepEqual(await submit(key,input,req),{ok:true});
    assert.deepEqual(await info(key),published);
    assert.deepEqual(await submit(key,input,req),{ok:true});
    await assert.rejects(submit(key,{...input,name:'Anderer Inhalt'},req),/AH_INQUIRY_RETRY/);
    const row=(await list()).rows[0];
    assert.equal(row.state,'received');
    assert.equal(row.data.loaner,false);
    assert.equal(row.data.email,'');
    assert.notEqual(row.id,req);
    assert.ok(!JSON.stringify(row).includes(req));
    assert.ok(!JSON.stringify(row).includes(key));
    assert.equal(Date.parse(row.expiresAt)-Date.parse(row.createdAt),90*day);
    assert.deepEqual((await other.list()).rows,[]);
    const otherKey=(await other.configure(0,{},firstId)).settings.key;
    assert.notEqual(otherKey,key);
    assert.deepEqual(await submit(otherKey,{...input,name:'Andere Garage'},req),{ok:true});
    await assert.rejects(other.update(change(row,'closed')),/AH_INQUIRY_STALE/);
    assert.equal((await other.list()).rows[0].data.name,'Andere Garage');
    await db.query('update public.profile set aktiv=false where id=$1',[users.other]);
    await assert.rejects(info(otherKey),/AH_INQUIRY_DISABLED/);
    await db.query('update public.profile set aktiv=true where id=$1',[users.other]);
    const second=await configure(1,{contact:'+41 44 000 00 00',privacy:'Neuer Text'});
    assert.equal(second.settings.key,key);
    await assert.rejects(submit(key),/AH_INQUIRY_VERSION/);
    assert.deepEqual(await submit(key,input,req),{ok:true});
    assert.equal(second.rows.length,1);
    assert.deepEqual((await db.query('select notice from ah_inquiries.items where garage=$1',[garages.own])).rows[0].notice,published);
    const rotated=(await configure(2,{rotate:true})).settings.key;
    assert.notEqual(rotated,key);
    await assert.rejects(info(key),/AH_INQUIRY_DISABLED/);
    await assert.rejects(submit(key,input,req),/AH_INQUIRY_DISABLED/);
    const off=await manage('configure',{rev:3,enabled:false},randomUUID());
    assert.equal(off.settings.key,null);
    assert.equal(off.rows.length,1);
    await assert.rejects(info(rotated),/AH_INQUIRY_DISABLED/);
    const on=await configure(4);
    assert.notEqual(on.settings.key,rotated);
    assert.equal((await configure(0,{},firstId)).settings.key,on.settings.key);
    await assert.rejects(info(rotated),/AH_INQUIRY_DISABLED/);
    assert.ok(!JSON.stringify(await w.rpc('ah_garage_archive')).includes(input.name));
    const after=await w.rpc('ah_workshop_snapshot');
    assert.deepEqual(after.data,w.before.data);
    assert.equal(after.revision,w.before.revision);
  });
  await t.test('Testbetrieb sperrt auch alte Links, Echtbetrieb erst nach Einrichtung und nur durch Inhaber',async()=>{
    const oldKey=(await list()).settings.key;
    const {rows:[{live}]}=await db.query('select ah_core.operation_provision($1,$2) live',[garages.own,users.admin]);
    const current=api(w,live);
    await assert.rejects(info(oldKey),/AH_INQUIRY_DISABLED/);
    await assert.rejects(list(),/AH_INQUIRY_DENIED/);
    await assert.rejects(configure(5),/AH_INQUIRY_DENIED/);
    await assert.rejects(current.list(),/AH_INQUIRY_DENIED/);
    await w.rpc('ah_operation_start',{p_actor:users.admin,p_base:garages.own,p_live:live,p_settings:{}});
    assert.deepEqual((await current.list()).rows,[]);
    const liveKey=(await current.configure(0)).settings.key;
    assert.notEqual(liveKey,oldKey);
    await submit(liveKey);
    const r=(await current.list()).rows[0];
    await assert.rejects(current.update(change(r,'booked',link)),/AH_INQUIRY_LINK/);
    const another=randomUUID();
    await db.query("insert into public.profile(id,garage_id,rolle,aktiv) values($1,$2,'admin',true)",[another,garages.own]);
    for(const user of [users.other,users.pascal,another])await assert.rejects(api(w,live,user).list(),/AH_INQUIRY_DENIED/);
    await assert.rejects(list(),/AH_INQUIRY_DENIED/);
    assert.equal((await w.rpc('ah_workshop_snapshot')).data.kunden.length,2);
  });
});

test('Online-Anfragen · Neuinstallation, Eingabegrenzen, Status und Löschung',async t=>{
  const w=await fixture(t),{db,list,submit,configure,update}=w;
  const {settings:{key}}=await configure(0);
  await t.test('Nur die bekannten Felder, Kontakt und aktuelle Zustimmung',async()=>{
    for(const data of [[],false,'Text',{},
      ...[{name:''},{name:'x'.repeat(101)},{name:'\u202eText'},{name:'\nName'},{phone:{}},{phone:'1234'},{phone:''},
      {phone:'+1234567890123456'},{phone:'tel:1234567'},{phone:'1+234567'},{email:'a@@example.test'},
      {email:'x@example.test\nBcc:b@example.test'},{vehicle:' '},{vehicle:['Modell']},{plate:1},{plate:'x'.repeat(21)},
      {work:' '},{work:'x'.repeat(301)},{window:null},{alternative:true},{note:'x'.repeat(501)},{note:'x'.repeat(10000)},
      {loaner:'true'},{consent:false},{consent:'true'},{consent:undefined},{version:'1'},{version:null},
      {status:'booked'},{job:1},{garage:garages.other},{image:'test'},{customer:1},{website:'spam'}].map(x=>({...input,...x}))])
      await assert.rejects(submit(key,data),/AH_INQUIRY_INVALID/);
    assert.deepEqual((await list()).rows,[]);
  });
  const req=randomUUID();
  const data={...input,phone:'',email:'alina+rad@example.test',note:'Bitte per Mail.\nDanke.',plate:'BL 111111',loaner:true,alternative:'Dienstag'};
  await submit(key,data,req);
  const r=(await list()).rows[0];
  assert.deepEqual(r.data,data);
  await t.test('Revisionsschutz, aktuelle Kundenzuordnung und gültiger Kalendereintrag',async()=>{
    const planFor=async job=>(await db.query("select ah_approvals.plan(x) plan from public.ah_workshops w,lateral jsonb_array_elements(w.document->'auftraege') x where garage_id=$1 and x->>'id'=$2",[garages.own,String(job)])).rows[0].plan;
    const plan=await planFor(1);
    const proof={confirmed:true,plan};
    const review=change(r,'review',{customer:1,vehicle:1});
    for(const patch of [{customer:'1'},{job:-3},{vehicle:1.1},{customer:null,vehicle:undefined},{customer:1e16},
      {comment:'notiz'},{state:'received',rev:1.1},{id:'falsch'},{name:'Neu'},{plan},{confirmed:true}])
      await assert.rejects(update({...review,...patch}),/AH_INQUIRY_INVALID/);
    for(const patch of [{customer:9},{customer:null},{vehicle:null},{customer:2},{vehicle:4,job:4},{vehicle:4,job:1},{job:42}])
      await assert.rejects(update({...review,...patch}),/AH_INQUIRY_LINK/);
    for(const patch of [{},{vehicle:2,job:2},{vehicle:3,job:3}])
      await assert.rejects(update({...review,...patch,state:'booked',confirmed:true,plan:await planFor(patch.job||1)}),/AH_INQUIRY_BOOKING/);
    await assert.rejects(update(change(r,'offered')),/AH_INQUIRY_LINK/);
    await assert.rejects(update({...review,state:'sent'}),/AH_INQUIRY_STATE/);
    assert.deepEqual((await list()).rows,[r]);
    const id=randomUUID(),after=await update(review,id);
    assert.deepEqual(await update(review,id),after);
    await assert.rejects(update({...review,state:'closed'},id),/AH_INQUIRY_RETRY/);
    await assert.rejects(update(review),/AH_INQUIRY_STALE/);
    assert.equal(after.rows[0].rev,2);
    assert.equal(after.rows[0].state,'review');
    await assert.rejects(update(change(after.rows[0],'received')),/AH_INQUIRY_STATE/);
    const offered=(await update(change(after.rows[0],'offered',link))).rows[0];
    assert.equal(offered.lastLink,null);
    // Nur eine lokale Terminlink-Attrappe, ohne Nachricht oder Kundenzugriff.
    await db.query(`insert into ah_approvals.bookings(garage,job,actor,digest,company,mechanic,hours,basis,slots)
      values($1,1,$2,$3,'Test','Test',1,'[1,1]','[]')`,[garages.own,users.admin,randomBytes(32)]);
    const latest=(await list()).rows[0].lastLink;
    assert.deepEqual(Object.keys(latest).sort(),['chosen','expires','revoked']);
    assert.ok(Date.parse(latest.expires)>Date.now());
    await assert.rejects(update(change(offered,'booked',proof)),/AH_INQUIRY_BOOKING/);
    await db.query("update ah_approvals.bookings set expires=now()-interval '1 minute' where garage=$1",[garages.own]);
    const check=(await update(change(offered,'review'))).rows[0];
    assert.ok(Date.parse(check.lastLink.expires)<Date.now());
    await assert.rejects(update(change(check,'offered')),/AH_INQUIRY_BOOKING/);
    for(const missing of [{},{plan},{confirmed:true}])
      await assert.rejects(update(change(check,'booked',missing)),/AH_INQUIRY_BOOKING/);
    // Ein zweites Gerät hat den Termin zwischen Anzeige und Klick verschoben.
    const moved=[...plan];moved[4]='14:30';
    await assert.rejects(update(change(check,'booked',{...proof,plan:moved})),/AH_INQUIRY_BOOKING/);
    const booked=(await update(change(check,'booked',proof))).rows[0];
    assert.equal(booked.job,1);
    assert.equal(Date.parse(booked.expiresAt)-Date.parse(booked.updatedAt),30*day);
    await assert.rejects(update(change(booked,'review')),/AH_INQUIRY_STATE/);
    await submit(key);
    const duplicate=(await list()).rows.find(x=>x.id!==booked.id);
    await assert.rejects(update(change(duplicate,'booked',{...link,...proof})),/AH_INQUIRY_BOOKING/);
    const closed=(await update(change(booked,'closed'))).rows.find(x=>x.id===booked.id);
    assert.equal(closed.expiresAt,booked.expiresAt);
    await assert.rejects(update(change(closed,'review')),/AH_INQUIRY_STATE/);
    assert.deepEqual(await submit(key,data,req),{ok:true});
    assert.equal((await list()).rows.length,2);
    const afterBook=await w.rpc('ah_workshop_snapshot');
    assert.deepEqual(afterBook.data,w.before.data);
    assert.equal(afterBook.revision,w.before.revision);
    assert.equal((await db.query('select chosen,revoked from ah_approvals.bookings')).rows[0].chosen,null);
  });
  await t.test('Schutz bei vielen Eingängen zählt weder erneute Zustellung noch fremde Garage',async()=>{
    const second=(await w.other.configure(0)).settings.key;
    for(let i=0;i<8;i++)await submit(key);
    await assert.rejects(submit(key),/AH_INQUIRY_RATE/);
    assert.deepEqual(await submit(key,data,req),{ok:true});
    assert.deepEqual(await submit(second),{ok:true});
    assert.equal((await list()).rows.length,10);
    for(let batch=1;batch<8;batch++){
      await db.query("update ah_inquiries.items set created_at=now()-interval '1 hour' where garage=$1",[garages.own]);
      for(let i=0;i<10;i++)await submit(key);
    }
    await db.query("update ah_inquiries.items set created_at=now()-interval '1 hour' where garage=$1",[garages.own]);
    await assert.rejects(submit(key),/AH_INQUIRY_RATE/);
    assert.equal((await list()).rows.length,80);
  });
  await t.test('Ablauf entfernt alle enthaltenen Daten, auch unberührte und geschlossene Anfragen',async()=>{
    await db.exec("update ah_inquiries.items set expires_at=now(); update ah_inquiries.receipts set expires_at=now()");
    assert.deepEqual((await list()).rows,[]);
    const counts=async()=> (await db.query(`select (select count(*)::int from ah_inquiries.items) items,
      (select count(*)::int from ah_inquiries.receipts) receipts`)).rows[0];
    assert.deepEqual(await counts(),{items:1,receipts:1});
    // Echten Löschbefehl aus der Migration ausführen. PGlite selbst enthält kein pg_cron.
    const sql=await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8');
    const cron=sql.match(/cron\.schedule\('autohelfer-inquiry-expiry','\* \* \* \* \*','([^']+)'\)/);
    assert.ok(cron);
    await db.exec(cron[1]);
    assert.deepEqual(await counts(),{items:0,receipts:0});
    assert.equal((await list()).settings.key,key);
    await assert.rejects(update(change(r,'closed')),/AH_INQUIRY_STALE/);
  });
  await t.test('Keine zweite Einladung aus einer veralteten Ansicht, Tagesprüfung bleibt lesbar',async()=>{
    const before=w.before.data.kunden[0],email='test@example.test';
    await w.rpc('ah_workshop_patch',{p_operations:[{kind:'kunden',id:1,before,after:{...before,email}}],p_request_id:randomUUID()});
    const today=(await db.query("select (now() at time zone 'Europe/Zurich')::date::text d")).rows[0].d;
    const contact=(p_action,p_data={},p_rev=0,p_id=null)=>w.rpc('ah_contact_manage',{p_action,p_data,p_rev,p_id,p_request:randomUUID()});
    const bind=async(work,state='review',vehicle=2)=>{
      await submit(key,{...input,work});
      const r=(await list()).rows[0];
      return (await update(change(r,state,{customer:1,vehicle}))).rows.find(x=>x.id===r.id);
    };
    const pending=await bind('  SERVICE  ','received');
    await contact('consent',{customer:1,purpose:'appointment_invite',channel:'mail',state:'ok',dest:email,source:'Lokale Prüfung',attested:true});
    await contact('due',{customer:1,vehicle:2,topic:'service',state:'date',due:today,source:'manual',attested:true});
    const daily=()=>w.rpc('ah_contact_manage',{p_action:'daily'});
    const proposal=(await daily()).proposals.find(p=>p.vehicle===2&&p.topic==='service');
    assert.equal(proposal.status,'proposal');
    const approve=()=>contact('approve',{reviewed:true},proposal.rev,proposal.id);
    await assert.rejects(approve(),/AH_INQUIRY_OPEN/);
    assert.equal((await daily()).proposals.find(p=>p.id===proposal.id).status,'proposal');
    await update(change(pending,'closed'));
    // Anderer Anlass, anderes Fahrzeug, andere Garage und unzugeordneter Text sperren nicht.
    await bind('Räderwechsel','offered');
    await bind('Service','review',1);
    await submit(key,{...input,work:'Unklar'});
    const otherKey=(await w.other.list()).settings.key;
    await submit(otherKey,{...input,work:'Service'});
    await w.other.update(change((await w.other.list()).rows[0],'review',{customer:1,vehicle:2}));
    const fresh=(await daily()).proposals.find(p=>p.id===proposal.id);
    const approved=(await contact('approve',{reviewed:true},fresh.rev,fresh.id)).proposal;
    assert.equal(approved.status,'approved');
    const claim=()=>contact('claim',{},approved.rev,approved.id);
    const ambiguous=await bind('MFK und Service','review');
    await assert.rejects(claim(),/AH_INQUIRY_OPEN/);
    const saved=(await db.query('select status,claim from ah_contacts.proposals where id=$1',[approved.id])).rows[0];
    assert.deepEqual(saved,{status:'approved',claim:null});
    await db.query('update ah_inquiries.items set expires_at=now() where id=$1',[ambiguous.id]);
    // Kein Versand. Der Rückgabewert bleibt in der isolierten Prüfdatenbank.
    assert.equal((await claim()).proposal.status,'claimed');
  });
  await t.test('Drei Sprachen und mehrere Arbeiten grenzen den Anlass wie im Eingang ein',async()=>{
    const topics=['service','mfk','wheels'];
    for(const [work,expected] of [
      ['  ENTretien  ',['service']],['Servizio',['service']],['RÄDERWECHSEL',['wheels']],
      ['Changement de roues, Expertise',['mfk','wheels']],['MFK-Vorbereitung, Service',['service','mfk']],
      ['Collaudo, Cambio ruote, Riparazione',['mfk','wheels']],['Reparatur',topics],['',topics]]){
      const actual=await db.query('select x from unnest($1::text[]) x where ah_inquiries.matches_topic($2,x)',[topics,work]);
      assert.deepEqual(actual.rows.map(r=>r.x),expected,work);
    }
  });
  await t.test('Verschiebung auf zweitem Gerät trotz alter Bestätigung erkennen',async()=>{
    await submit(key);
    const pending=(await list()).rows[0];
    const readJob=async()=>(await w.rpc('ah_workshop_snapshot')).data.auftraege.find(j=>j.id===1);
    const tomorrow=(await db.query("select ((now() at time zone 'Europe/Zurich')::date+1)::text d")).rows[0].d;
    const move=async ankunft=>{
      const before=await readJob();
      await w.rpc('ah_workshop_patch',{p_request_id:randomUUID(),p_operations:[{
        kind:'auftraege',id:1,before,after:{...before,datum:tomorrow,ankunft}
      }]});
      return (await db.query('select ah_approvals.plan($1::jsonb) plan',[JSON.stringify(await readJob())])).rows[0].plan;
    };
    const confirm=plan=>w.rpc('ah_contact_manage',{p_action:'confirm_appointment',p_request:randomUUID(),p_data:{job:1,reviewed:true,plan}});
    const previous=await move('09:00');
    await confirm(previous);
    const current=await move('10:00');
    await assert.rejects(update(change(pending,'booked',{...link,plan:previous,confirmed:true})),/AH_INQUIRY_BOOKING/);
    await assert.rejects(update(change(pending,'booked',{...link,plan:current})),/AH_INQUIRY_BOOKING/);
    await confirm(current);
    const done=await update(change(pending,'booked',{...link,plan:current}));
    assert.equal(done.rows.find(row=>row.id===pending.id).state,'booked');
  });
});
