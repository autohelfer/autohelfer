import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

const rpcName='ah_workshop_tire_change';
const brand='Testmarke';
const front={brand,model:'Tour 5',size:'225/45 R18',index:'95Y XL'};
const rear={brand,model:'Tour 5',size:'255/40 R18',index:'99Y XL'};
const scan={front,rear,dots:['1824','1724','','2024']};
const newWheel={season:'sommer',front:{brand,size:front.size},rear:{brand,size:rear.size}};
const ids=({revision,stockRev})=>({revision,stockRev});
const inspect=(view,extra={})=>({...ids(view),action:'inspect_save',km:'87050',profiles:['5.5','4.2','2','2.3'],
  grade:'recommend',axle:'rear',setId:view.wheel?.id??null,...(view.createWheel?{newWheel}:{}),scan,...extra});
const change=(view,extra={})=>({...ids(view),setId:view.prepared?.id??null,mounted:'winter',store:'sommer',umfang:'komplett',
  profiles:['2.2','2.3','5','5'],replace:true,axle:'front',slot:'B-03',scan,...extra});
const storage={id:12,kundeId:1,fahrzeugId:2,einlagerungsNr:'0012',status:'eingelagert',regal:'E-03',umfang:'komplett',saison:'winter'};
const reading=({hersteller,herstellerH,modell,modellH,breite,breiteH,quer,querH,rad,radH,
  lastindex,lastindexH,speedindex,speedindexH,xl,xlH,dotVL,dotVR,dotHL,dotHR})=>
  [hersteller,herstellerH,modell,modellH,breite,breiteH,quer,querH,rad,radH,
    lastindex,lastindexH,speedindex,speedindexH,xl,xlH,dotVL,dotVR,dotHL,dotHR];
const expected=[brand,brand,'Tour 5','Tour 5','225','255','45','40','R18','R18','95','99','Y','Y',true,true,...scan.dots];

test('Reifenscan bei der Kontrolle am Fahrzeug und bei der Einlagerung',async t=>{
  const dir=new URL('../supabase/migrations/',import.meta.url);
  const files=(await readdir(dir)).filter(f=>/^\d{14}_tire_scan\.sql$/.test(f));
  assert.equal(files.length,1);
  const {rpc,db,close}=await workshopDatabase({stopBefore:files[0]});t.after(close);
  const seed=seedWorkshop();
  const [service,swap,collect]=seed.auftraege;
  const dates=['2026-07-01','2026-10-01','2026-10-02'];
  for(const [i,a] of [service,swap,collect].entries())Object.assign(a,{mechanikerName:'Pascal Runser',
    datum:dates[i],fahrzeugId:1,beschreibung:i?'Winterräder montieren':'Service',eingetroffenAm:dates[i]+'T08:00:00Z'});
  const stock=async(user=users.admin)=>(await rpc('ah_shared',{},user)).areas.tires;
  const put=async(rows)=>rpc('ah_shared',{p_area:'tires',p_rev:(await stock())?.rev||0,p_value:{rows,max:70,next:3001}});
  const snap=()=>rpc('ah_workshop_snapshot');
  const start=p_order_id=>rpc('ah_workshop_time',{p_order_id,p_action:'start',p_request_id:randomUUID()},users.pascal);
  const tire=(p_order_id,p_data,user=users.pascal,p_request_id=randomUUID())=>rpc(rpcName,{p_order_id,p_data,p_request_id},user);
  const view=()=>tire(1,{action:'inspect_view'});
  const list=(id=2)=>tire(id,{action:'scan_view'});
  for(const u of [users.admin,users.other])await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()},u);
  await put([storage]);
  const previous=await stock(),before=await snap(),other=await stock(users.other);

  await t.test('Aktualisierung erhält vorhandene Bestände und beschränkt die privaten Helfer',async()=>{
    await db.exec(await readFile(new URL(files[0],dir),'utf8'));
    assert.deepEqual(await stock(),previous);
    const now=await snap();
    assert.deepEqual(now.data,before.data);assert.equal(now.revision,before.revision);
    const q=await db.query("select proname,prosecdef,has_function_privilege('anon',oid,'execute') as anon,has_function_privilege('authenticated',oid,'execute') as auth from pg_proc where pronamespace='ah_core'::regnamespace and proname like 'tire_scan_%'");
    assert.equal(q.rows.length,2);
    for(const fn of q.rows)assert.equal(fn.prosecdef||fn.anon||fn.auth,false);
    await assert.rejects(view(),/AH_OWN_ORDER_REQUIRED/);
    await start(1);
    await assert.rejects(tire(1,{action:'inspect_view'},users.ruben),/AH_OWN_ORDER_REQUIRED/);
    await assert.rejects(tire(1,{action:'inspect_view',scan}),/AH_TIRE_SCAN_INVALID/);
  });
  await t.test('Altbestände mit gemeinsam gespeicherter Marke und Grösse gelten für beide Achsen',async()=>{
    const old={hersteller:brand,breite:225,quer:'45',rad:'18',herstellerSyncHinten:true,groesseSyncHinten:true};
    const apply=other=>db.query('select ah_core.tire_scan_apply($1::jsonb,$2::jsonb,current_date) as item',
      [JSON.stringify(old),JSON.stringify({...scan,rear:other})]);
    await assert.rejects(apply(rear),/AH_TIRE_SCAN_MISMATCH/);
    await assert.rejects(apply({...front,brand:'Anders'}),/AH_TIRE_SCAN_MISMATCH/);
    const {item}=(await apply(front)).rows[0];
    assert.equal(item.groesseSyncHinten,true);assert.equal(item.herstellerH,brand);assert.equal(item.radH,'R18');
  });
  await t.test('Nur bestätigte, eindeutig zugehörige Achsdaten und vier getrennte DOT-Felder',async()=>{
    const v=await view();assert.equal(v.createWheel,true);
    const malformed=[null,{},17,'text',[],{...scan,front:null},{...scan,rear:5}, {...scan,photo:'kein Foto'}, {...scan,dots:['1824']},
      {...scan,dots:['1824',1724,'','']},...['0024','5424','252','0199','test',' 1424'].map(dot=>({...scan,dots:[dot,'','','']})),
      ...[{brand:' '},{model:'<script>'},{model:7},{model:'X'.repeat(65)},{size:'225/45'},{index:'95Y  XL'},{index:'95X'},{index:'XL'},{extra:true}]
        .map(changed=>({...scan,front:{...front,...changed}}))];
    for(const value of malformed)await assert.rejects(tire(1,inspect(v,{scan:value})),/AH_TIRE_SCAN_INVALID/);
    await assert.rejects(tire(1,inspect(v,{scan:{...scan,rear:front}})),/AH_TIRE_SCAN_MISMATCH/);
    await assert.rejects(tire(1,inspect(v,{scan:{...scan,front:{...front,brand:'andere Marke'}}})),/AH_TIRE_SCAN_MISMATCH/);
    await assert.rejects(tire(1,inspect(v,{profiles:['5','','5','5']})),/AH_TIRE_INVALID/);
    await assert.rejects(tire(1,inspect(v,{grade:'ok'})),/AH_TIRE_PROFILE/);
    await assert.rejects(tire(1,inspect(v),users.ruben),/AH_OWN_ORDER_REQUIRED/);
    assert.deepEqual(await view(),v);assert.deepEqual(await stock(),previous);
  });
  await t.test('Mischbereifung bleibt am Fahrzeug ohne Lagerbewegung, Wiederholung schreibt nur einmal',async()=>{
    const v=await view(),data=inspect(v),key=randomUUID();
    const saved=await tire(1,data,users.pascal,key);
    const retry=await tire(1,data,users.pascal,key);
    assert.equal(saved.revision,v.revision+1);
    assert.equal(retry.revision,saved.revision);assert.deepEqual(retry.data,saved.data);
    await assert.rejects(tire(1,{...data,km:'89000'},users.pascal,key),/AH_/);
    const now=await stock(),r=now.value.rows[1];
    assert.equal(now.rev,v.stockRev+1);assert.equal(now.value.next,3001);
    assert.deepEqual(now.value.rows[0],storage);
    assert.equal(r.amFahrzeug,true);assert.equal(r.einlagerungsNr,undefined);
    assert.equal(r.ersatzbedarf,true);assert.equal(r.ersatzAchse,'rear');
    assert.equal(r.groesseSyncHinten,false);assert.equal(r.herstellerSyncHinten,false);
    assert.deepEqual(reading(r),expected);
    assert.deepEqual(reading((await view()).wheel),expected);
    assert.equal(r.montagePruefung.orderId,1);assert.equal(r.scan,undefined);
    assert.equal(saved.data.auftraege[0].status,'in_arbeit');
  });
  await t.test('Bekannter Satz darf nicht durch einen fremden Scan oder veralteten Entwurf ersetzt werden',async()=>{
    const v=await view(),original=await stock();
    for(const bad of [{brand:'Widerspruch'},{size:rear.size},{model:'Anderes Modell'},{index:'91H'},{index:'95Y'}]){
      await assert.rejects(tire(1,inspect(v,{scan:{...scan,front:{...front,...bad}}})),/AH_TIRE_SCAN_MISMATCH/);
    }
    await assert.rejects(tire(1,inspect(v,{setId:storage.id})),/AH_CONFLICT/);
    await put(original.value.rows);
    await assert.rejects(tire(1,inspect(v)),/AH_CONFLICT/);
    assert.deepEqual((await stock()).value,original.value);
    await tire(1,inspect(await view(),{scan:{front:{...front,index:'',model:''},rear,dots:['','','0224','']}}));
    assert.deepEqual(reading((await view()).wheel),[...expected.slice(0,-4),'1824','1724','0224','2024']);
  });
  await t.test('Rücklaufvorschau schützt Fotos und Notizen, die bisherige Vorschau bleibt unverändert',async()=>{
    await start(2);
    const rows=(await stock()).value.rows,back=rows[1];
    Object.assign(back,{bemerkung:'Vertraulich',foto:'Bild',regalManuell:'Feld'});
    await put(rows);
    const old=await rpc(rpcName,{p_order_id:2},users.pascal),fresh=await list();
    assert.equal(old.returns[0].modell,undefined);
    assert.equal(fresh.returns[0].modell,front.model);assert.equal(fresh.returns[0].dotHL,'0224');
    assert.equal(fresh.returns[0].lastindexH,'99');
    assert.ok(!/Vertraulich|Bild|Feld/.test(JSON.stringify(fresh)));
    assert.deepEqual(ids(fresh),ids(old));
    await assert.rejects(tire(2,{action:'scan_view',scan}),/AH_TIRE_SCAN_INVALID/);
    await assert.rejects(tire(2,{action:'scan_view'},users.ruben),/AH_OWN_ORDER_REQUIRED/);
  });
  await t.test('Nur der gewählte Rücklaufsatz erhält die bestätigten Daten und eine neue Nummer',async()=>{
    const v=await list(),id=v.returns[0].id,before=await stock();
    const data=change(v,{returnId:id,scan:{...scan,dots:['','2524','','']}});
    for(const [bad,error] of [[{store:'none'},/AH_TIRE_SCAN_INVALID/],[{returnId:'fremd'},/AH_TIRE_REVIEW/],
      [{setId:storage.id},/AH_TIRE_REVIEW/],[{axle:undefined},/AH_TIRE_SCAN_INVALID/],[{axle:'typo'},/AH_TIRE_SCAN_INVALID/],[{replace:false},/AH_TIRE_SCAN_INVALID/],
      [{scan:{...scan,front:rear}},/AH_TIRE_SCAN_MISMATCH/],[{stockRev:v.stockRev+1},/AH_CONFLICT/]])
      await assert.rejects(tire(2,{...data,...bad}),error);
    assert.deepEqual(await stock(),before);
    const key=randomUUID(),saved=await tire(2,data,users.pascal,key);
    assert.deepEqual((await tire(2,data,users.pascal,key)).data,saved.data);
    const state=await stock(),r=state.value.rows.find(x=>x.id===id);
    assert.equal(state.rev,v.stockRev+1);assert.equal(state.value.next,3002);
    assert.equal(r.einlagerungsNr,'3001');assert.equal(r.status,'eingelagert');
    assert.equal(r.ersatzbedarf,true);assert.equal(r.ersatzAchse,'front');
    assert.deepEqual(reading(r),[...expected.slice(0,-4),'1824','2524','0224','2024']);
    assert.deepEqual(state.value.rows.find(x=>x.id===storage.id),storage);
    assert.equal(saved.data.auftraege[1].status,'fertig');
    assert.equal((await db.query('select ah_core.tire_damage_proof($1::jsonb) as proof',[JSON.stringify(r)])).rows[0].proof.eligible,true);
    assert.deepEqual(await stock(users.other),other);
  });
  await t.test('Neu erfasster C-Reifen beim Saisonwechsel bleibt vom montierten Lagersatz getrennt',async()=>{
    const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
    const prepKey=runInNewContext(html.slice(html.indexOf('function rlSetIdentity('),html.indexOf('function rlArrival('))+'\nrlPrepKey');
    const winter={id:4,kundeId:1,fahrzeugId:1,einlagerungsNr:'0014',status:'eingelagert',saison:'winter',
      umfang:'komplett',datumEin:collect.datum,regal:'W-05',zustand:'ok',hersteller:'Montiert',dotVL:'0120'};
    winter.bereitstellung=prepKey(collect,winter);
    const previous=(await stock()).value.rows;
    await rpc('ah_shared',{p_area:'tires',p_rev:(await stock()).rev,p_value:{rows:[...previous,winter],max:70,next:3002}});
    await start(3);
    const v=await list(3);assert.equal(v.prepared.id,winter.id);
    const axle={brand,model:'Cargo 1',size:'225/75 R16C',index:'109/107T'};
    const data=change(v,{replace:false,scan:{front:axle,rear:axle,dots:['','','','']}});delete data.axle;
    await assert.rejects(tire(3,data),/AH_SHARED_SLOT/);
    await tire(3,{...data,slot:'B-04'});
    const now=await stock(),mounted=now.value.rows.find(x=>x.id===winter.id),r=now.value.rows[0];
    assert.equal(mounted.amFahrzeug,true);assert.equal(mounted.hersteller,'Montiert');assert.equal(mounted.dotVL,'0120');
    assert.equal(r.radH,'R16C');assert.equal(r.lastindex,'109/107');assert.equal(r.speedindexH,'T');
    assert.equal(r.groesseSyncHinten,true);assert.equal(r.ersatzbedarf,false);assert.equal(r.ersatzAchse,null);
    assert.equal(r.dotVL,'');assert.equal(r.dotVR,'');assert.equal(r.dotHL,'');assert.equal(r.dotHR,'');
    assert.equal(r.einlagerungsNr,'3002');assert.notEqual(r.id,winter.id);
  });
  await t.test('Vorschau und Speicherung bleiben bei gleicher Auftragsnummer im gewählten Betrieb',async()=>{
    const before=await stock(),actor=users.admin;
    const live=(await db.query('select ah_core.operation_provision($1,$2) as g',[garages.own,actor])).rows[0].g;
    const run=(p_rpc,p_args,user=actor)=>rpc('ah_operation_rpc',{p_garage:live,p_actor:user,p_rpc,p_args},user);
    const args={p_order_id:1,p_data:{action:'scan_view'}};
    await assert.rejects(run(rpcName,args),/AH_OPERATION_SCOPE/);
    await rpc('ah_operation_start',{p_actor:actor,p_base:garages.own,p_live:live,p_settings:{}});
    await assert.rejects(run(rpcName,args,users.other),/AH_OPERATION_SCOPE/);
    await assert.rejects(run(rpcName,args),/AH_OWN_ORDER_REQUIRED|AH_IMPORT_REQUIRED/);
    const clean=await run('ah_shared',{});
    assert.ok(!clean.areas.tires?.value.rows?.length);
    await run('ah_workshop_reserve_ids',{p_request_id:randomUUID()});
    await run('ah_workshop_patch',{p_request_id:randomUUID(),p_operations:['kunden','fahrzeuge','mitarbeiter','auftraege']
      .map(kind=>({kind,id:1,before:null,after:seed[kind][0]}))});
    const preview=await run(rpcName,{p_order_id:1,p_data:{action:'inspect_view'}});
    assert.equal(preview.stockRev,0);assert.equal(preview.createWheel,true);
    const save={p_order_id:1,p_data:inspect(preview),p_request_id:randomUUID()};
    await assert.rejects(run(rpcName,save,users.other),/AH_OPERATION_SCOPE/);
    await assert.rejects(run(rpcName,save,users.pascal),/AH_OPERATION_SCOPE/);
    await run(rpcName,save);
    assert.deepEqual(reading((await run('ah_shared',{})).areas.tires.value.rows[0]),expected);
    assert.deepEqual(await stock(users.other),other);
    assert.deepEqual(await stock(),before);
  });
});
