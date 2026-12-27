import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

// Synthetische Dateiköpfe für die RPC. Keine Fotos aus dem Garagenbetrieb.
const file=(mime,prefix,tail='Testdatei'.repeat(25))=>({mime,body:Buffer.concat([Buffer.from(prefix,'hex'),Buffer.from(tail)]).toString('base64')});
const jpg=file('image/jpeg','ffd8ff'),png=file('image/png','89504e470d0a1a0a');
const webp=file('image/webp','524946460000000057454250'),pdf=file('application/pdf','255044462d');
const clean=row=>{if(!row)return null;const copy={...row};delete copy.updatedAt;return copy};
const change=(kind,before,values)=>({kind,id:before?.id??values.id,before:clean(before),after:{...clean(before),...values}});
const name='ah_registration',garage=garages.own,actor=users.admin;
const args=(p_action,p_data={},p_request_id=null)=>({p_garage:garage,p_actor:actor,p_action,p_data,p_request_id});

test('Fahrzeugausweis · geschütztes Archiv, Übergabe und gemeinsamer Schreibweg',async t=>{
  const migrations=new URL('../supabase/migrations/',import.meta.url);
  const files=(await readdir(migrations)).filter(f=>/^\d{14}_vehicle_registration\.sql$/.test(f));
  assert.equal(files.length,1);
  const {db,rpc,authenticated,close}=await workshopDatabase({stopBefore:files[0]});
  t.after(close);
  const data=seedWorkshop();
  Object.assign(data.fahrzeuge[0],{treibstoff:'bestehender Wert',vin:'WVWZZZ1JZXW000001',stammnummer:'654.321.012'});
  for(const user of [actor,users.other])await rpc('ah_workshop_import',{p_data:data,p_request_id:randomUUID()},user);
  const snapshot=()=>rpc('ah_workshop_snapshot');
  const old=await snapshot();
  await db.exec(await readFile(new URL(files[0],migrations),'utf8'));
  const call=(action,d={},id=null)=>rpc(name,args(action,d,id));
  const pairs=()=>db.query('select code,garage,actor from ah_documents.transfers');
  const archive=(vehicle=1)=>call('list',{vehicle});
  const save=(d,id=randomUUID())=>call('save',d,id);
  const payload=async(vehicle=1,customer=1)=>{const {data:s}=await snapshot();return {
    vehicle,customer,beforeVehicle:clean(s.fahrzeuge.find(x=>x.id===vehicle)),
    beforeCustomer:clean(s.kunden.find(x=>x.id===customer)),operations:[],...jpg}};
  const admin2=randomUUID();
  await db.query("insert into public.profile(id,garage_id,rolle,aktiv) values ($1,$2,'admin',true)",[admin2,garage]);
  await t.test('Upgrade lässt vorhandene Werkstatt unverändert. Kein Tabellenzugriff und keine privaten Hilfsrechte',async()=>{
    assert.equal((await snapshot()).revision,old.revision);
    assert.deepEqual((await snapshot()).data,old.data);
    assert.deepEqual(await archive(),{items:[]});
    for(const table of ['ah_documents.archive','ah_documents.transfers']){
      assert.equal((await db.query('select relrowsecurity from pg_class where oid=$1::regclass',[table])).rows[0].relrowsecurity,true);
      for(const op of ['select * from ','delete from '])
        await assert.rejects(authenticated(actor,tx=>tx.query(op+table)),/permission denied/);
    }
    const {rows}=await db.query("select proname,has_function_privilege('authenticated',oid,'execute') as ok,has_function_privilege('anon',oid,'execute') as guest from pg_proc where pronamespace='ah_documents'::regnamespace");
    assert.deepEqual(rows.filter(r=>r.ok).map(r=>r.proname),['registration']);
    assert.deepEqual(rows.filter(r=>r.guest),[]);
    await assert.rejects(db.transaction(async tx=>{
      await tx.exec('set local role anon');return tx.query("select public.ah_registration($1,$2,'start')",[garage,actor]);
    }),/permission denied/);
    await assert.rejects(rpc(name,args('start'),''),/AH_LOGIN_REQUIRED/);
    for(const who of [users.pascal,users.other,admin2])
      await assert.rejects(rpc(name,args('start'),who),/AH_ADMIN_REQUIRED/);
    await assert.rejects(rpc(name,{...args('start'),p_actor:users.pascal},users.pascal),/AH_ADMIN_REQUIRED/);
    await assert.rejects(rpc(name,{...args('start'),p_actor:users.other},users.other),/AH_ADMIN_REQUIRED/);
    await db.query('update public.profile set aktiv=null where id=$1',[admin2]);
    await assert.rejects(rpc(name,{...args('start'),p_actor:admin2},admin2),/AH_ADMIN_REQUIRED/);
    await db.query('update public.profile set aktiv=true where id=$1',[admin2]);
  });
  await t.test('Übergabe bleibt beim anfordernden Admin. Kein Überschreiben und kein zweiter Abruf nach Bestätigung',async()=>{
    const {code,expires}=await call('start');
    assert.match(code,/^\d{6}$/);
    assert.ok(Date.parse(expires)>Date.now()&&Date.parse(expires)<=Date.now()+300001);
    assert.deepEqual(await call('poll',{code}),{ready:false});
    for(const a of ['send','poll'])await assert.rejects(
      rpc(name,{...args(a,{code,...png}),p_actor:admin2},admin2),/AH_REG_PAIR_EXPIRED/);
    await rpc(name,{...args('cancel',{code}),p_actor:admin2},admin2);
    assert.deepEqual(await call('send',{code,...png}),{ok:true});
    assert.deepEqual(await call('send',{code,...png}),{ok:true});
    await assert.rejects(call('send',{code,...jpg}),/AH_REG_PAIR_USED/);
    assert.deepEqual(await call('poll',{code}),{ready:true,...png});
    assert.deepEqual(await call('poll',{code}),{ready:true,...png});
    assert.deepEqual(await call('cancel',{code}),{ok:true});
    assert.equal((await pairs()).rows.length,0);
    await assert.rejects(call('poll',{code}),/AH_REG_PAIR_EXPIRED/);
    await assert.rejects(call('send',{code,...png}),/AH_REG_PAIR_EXPIRED/);
    assert.deepEqual(await archive(),{items:[]});
  });
  await t.test('Abgelaufene Übergaben werden gesperrt und beim nächsten Start aufgeräumt',async()=>{
    const {code}=await call('start');
    await call('send',{code,...pdf});
    await db.query("update ah_documents.transfers set expires=now()-interval '1 second' where code=$1",[code]);
    await assert.rejects(call('poll',{code}),/AH_REG_PAIR_EXPIRED/);
    await assert.rejects(call('send',{code,...pdf}),/AH_REG_PAIR_EXPIRED/);
    const second=await call('start');
    assert.deepEqual((await pairs()).rows.map(t=>t.code),[second.code]);
    assert.deepEqual(await call('poll',second),{ready:false});
    await call('cancel',second);
  });
  await t.test('Nur passende Dateiköpfe bis 8 MiB, kein externer Link und keine HTML-Datei',async()=>{
    const {code}=await call('start');
    for(const bad of [{mime:'image/svg+xml',body:jpg.body},{mime:'image/jpeg',body:pdf.body},
      {...jpg,body:'https://example.invalid/doc'},{...jpg,body:'!!!'},{...jpg,body:null},{...jpg,body:''}]){
      await assert.rejects(call('send',{code,...bad}),/AH_REG_FILE/);
      await assert.rejects(save({...await payload(),...bad}),/AH_REG_FILE/);
    }
    await assert.rejects(db.query("select ah_documents.unpack('image/jpeg',repeat('A',11184813))"),/AH_REG_FILE/);
    assert.deepEqual(await call('poll',{code}),{ready:false});
    await call('cancel',{code});
    assert.deepEqual(await archive(),{items:[]});
  });
  let first;
  await t.test('Versicherung und Adresse atomar mit Original. Erneute Bestätigung dupliziert nichts',async()=>{
    const d=await payload(),key=randomUUID();
    d.operations=[change('kunden',d.beforeCustomer,{ort:'Beispielort'}),change('fahrzeuge',d.beforeVehicle,{versicherung:'Testgesellschaft'})];
    first=await save(d,key);
    assert.equal(first.snapshot.revision,old.revision+1);
    assert.equal(first.snapshot.data.kunden[0].ort,'Beispielort');
    assert.equal(first.snapshot.data.fahrzeuge[0].versicherung,'Testgesellschaft');
    assert.equal(first.snapshot.data.fahrzeuge[0].treibstoff,'bestehender Wert');
    const duplicate=await save(d,key);
    assert.equal(duplicate.id,first.id);
    assert.equal(duplicate.snapshot.revision,first.snapshot.revision);
    await assert.rejects(save({...d,...png},key),/AH_REQUEST_REUSED/);
    const {items}=await archive();
    assert.equal(items.length,1);
    assert.deepEqual(Object.keys(items[0]).sort(),['created','id','mime','size']);
    assert.equal(items[0].size,Buffer.from(jpg.body,'base64').length);
    const read={vehicle:1,id:first.id};
    assert.deepEqual(await call('read',read),jpg);
    assert.deepEqual(await rpc(name,{...args('read',read),p_actor:admin2},admin2),jpg);
    await assert.rejects(call('read',{...read,vehicle:2}),/AH_REG_MISSING/);
    await assert.rejects(rpc(name,{...args('read',read),p_actor:users.pascal},users.pascal),/AH_ADMIN_REQUIRED/);
    await assert.rejects(rpc(name,{...args('read',read),p_actor:users.other,p_garage:garages.other},users.other),/AH_REG_MISSING/);
    assert.ok(!JSON.stringify(await rpc('ah_garage_archive')).includes(jpg.body));
    assert.ok(!JSON.stringify(first.snapshot).includes(jpg.body));
    assert.ok(!JSON.stringify((await db.query('select arguments from public.ah_workshop_requests')).rows).includes(jpg.body));
  });
  await t.test('Ohne OCR-Ergebnis bleibt das Original gespeichert. Frühere Versionen behalten Inhalt und Datum',async()=>{
    const original=(await archive()).items[0];
    for(const item of [webp,pdf,png]){
      const saved=await save({...await payload(),...item});
      assert.equal(saved.snapshot.revision,first.snapshot.revision);
      assert.deepEqual(await call('read',{vehicle:1,id:saved.id}),item);
    }
    const items=(await archive()).items;
    assert.deepEqual(items.map(x=>x.mime),[png.mime,pdf.mime,webp.mime,jpg.mime]);
    assert.deepEqual(items[3],original);
    const d=await payload(),key=randomUUID();delete d.body;delete d.mime;
    d.operations=[change('fahrzeuge',d.beforeVehicle,{leistung:'95'})];
    assert.equal((await save(d,key)).id,null);
    assert.equal((await save(d,key)).snapshot.data.fahrzeuge[0].leistung,'95');
    assert.deepEqual((await archive()).items,items);
  });
  await t.test('Konflikte und verbotene Änderungen lassen Akte und Stammdaten unangetastet',async()=>{
    const d=await payload(),before=await snapshot();
    const vehicle=v=>change('fahrzeuge',d.beforeVehicle,v);
    for(const operations of [
      [vehicle({treibstoff:'anderer Wert'})],[vehicle({versicherung:{text:'falsch'}})],
      [vehicle({versicherung:'x'.repeat(121)})],[vehicle({fahrerName:'Ungeprüft'})],[vehicle({besitzHistory:[]})],[vehicle({km:7})],[change('kunden',d.beforeCustomer,{rabatt:1})],
      [vehicle({vin:'WVWZZZ1JZXW000002'})],[vehicle({stammnummer:'654.321.000'})],
      [change('auftraege',data.auftraege[0],{datum:'2026-01-01'})],
      [change('fahrzeuge',data.fahrzeuge[1],{versicherung:'Fremdes Fahrzeug'})],
      [vehicle({versicherung:'A'}),vehicle({versicherung:'B'})],
      [{...vehicle({}),after:null}], [{...vehicle({}),before:null}], [vehicle({kundeId:2})]
    ])await assert.rejects(save({...d,operations}),/AH_REG_|AH_CONFLICT_/);
    await assert.rejects(save({...d,beforeVehicle:data.fahrzeuge[0]}),/AH_CONFLICT_REGISTRATION/);
    await assert.rejects(save({...d,beforeCustomer:data.kunden[0]}),/AH_CONFLICT_REGISTRATION/);
    const second=await payload(2,1);
    for(const patch of [{vin:d.beforeVehicle.vin.toLowerCase()},{stammnummer:'654 321 012'}])
      await assert.rejects(save({...second,operations:[change('kunden',second.beforeCustomer,{ort:'Änderung'}),
        change('fahrzeuge',second.beforeVehicle,patch)]}),/AH_REG_IDENTITY/);
    assert.deepEqual((await snapshot()).data,before.data);
    assert.equal((await snapshot()).revision,before.revision);
    assert.equal((await archive()).items.length,4);
    assert.deepEqual(await archive(2),{items:[]});
  });
  await t.test('Neue Datensätze mit reservierten IDs. Halterwechsel erhält das Archiv und die Historie',async()=>{
    const res=await rpc('ah_workshop_reserve_ids',{p_size:2,p_request_id:randomUUID()});
    const customer=res.k.next,vehicle=res.f.next;
    const c={id:customer,geburtsdatum:'1990-01-02',vorname:'Eva',nachname:'Beispiel',kundenArt:'privat',telefon:'',mobile:'',email:'',createdAt:new Date().toISOString()};
    const besitzHistory=[{kundeId:customer,von:'2026-01-01',bis:null}];
    const f={id:vehicle,marke:'Test',modell:'Modell',kennzeichen:'BL101010',treibstoff:'diesel',kundeId:customer,besitzHistory,createdAt:c.createdAt};
    const d=await payload(vehicle,customer);
    d.operations=[change('kunden',null,c),change('fahrzeuge',null,f)];
    const orig=await save(d);
    assert.equal(orig.snapshot.data.fahrzeuge.at(-1).kundeId,customer);
    assert.equal(orig.snapshot.data.fahrzeuge.at(-1).treibstoff,'diesel');
    const other=await payload(vehicle+1,customer+1);
    other.operations=[change('kunden',null,{...c,id:customer+1,vorname:'EVA'}),
      change('fahrzeuge',null,{...f,id:vehicle+1,kundeId:customer+1,besitzHistory:[{...besitzHistory[0],kundeId:customer+1}]})];
    await assert.rejects(save(other),/AH_REG_IDENTITY/);
    assert.equal((await snapshot()).data.kunden.length,2);
    const next=await payload(vehicle,1);
    const reassigned=change('fahrzeuge',next.beforeVehicle,{kundeId:1,besitzHistory:[
      {...besitzHistory[0],bis:'2026-02-01'},{kundeId:1,von:'2026-02-01',bis:null}],fahrerName:'',fahrerMobile:''});
    await assert.rejects(save(next),/AH_REG_IDENTITY/);
    const after=await save({...next,operations:[reassigned],...pdf});
    assert.equal(after.snapshot.data.fahrzeuge.at(-1).kundeId,1);
    assert.deepEqual((await archive(vehicle)).items.map(x=>x.id),[after.id,orig.id]);
    await assert.rejects(save(next),/AH_CONFLICT_REGISTRATION/);
  });
  await t.test('Dispatcher begrenzt Übertragung und Ablage auf den aktiven Betriebsbereich',async()=>{
    const live=(await db.query('select ah_core.operation_provision($1,$2) as g',[garage,actor])).rows[0].g;
    const run=(p_args,p_rpc=name,user=actor)=>rpc('ah_operation_rpc',{p_garage:live,p_actor:user,p_rpc,p_args},user);
    const send=(action,data={},id=null)=>run({...args(action,data,id),p_garage:live});
    await assert.rejects(send('start'),/AH_OPERATION_SCOPE/);
    await rpc('ah_operation_start',{p_actor:actor,p_base:garage,p_live:live,p_settings:{}});
    await assert.rejects(run(args('start')),/AH_ADMIN_REQUIRED/);
    await assert.rejects(run({...args('start'),bad:1}),/AH_OPERATION_ARGUMENTS/);
    await assert.rejects(rpc(name,{...args('start'),p_garage:live}),/AH_ADMIN_REQUIRED/);
    const {code}=await send('start');
    await assert.rejects(call('poll',{code}),/AH_REG_PAIR_EXPIRED/);
    await send('send',{code,...webp});
    assert.deepEqual(await send('poll',{code}),{...webp,ready:true});
    await send('cancel',{code});
    const res=await run({p_request_id:randomUUID(),p_size:1},'ah_workshop_reserve_ids');
    const customer=res.k.next,vehicle=res.f.next;
    const d={customer,vehicle,beforeCustomer:null,beforeVehicle:null,...pdf,operations:[
      change('kunden',null,{id:customer,vorname:'Live',nachname:'Beispiel'}),
      change('fahrzeuge',null,{id:vehicle,marke:'Beispiel',kennzeichen:'BL11111',kundeId:customer})]};
    const saved=await send('save',d,randomUUID());
    assert.deepEqual((await send('list',{vehicle})).items.map(a=>a.id),[saved.id]);
    assert.deepEqual(await send('read',{vehicle,id:saved.id}),pdf);
    await assert.rejects(send('read',{vehicle,id:first.id}),/AH_REG_MISSING/);
    assert.equal((await archive()).items.length,4);
  });
});
