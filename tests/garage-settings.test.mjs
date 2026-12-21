import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

const base=garages.own,admin=users.admin;
const common={name:'Garage Aare GmbH',strasse:'Testweg',plz:'4000',ort:'Basel',uid:'CHE-000.000.000 MWST',
  telefon:'+41 61 000 00 00',email:'info@example.org',iban:'CH93 0076 2011 6238 5295 7'};
const f={...common,rechtsform:'',nr:'14',qr_iban:'CH4431999123000889012',bank:'Testbank',website:'www.example.org',
  mwst_satz:8.1,zahlungsfrist_tage:30,mahnung1_frist_tage:14,mahnung1_gebuehr:0,
  mahnung2_frist_tage:14,mahnung2_gebuehr:20,mahnung3_frist_tage:14,mahnung3_gebuehr:40};
const g={...common,name:'Garage Aare',claim:'An- und Verkauf',tagline:'Inspektion & Reparaturen',web:'https://example.org',
  zahlungsbedingungen:'30 Tage netto.\nDanke!',zahlungsfrist:'30',stundenansatz:175,mwstPflichtig:true,mwstSatz:8.1};

test('Gemeinsame Garageneinstellungen',async t=>{
  const {db,rpc,authenticated,close}=await workshopDatabase();
  t.after(close);
  for(const actor of [admin,users.other]){
    await rpc('ah_workshop_import',{p_request_id:randomUUID(),p_data:seedWorkshop()},actor);
  }
  const call=(args={},user=admin)=>rpc('ah_garage_settings',{p_garage:base,p_actor:user,p_rev:-1,...args},user);
  const save=(p_rev,p_change)=>call({p_rev,p_change});
  const before=await rpc('ah_workshop_snapshot');

  await t.test('Erstabruf, erstes Speichern, atomarer Versionsvergleich und beide Abschnitte',async()=>{
    assert.deepEqual(await call(),{garage:base,rev:0,data:{},history:[]});
    assert.deepEqual(await call({p_rev:0,p_change:null}),{garage:base,rev:0});
    const first=await save(0,{f});
    assert.equal(first.rev,1);
    assert.deepEqual(first.data,{f});
    assert.deepEqual(first.history[0].fields.sort(),Object.keys(f).map(k=>'f.'+k).sort());
    assert.equal(first.history[0].actor,'Test Leitung');
    assert.ok(Number.isFinite(Date.parse(first.history[0].at)));
    assert.deepEqual(await call({p_rev:1}),{garage:base,rev:1});
    await assert.rejects(save(0,{g}),/AH_SETTINGS_CONFLICT/);
    const second=await save(1,{g});
    assert.equal(second.rev,2);
    assert.deepEqual(second.data,{f,g});
    assert.deepEqual(await save(2,{f,g}),second);
    assert.deepEqual(await call(),second);
    const changed={...f,mahnung2_gebuehr:25.5,iban:''};
    const third=await save(2,{f:changed});
    assert.deepEqual(third.data,{f:changed,g});
    assert.deepEqual(third.history[0].fields.sort(),['f.iban','f.mahnung2_gebuehr']);
    assert.ok(!JSON.stringify(third.history).includes(common.iban));
    assert.deepEqual(third.history.map(h=>h.rev),[3,2,1]);
    await assert.rejects(save(2,{f}),/AH_SETTINGS_CONFLICT/);
    await assert.rejects(save(null,{f}),/AH_SETTINGS_CONFLICT/);
    assert.deepEqual(await call(),third);
    const after=await rpc('ah_workshop_snapshot');
    assert.deepEqual(after.data,before.data);
    assert.equal(after.revision,before.revision);
  });

  await t.test('Falsche Typen, Teilobjekte, negative Zahlen, Kontofehler und zusätzliche Daten sind unzulässig',async()=>{
    const old=await call();
    for(const bad of [
      [],1,{}, {f:null}, {g:[]}, {f:{name:'Nur Name'}},{g:{name:'Nur Name'}},{f,auftrag:{}},
      ...[{rechtsform:'AG'},{name:' '},{name:42},{strasse:null},{plz:[4000]},{bank:{a:'x'}},{uid:'Fehler'},
        {iban:'CH93 0076 2011 6238 5295 8'},{qr_iban:common.iban},{qr_iban:'CH4431999123000889011'},
        {zahlungsfrist_tage:0},{zahlungsfrist_tage:366},{mahnung1_frist_tage:3.5},{mahnung2_frist_tage:3651},
        {mahnung2_gebuehr:'4'},{mahnung1_gebuehr:0.123},{mahnung3_gebuehr:-10},{mwst_satz:101},
        {name:'<img>'},{nr:'12\n34'},{website:'javascript:alert(1)'},{website:'file:///privat'}].map(v=>({f:{...f,...v}})),
      ...[{logo:'lokal'},{wallee_payment_link:'lokal'},{wallee_space_id:'1'},{ah_ocr_key:'lokal'},{iban:'Konto'},
        {claim:'Sk-ant-secret'},{tagline:'a'.repeat(201)},{zahlungsbedingungen:'a'.repeat(1201)},
        {zahlungsfrist:30},{zahlungsfrist:'91'},{stundenansatz:-1},{mwstPflichtig:'true'},{mwstSatz:-1}]
        .map(v=>({g:{...g,...v},f}))
    ])await assert.rejects(save(old.rev,bad),/AH_SETTINGS_INVALID/,JSON.stringify(bad));
    assert.deepEqual(await call(),old);
  });

  await t.test('Private Tabellen ohne Direktrechte, kein Zugriff für Gäste, Mechaniker oder eine andere Garage',async()=>{
    const rows=await db.query("select relname,relrowsecurity from pg_class where relnamespace='ah_core'::regnamespace and relkind='r' and relname like 'garage_settings%'");
    assert.equal(rows.rows.length,2);
    for(const {relname,relrowsecurity} of rows.rows){
      assert.equal(relrowsecurity,true);
      await assert.rejects(authenticated(admin,tx=>tx.query('select * from ah_core.'+relname)),/permission denied/);
      await assert.rejects(authenticated(admin,tx=>tx.query('delete from ah_core.'+relname)),/permission denied/);
    }
    await assert.rejects(db.transaction(async tx=>{
      await tx.exec('set local role anon');
      return tx.query('select public.ah_garage_settings($1,$2,-1)',[base,admin]);
    }),/permission denied/);
    for(const args of [{},{p_change:{f},p_rev:3}]){
      for(const user of [users.pascal,users.other]){
        await assert.rejects(call(args,user),/AH_SETTINGS_DENIED/);
        await assert.rejects(call({...args,p_actor:admin},user),/AH_SETTINGS_DENIED/);
      }
      await assert.rejects(call({...args,p_garage:garages.other}),/AH_SETTINGS_DENIED/);
      await assert.rejects(call({...args,p_actor:null}),/AH_SETTINGS_DENIED/);
    }
    assert.deepEqual((await call({p_garage:garages.other},users.other)).data,{});
    for(const active of [false,null]){
      await db.query('update public.profile set aktiv=$1 where id=$2',[active,admin]);
      await assert.rejects(call(),/AH_(PROFILE_REQUIRED|SETTINGS_DENIED)/);
      await assert.rejects(save(3,{f}),/AH_(PROFILE_REQUIRED|SETTINGS_DENIED)/);
    }
    await db.query('update public.profile set aktiv=true where id=$1',[admin]);
  });

  await t.test('Getrennte Versionen und Historien für Test- und Echtbetrieb, kein Rückfall auf die Stammgarage',async()=>{
    const old=await call();
    const live=(await db.query('select ah_core.operation_provision($1,$2) as id',[base,admin])).rows[0].id;
    const inLive=args=>call({p_garage:live,...args});
    await assert.rejects(inLive({}),/AH_OPERATION_SCOPE/);
    await assert.rejects(inLive({p_rev:0,p_change:{f}}),/AH_OPERATION_SCOPE/);
    await rpc('ah_operation_start',{p_actor:admin,p_base:base,p_live:live,p_settings:{}});
    assert.deepEqual(await inLive({}),{garage:live,rev:0,history:[],data:{}});
    const liveCompany={...f,name:'Garage Echt',iban:'',qr_iban:'',bank:''};
    const fresh=await inLive({p_rev:0,p_change:{f:liveCompany}});
    assert.equal(fresh.rev,1);
    assert.deepEqual(fresh.data,{f:liveCompany});
    assert.equal(fresh.history.length,1);
    await assert.rejects(call({p_garage:live},users.other),/AH_OPERATION_SCOPE/);
    await assert.rejects(inLive({p_rev:0,p_change:{f}}),/AH_SETTINGS_CONFLICT/);
    await assert.rejects(inLive({p_garage:'live-'+randomUUID()}),/AH_OPERATION_SCOPE/);
    await authenticated(admin,async tx=>{
      const read='select public.ah_garage_settings($1,$2,-1) as result';
      assert.deepEqual((await tx.query(read,[live,admin])).rows[0].result,fresh);
      assert.deepEqual((await tx.query(read,[base,admin])).rows[0].result,old);
      await tx.query('select ah_core.operation_bind($1,$2)',[live,admin]);
      assert.deepEqual((await tx.query(read,[live,admin])).rows[0].result,fresh);
      assert.equal((await tx.query("select current_setting('autohelfer.live') as scope")).rows[0].scope,live);
    });
    await assert.rejects(authenticated(admin,async tx=>{
      await tx.query('select ah_core.operation_bind($1,$2)',[live,admin]);
      await tx.query('select public.ah_garage_settings($1,$2,3,$3)',[base,admin,{f}]);
    }),/AH_SETTINGS_DENIED/);
    assert.deepEqual(await call(),old);
  });

  await t.test('Version und Änderungsverlauf sind für mehrere Admins derselben Garage gemeinsam',async()=>{
    const other=randomUUID();
    await db.query("insert into public.profile(id,garage_id,rolle,vorname,nachname) values($1,$2,'admin','Weitere','Leitung')",[other,base]);
    const live=(await rpc('ah_operation_state',{p_actor:admin,p_base:base})).live;
    await assert.rejects(call({p_garage:live},other),/AH_OPERATION_SCOPE/);
    const old=await call();
    assert.deepEqual(await call({},other),old);
    for(let i=1;i<=12;i++){
      const args={p_rev:old.rev+i-1,p_change:{g:{...g,stundenansatz:175+i}}};
      await call(args,other);
    }
    const now=await call();
    assert.equal(now.rev,old.rev+12);
    assert.equal(now.history.length,10);
    assert.equal(now.history[0].actor,'Weitere Leitung');
    assert.deepEqual(now.history[0].fields,['g.stundenansatz']);
    const stored=await db.query('select actor from ah_core.garage_settings_history where garage=$1 order by rev desc',[base]);
    assert.equal(stored.rows.length,now.rev);
    assert.equal(stored.rows[0].actor,other);
    assert.equal(stored.rows.at(-1).actor,admin);
    const signals=id=>authenticated(id,async tx=>(await tx.query('select * from public.ah_settings_signals order by live')).rows);
    assert.deepEqual(await signals(admin),[{actor:admin,live:false},{actor:admin,live:true}]);
    assert.deepEqual(await signals(other),[{actor:other,live:false}]);
    assert.deepEqual(await signals(users.pascal),[]);
    assert.deepEqual(await signals(users.other),[]);
    await assert.rejects(authenticated(admin,tx=>tx.query('delete from public.ah_settings_signals')),/permission denied/);
    await db.query('update public.profile set aktiv=false where id=$1',[other]);
    assert.deepEqual(await signals(other),[]);
  });
});
