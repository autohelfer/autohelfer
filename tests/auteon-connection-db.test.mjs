import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

// PGlite kennt den Supabase-Dienst und Vault nicht. Nur in dieser Testdatenbank
// bilden wir Aufruf und Rückgabe mit erfundenen Werten nach, keine Verschlüsselung.
async function mockVault(db){
  await db.exec(`
    create role service_role bypassrls;
    grant usage on schema ah_core to service_role;
    create schema vault;
    create table vault.entries(id uuid primary key default gen_random_uuid(),name text unique,body text);
    create view vault.decrypted_secrets as select id,name,body as decrypted_secret from vault.entries;
    create function vault.create_secret(payload text,label text) returns uuid language sql as $$
      insert into vault.entries(name,body) values(label,payload) returning id
    $$;
  `);
  const dir=new URL('../supabase/migrations/',import.meta.url);
  const file=(await readdir(dir)).find(name=>name.endsWith('_auteon_connection.sql'));
  const sql=await readFile(new URL(file,dir),'utf8');
  // Im gemeinsamen Testaufbau wird die Migration zunächst ohne service_role geladen.
  await db.exec(sql.match(/do \$grants\$[\s\S]*?\$grants\$;/)[0]);
}

test('AUTEON · Verbindungen nur serverseitig und je Garage und Betriebsart getrennt',async t=>{
  const {db,rpc,close}=await workshopDatabase();
  t.after(close);
  await mockVault(db);
  const base=garages.own,admin=users.admin;
  const rpcName='public.ah_auteon_connection',helper='ah_core.auteon_connection';
  const denied={code:'42501'},input={code:'22023'},existing={code:'23505'};
  const call=({actor=admin,garage=base,mode='test',action='status',id=null,secret=null,
    role='service_role',fn=rpcName}={})=>db.transaction(async tx=>{
      await tx.exec('set local role '+role);
      return (await tx.query('select '+fn+'($1,$2,$3,$4,$5,$6) as r',
        [actor,garage,mode,action,id,secret])).rows[0].r;
    });
  const provision=async (garage,actor)=>(await db.query(
    'select ah_core.operation_provision($1,$2) as g',[garage,actor])).rows[0].g;
  const count=async ()=>(await db.query('select count(*)::int n from vault.entries')).rows[0].n;
  const testKey={action:'save',id:'sample-id-a',secret:'sample-+-Aa/"!'};
  const liveKey={action:'save',mode:'live',id:'sample-id-b',secret:'example-b'};
  const read={action:'read'};
  const state={action:'state'};
  const on={garage:base,mode:'test',configured:true,enabled:true};
  const active={...on,client_id:testKey.id,client_secret:testKey.secret};
  for(const actor of [admin,users.other]){
    await rpc('ah_workshop_import',{p_request_id:randomUUID(),p_data:seedWorkshop()},actor);
  }
  await assert.rejects(call(),denied);
  const live=await provision(base,admin);
  const otherLive=await provision(garages.other,users.other);
  const staged={garage:live,mode:'live',configured:true,enabled:false};
  const colleague=randomUUID();
  await db.query("insert into public.profile(id,garage_id,rolle,aktiv) values($1,$2,'admin',true)",[colleague,base]);

  await t.test('Weder Browser noch Mechaniker haben Zugriff. Kein direktes Tabellenrecht.',async()=>{
    for(const role of ['anon','authenticated','service_role']){
      if(role!=='service_role'){
        for(const fn of [rpcName,helper]){
          await assert.rejects(call({role,fn}),denied);
          await assert.rejects(call({role,fn,...testKey}),denied);
          await assert.rejects(call({role,fn,...read}),denied);
        }
      }
      const checks=await db.query(`select
        has_table_privilege($1,'ah_core.auteon_connections','select,insert,update,delete') direct,
        (select relrowsecurity from pg_class where oid='ah_core.auteon_connections'::regclass) rls,
        (select prosecdef from pg_proc where oid='public.ah_auteon_connection'::regproc) definer`,[role]);
      assert.deepEqual(checks.rows,[{direct:false,rls:true,definer:false}]);
    }
    for(const actor of [null,users.pascal,users.other,randomUUID()]){
      for(const p of [{},testKey,liveKey,read,state])await assert.rejects(call({...p,actor}),denied);
    }
    for(const garage of [null,'',live,garages.other,'live-'+randomUUID()]){
      await assert.rejects(call({garage,...liveKey}),denied);
      await assert.rejects(call({garage,...read}),denied);
    }
    await assert.rejects(call({actor:colleague}),denied);
    await assert.rejects(call({actor:colleague,...testKey}),denied);
    assert.deepEqual(await call(read),{...on,configured:false,enabled:false});
    assert.deepEqual(await call(state),{...on,configured:false,enabled:false});
    assert.equal(await count(),0);
  });

  await t.test('Ungültige Eingaben und veraltete Profile gesperrt',async()=>{
    for(const patch of [{id:null},{id:''},{secret:null},{secret:' '},{id:'id\n'},{secret:'a\tb'},
      {secret:'A'.repeat(2049)},{id:'A'.repeat(513)},{action:'status'},{action:'read'},
      {action:'delete'},{action:'enable'},{action:null},{mode:'standard'},{mode:null}]){
      await assert.rejects(call({...testKey,...patch}),input);
    }
    await db.query('update public.profile set aktiv=false where id=$1',[admin]);
    await assert.rejects(call(testKey),denied);
    await db.query('update public.profile set aktiv=true where id=$1',[admin]);
    assert.equal(await count(),0);
  });

  await t.test('Echtzugang im Testbereich vorbereiten, ohne Zugriff oder Aktivierung',async()=>{
    assert.deepEqual(await call({mode:'live'}),{...staged,configured:false});
    assert.deepEqual(await call(liveKey),staged);
    assert.deepEqual(await call({mode:'live'}),staged);
    await assert.rejects(call({...read,mode:'live'}),denied);
    await assert.rejects(call({...state,mode:'live'}),denied);
    await assert.rejects(call({...read,mode:'live',garage:live}),denied);
    await assert.rejects(call({...state,mode:'live',garage:live}),denied);
    assert.deepEqual(await call(read),{...on,configured:false,enabled:false});
    await assert.rejects(call({...liveKey,mode:'test'}),existing);
    await assert.rejects(call({...testKey,actor:users.other,garage:garages.other,id:liveKey.id}),existing);
    assert.equal(await count(),1);
  });

  await t.test('Keine Schlüssel in Metadaten, keine Ersetzung oder Wiederverwendung',async()=>{
    assert.deepEqual(await call(testKey),on);
    assert.deepEqual(await call(),on);
    assert.deepEqual(await call(read),active);
    assert.deepEqual(await call({...read,actor:colleague}),active);
    assert.deepEqual(await call({...state,actor:colleague}),on);
    for(const patch of [{},{secret:'another'},{id:'another'}]){
      await assert.rejects(call({...testKey,...patch}),existing);
    }
    assert.deepEqual(await call(read),active);
    const rows=JSON.stringify((await db.query('select * from ah_core.auteon_connections')).rows);
    for(const k of [testKey.id,liveKey.id,testKey.secret,liveKey.secret])assert.equal(rows.includes(k),false);
    assert.equal(await count(),2);
  });

  await t.test('Inhaber, Konfiguration und gesonderte Freigabe für Echtbetrieb erforderlich',async()=>{
    const target={garage:live,mode:'live'};
    await rpc('ah_operation_start',{p_actor:admin,p_base:base,p_live:live,p_settings:{}});
    assert.deepEqual(await call({...target,...read}),staged);
    await db.query('update ah_core.auteon_connections set enabled=true where garage=$1',[live]);
    assert.deepEqual(await call(target),{...staged,enabled:true});
    assert.deepEqual(await call({...target,...state}),{...staged,enabled:true});
    assert.deepEqual(await call({...target,...read}),{...staged,enabled:true,
      client_id:liveKey.id,client_secret:liveKey.secret});
    assert.deepEqual(await call(read),active);
    await assert.rejects(call({garage:live,...read}),denied);
    await assert.rejects(call({mode:'live',...read}),denied);
    await assert.rejects(call({actor:colleague,...read,...target}),denied);
    await assert.rejects(call({actor:colleague,...state,...target}),denied);
    await assert.rejects(call({actor:users.other,...read,...target}),denied);
    await db.query('update public.profile set aktiv=false where id=$1',[admin]);
    await assert.rejects(call({...read,...target}),denied);
    await db.query('update public.profile set aktiv=true where id=$1',[admin]);
    await db.query('update ah_core.auteon_connections set enabled=false where garage=$1',[live]);
    assert.deepEqual(await call({...target,...read}),staged);
  });

  await t.test('Fehlender oder fremder Vault-Eintrag liefert weder Schlüssel noch Fehlerdetails',async()=>{
    await db.query(`update vault.entries set body=(select body from vault.entries where name=$1)
      where name=$2`,['autohelfer.auteon.'+live,'autohelfer.auteon.'+base]);
    for(const bad of [null,'invalid-json-secret','{}']){
      if(bad)await db.query('update vault.entries set body=$1 where name=$2',[bad,'autohelfer.auteon.'+base]);
      await assert.rejects(call(read),{message:'AH_AUTEON_VAULT'});
    }
    await db.query('delete from vault.entries where name=$1',['autohelfer.auteon.'+base]);
    await assert.rejects(call(read),{message:'AH_AUTEON_VAULT'});
    // Bereits beim Öffnen des Auftrags wird nur der Konfigurationsstand gelesen.
    assert.deepEqual(await call(state),on);
    await assert.rejects(call(testKey),existing);
  });

  // Das zweite Betriebspaar bleibt vollständig im CRM-Testbetrieb.
  const owner={actor:users.other,garage:garages.other};
  const ownerState={...owner,mode:'live',action:'owner_state'};
  const ownerRead={...ownerState,action:'owner_read'};
  const portalState={garage:otherLive,mode:'live',configured:true,enabled:true,ownerPortal:true};
  const enablePortal=(enabled,garage=owner.garage)=>db.query(
    'update ah_core.operation_pairs set auteon_owner_portal=$1 where base=$2',[enabled,garage]);
  const crmState=()=>rpc('ah_operation_state',{p_actor:owner.actor,p_base:owner.garage},owner.actor);

  await t.test('Separater Inhaberzugang startet gesperrt und öffnet keinen CRM-Echtbestand',async()=>{
    const initial=await crmState();
    assert.equal(initial.mode,'test');
    assert.equal(initial.configured,false);
    for(const args of [ownerState,ownerRead])await assert.rejects(call(args),denied);
    await enablePortal(true);
    for(const args of [ownerState,ownerRead]){
      assert.deepEqual(await call(args),{...portalState,configured:false,enabled:false});
      for(const patch of [{mode:'test'},{actor:admin},{actor:users.pascal},{actor:null},
        {garage:base},{garage:otherLive},{garage:live},{garage:null},{garage:'live-'+randomUUID()}]){
        await assert.rejects(call({...args,...patch}),denied);
      }
      for(const patch of [{id:'x'},{secret:'x'},{mode:null}])await assert.rejects(call({...args,...patch}),input);
    }
    assert.deepEqual(await call({...owner,mode:'live'}),{...portalState,enabled:false,configured:false});
    const unconfigured={garage:owner.garage,mode:'test',configured:false,enabled:false};
    assert.deepEqual(await call(owner),unconfigured);
    assert.deepEqual(await call({...owner,...state}),{...unconfigured,ownerPortal:true});
    assert.deepEqual(await call({...owner,...read}),{...unconfigured,ownerPortal:true});
    assert.deepEqual(await call({...owner,action:'save',id:'test-C',secret:'test-secret-C'}),
      {...on,garage:owner.garage});
    assert.deepEqual(await call({...owner,...read}),{...on,garage:owner.garage,ownerPortal:true,
      client_id:'test-C',client_secret:'test-secret-C'});
    assert.deepEqual(await call(ownerRead),{...portalState,configured:false,enabled:false});
    assert.deepEqual(await call({...owner,mode:'live',action:'save',id:'live-D',secret:'live-secret-D'}),
      {...portalState,enabled:false});
    assert.deepEqual(await call(ownerState),portalState);
    assert.deepEqual(await call(ownerRead),{...portalState,client_id:'live-D',client_secret:'live-secret-D'});
    for(const role of ['authenticated','anon']){
      for(const fn of [rpcName,helper]){
        for(const args of [ownerState,ownerRead])await assert.rejects(call({...args,role,fn}),denied);
      }
      assert.equal((await db.query("select has_column_privilege($1,'ah_core.operation_pairs','auteon_owner_portal','UPDATE') as allowed",
        [role])).rows[0].allowed,false);
    }
    assert.deepEqual(await call({...owner,mode:'live'}),{...portalState,enabled:false});
    for(const action of ['state','read']){
      for(const garage of [owner.garage,otherLive])await assert.rejects(call({...owner,mode:'live',action,garage}),denied);
    }
    assert.deepEqual(await crmState(),initial);
  });

  await t.test('Kein Zugriff für Kollegen oder fremde Garagen, bei Inaktivität oder nach Widerruf',async()=>{
    await db.query('update public.profile set garage_id=$1 where id=$2',[owner.garage,colleague]);
    for(const args of [ownerState,ownerRead]){
      await assert.rejects(call({...args,actor:colleague}),denied);
      await assert.rejects(call({...args,actor:admin,garage:base}),denied);
    }
    assert.deepEqual(await call({...owner,...state,actor:colleague}),{...on,garage:owner.garage});
    assert.deepEqual(await call({...owner,...read,actor:colleague}),{...active,garage:owner.garage,
      client_id:'test-C',client_secret:'test-secret-C'});
    await db.query('update public.profile set aktiv=false where id=$1',[owner.actor]);
    for(const args of [ownerState,ownerRead])await assert.rejects(call(args),denied);
    await db.query('update public.profile set aktiv=true where id=$1',[owner.actor]);
    await enablePortal(false);
    for(const args of [ownerState,ownerRead])await assert.rejects(call(args),denied);
    assert.deepEqual(await call({...owner,...state}),{...on,garage:owner.garage});
    assert.deepEqual(await call({...owner,mode:'live'}),{...staged,garage:otherLive});
    // Auch nach einem regulären CRM-Start funktioniert der Sonderweg nur von der Basis aus.
    await enablePortal(true,base);
    for(const args of [ownerState,ownerRead])await assert.rejects(call({...args,actor:admin,garage:live}),denied);
    assert.deepEqual(await call({mode:'live',garage:live,...read}),staged);
    await enablePortal(false,base);
  });

  await t.test('Inhaber und Vault-Eintrag müssen zum exakten Ziel passen, Metadaten bleiben schlüsselfrei',async()=>{
    await enablePortal(true);
    await db.query('update ah_core.auteon_connections set owner_id=$1 where garage=$2',[colleague,otherLive]);
    for(const args of [ownerState,ownerRead])await assert.rejects(call(args),denied);
    await db.query('update ah_core.auteon_connections set owner_id=$1 where garage=$2',[owner.actor,otherLive]);
    const name='autohelfer.auteon.'+otherLive;
    const valid={garage:otherLive,mode:'live',client_id:'live-D',client_secret:'live-secret-D'};
    for(const patch of [{garage:live},{mode:'test'},{client_id:'test-C'},{client_secret:''},{client_secret:42}]){
      await db.query('update vault.entries set body=$1 where name=$2',[JSON.stringify({...valid,...patch}),name]);
      await assert.rejects(call(ownerRead),{message:'AH_AUTEON_VAULT'});
      assert.deepEqual(await call(ownerState),portalState);
    }
    await db.query('delete from vault.entries where name=$1',[name]);
    await assert.rejects(call(ownerRead),{message:'AH_AUTEON_VAULT'});
    assert.deepEqual(await call(ownerState),portalState);
  });
});
