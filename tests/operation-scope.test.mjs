import {test} from 'node:test';
import callbackTime from '../lib/callback-time.js';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

const admin=users.admin,base=garages.own;
const stateArgs={p_actor:admin,p_base:base};
const settings={
  g:{name:'Übernommene Firma',tagline:'Die Garage',uid:'CHE-999.999.999 MWST',stundenansatz:175,
    mwstPflichtig:true,mwstSatz:8.1,zahlungsfrist:'30',zahlungsbedingungen:'30 Tage netto',
    logo:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='},
  f:{name:'Firma',email:'info@example.org',nr:'10',mahnung1_gebuehr:0,mahnung2_frist_tage:15,mwst_satz:8.1},
  hours:{tage:{1:8.5,2:8.5,3:8,4:8,5:7,6:0}},
  owner:admin,theme:'dark',layout:{order:['week','cash'],off:['cash'],sizes:{week:'full',cash:'small'}},
  materials:[{bezeichnung:'Dichtung',preis:3.50}],
  templates:[{name:'Kontrolle',beschreibung:'',punkte:[{text:'Ölstand prüfen'}]}]
};
const key='a:chief.memory';
const book=(p_request_id,total)=>({
  p_request_id,p_payload:{action:'import',rows:[{id:1,auftragId:1,kundeId:1,datum:'2026-12-20',status:'ausstehend',total}]}
});
const sales=(p_key,label)=>({p_key,p_rev:0,p_data:{label}});
const resources=(p_area,p_value)=>({p_area,p_value,p_rev:0});
const save=(kind,after,before=null)=>({kind,id:after.id,before,after});
const provision='select ah_core.operation_provision($1::text,$2::uuid)';

test('Getrennte Betriebsarten am selben Zugang',async t=>{
  const {db,rpc,authenticated,close}=await workshopDatabase();
  t.after(close);
  const testData=seedWorkshop(),ticket=randomUUID(),request=randomUUID(),callback=randomUUID();
  await rpc('ah_workshop_import',{p_request_id:randomUUID(),p_data:testData});
  await db.query('insert into ah_billing.books(garage,legacy) values($1,true)',[base]);
  await rpc('ah_sales_save',sales(key,'Testziel'));
  await rpc('ah_sales_save',sales('a:learn.history','Testprognose'));
  await rpc('ah_sales_save',sales('a:learn.feedback','Testkorrektur'));
  await rpc('ah_sales_save',sales('a:learn.quotes','Testofferte'));
  await rpc('ah_shared',resources('tires',{rows:[{id:1,einlagerungsNr:'1001',regal:'A01'}]}));
  await rpc('ah_shared',resources('vendors',[{id:1,name:'Testlieferant'}]));
  await rpc('ah_callbacks_v2',{p_action:'create',p_id:callback,p_data:{phone:'+41615550123',topic:'Termin',note:'Testnotiz'}});
  await rpc('ah_invoice_commit',book(ticket,250));
  await rpc('ah_cost_sheet',{p_job:1,p_values:{rate:70,hours:2,material:20,external:0}});
  const state=(extra={},user=admin)=>rpc('ah_operation_state',{...stateArgs,...extra},user);
  const before=await rpc('ah_workshop_snapshot');
  const beforeProfile=(await db.query('select * from public.profile order by id')).rows;
  await assert.rejects(authenticated(admin,tx=>tx.query(provision,[base,admin])),/permission denied/);
  await db.query(provision,[base,admin]);
  const original=await state(),live=original.live;
  assert.equal(original.mode,'test');
  assert.equal(original.base,base);
  assert.equal(original.configured,false);
  assert.equal(original.allowed,true);
  assert.match(live,/^live-/);
  assert.notEqual(live,base);
  assert.equal((await db.query(provision,[base,admin])).rows[0].operation_provision,live);
  const requestArgs={...stateArgs,p_live:live};
  const start=(p_settings=settings,extra={},user=admin)=>rpc('ah_operation_start',{...requestArgs,p_settings,...extra},user);
  const run=(p_rpc,p_args={},user=admin,p_actor=user,p_garage=live)=>
    rpc('ah_operation_rpc',{p_garage,p_actor,p_rpc,p_args},user);
  const snapshot='ah_workshop_snapshot';

  await t.test('Keine automatische Umstellung und keine Aktivierung durch ein anderes Konto',async()=>{
    assert.deepEqual((await rpc(snapshot)).data,before.data);
    assert.equal((await state({p_actor:users.other,p_base:garages.other},users.other)).mode,'standard');
    const mechanic=await state({p_actor:users.pascal},users.pascal);
    assert.equal(mechanic.allowed,false);
    assert.equal(mechanic.live,null);
    assert.equal(mechanic.settings,undefined);
    await assert.rejects(state({p_live:live}),/AH_/);
    await assert.rejects(run(snapshot),/AH_/);
    await assert.rejects(start(settings,{p_actor:users.pascal},users.pascal),/AH_/);
    await assert.rejects(start(settings,{},users.other),/AH_/);
    await assert.rejects(start(settings,{p_actor:users.other}),/AH_/);
    await assert.rejects(start(settings,{p_live:base}),/AH_/);
    await assert.rejects(start(settings,{p_base:garages.other}),/AH_/);
    await assert.rejects(start({...settings,kunden:testData.kunden}),/AH_/);
    await assert.rejects(start({theme:'light',owner:users.other}),/AH_/);
    assert.equal((await state()).configured,false);
    await assert.rejects(db.transaction(async tx=>{
      await tx.exec('set local role anon');
      return tx.query('select public.ah_operation_state($1::uuid,$2::text)',[admin,base]);
    }),/permission denied/);
  });

  await t.test('Die Datenbank weist fremde Schlüssel und ungültige Werte auch tief in den Einstellungen ab',async()=>{
    const {layout,hours,materials:[part],templates:[list]}=settings;
    for(const invalid of [
      {g:{}},{g:{iban:'Bank'}},{g:{name:{kundeId:3}}},{g:{email:['kontakt']}},{g:{stundenansatz:'180'}},
      {g:{mwstPflichtig:'ja'}},{g:{mwstSatz:101}},{g:{zahlungsfrist:30}},{g:{claim:'<img>'}},
      {g:{logo:'data:image/svg+xml;base64,PHN2ZyBvbmV2ZW50PSJiYWQiLz4='}},{g:{logo:settings.g.logo.replace('gif','png')}},
      {f:{wallee_space_id:'intern'}},{f:{qr_iban:'intern'}},{f:{ort:null}},{f:{mahnung1_frist_tage:3.5}},
      {f:{zahlungsfrist_tage:9999}},{f:{zahlungsbedingungen:'Text'}},{f:{mahnung3_gebuehr:-2}},
      {hours:{...hours,mechaniker:'intern'}},{hours:{tage:{1:8}}},{hours:{tage:{...hours.tage,7:6}}},
      {hours:{tage:{...hours.tage,1:'sechs'}}},{hours:{tage:{...hours.tage,2:{}}}},{hours:{tage:{...hours.tage,4:13}}},
      {theme:'dark'},{owner:admin},{layout},
      ...[{...layout,rev:1},{...layout,order:['cash','cash']},{...layout,off:['waiting']},{...layout,order:[null]},
        {...layout,sizes:{}},{...layout,sizes:{week:'full',cash:'full',calls:'medium'}},{...layout,sizes:{week:'full',cash:null}},
        {...layout,order:['kunde'],sizes:{kunde:'small'}},{order:[],off:[],sizes:{}}].map(layout=>({layout,owner:admin})),
      {materials:[{...part,id:3}]},{materials:[{...part,preis:-1}]},{materials:[{...part,preis:'5'}]},
      {materials:[part,{...part,bezeichnung:'DICHTUNG'}]},{materials:[{}]},{materials:[null]},
      {templates:[{...list,auftragId:5}]},{templates:[{...list,beschreibung:{}}]},{templates:[{...list,name:'a@b.ch'}]},
      {templates:[{...list,punkte:[{text:'Prüfen',erledigt:true}]}]},{templates:[{...list,punkte:[{text:42}]}]},
      {templates:[{...list,punkte:['Text']}]},{templates:[{...list,punkte:Array(251).fill({text:'Prüfen'})}]},
      {templates:[list,list]},{templates:[{name:'Prüfen',punkte:[]}]},{templates:[null]}
    ])await assert.rejects(start(invalid),/AH_OPERATION_SETTINGS/,JSON.stringify(invalid));
    for(const query of ["select ah_core.operation_options('{}'::jsonb)","select ah_core.operation_text('{}'::jsonb,200,false)"])
      await assert.rejects(authenticated(admin,tx=>tx.query(query)),/permission denied/);
    assert.equal((await state()).configured,false);
  });

  const started=await start();
  assert.equal(started.mode,'live');
  assert.equal(started.live,live);
  assert.deepEqual(started.settings,settings);
  await t.test('Erster Start übernimmt nur die bestätigten Einstellungen, spätere Starts überschreiben sie nicht',async()=>{
    assert.equal((await state()).configured,true);
    assert.equal((await state()).settings,undefined);
    assert.equal((await state()).mode,'test');
    await assert.rejects(start({g:{name:'Zweite Auswahl'}}),/AH_OPERATION_CONFIGURED/);
    assert.deepEqual((await state({p_live:live})).settings,settings);
    const result=await run(snapshot);
    for(const k of ['kunden','fahrzeuge','auftraege','mitarbeiter'])assert.deepEqual(result.data[k],[]);
    assert.deepEqual((await run('ah_invoice_state',{p_revision:-2})),{legacy:false});
    assert.deepEqual((await rpc('ah_invoice_state',{p_revision:-2})),{legacy:true});
    assert.deepEqual((await run('ah_invoice_state')).rows,[]);
    assert.equal((await run('ah_invoice_state')).last,0);
    assert.deepEqual(await run('ah_sales_read'),{});
    assert.deepEqual(await run('ah_callbacks_v2'),[]);
    assert.deepEqual((await run('ah_shared')).areas,{});
    const archive=await run('ah_garage_archive');
    assert.equal(archive.garage,live);
    assert.deepEqual(archive.costs,[]);
    assert.doesNotMatch(JSON.stringify(archive),/Meier|Runser|Testziel|Testnotiz|Testprognose/);
  });

  await t.test('Jeder Aufruf prüft Berechtigung, ausgewählte Garage und den angemeldeten Benutzer',async()=>{
    for(const other of [users.other,users.pascal,null]){
      await assert.rejects(run(snapshot,{},other,admin),/AH_/);
      await assert.rejects(run(snapshot,{},other),/AH_/);
      await assert.rejects(state({p_actor:other,p_live:live},other),/AH_/);
    }
    for(const wrong of [base,garages.other,null,'live-'+randomUUID()]){
      await assert.rejects(run(snapshot,{},admin,admin,wrong),/AH_/);
    }
    await assert.rejects(run(snapshot,{p_actor:admin}),/AH_/);
    await assert.rejects(run('ah_operation_start'),/AH_/);
    await assert.rejects(run('ah_approval_customer'),/AH_/);
    await assert.rejects(run('ah_sales_save',sales(key,'falscher Zugriff'),users.pascal),/AH_/);
    assert.deepEqual(await run('ah_sales_read'),{});
    assert.equal((await rpc('ah_sales_read'))[key].data.label,'Testziel');
    const id=await authenticated(admin,async tx=>{
      await tx.query("select public.ah_operation_rpc($1,$2,'ah_workshop_snapshot')",[live,admin]);
      assert.equal((await tx.query("select public._ah_garage() as active")).rows[0].active,base);
      await tx.exec('savepoint rejected_call');
      await assert.rejects(tx.query("select public.ah_operation_rpc($1,$2,'unknown')",[live,admin]),/AH_OPERATION_RPC/);
      await tx.exec('rollback to savepoint rejected_call');
      const result=await tx.query("select public._ah_garage() as active, public.ah_workshop_snapshot() as home");
      return result.rows[0];
    });
    assert.equal(id.active,base);
    assert.deepEqual(id.home.data,before.data);
  });

  await t.test('Auch bei zwei aktivierten Garagen bleiben Daten und Einstellungen getrennt',async()=>{
    const other=users.other;
    await rpc('ah_workshop_import',{p_request_id:randomUUID(),p_data:testData},other);
    const target=(await db.query(provision,[garages.other,other])).rows[0].operation_provision;
    assert.notEqual(target,live);
    const foreign=await start({},{p_actor:other,p_base:garages.other,p_live:target},other);
    assert.deepEqual(foreign.settings,{});
    await run('ah_sales_save',sales(key,'Andere Garage'),other,other,target);
    await assert.rejects(state({p_live:target}),/AH_OPERATION_SCOPE/);
    await assert.rejects(run('ah_sales_read',{},admin,admin,target),/AH_OPERATION_SCOPE/);
    await assert.rejects(run('ah_sales_save',sales(key,'Andere Garage'),other),/AH_OPERATION_SCOPE/);
    assert.deepEqual(await run('ah_sales_read'),{});
    for(const [actor,garage] of [[admin,base],[users.pascal,base],[other,garages.other]]){
      const direct=await authenticated(actor,tx=>tx.query('select garage_id from public.ah_workshops'));
      assert.deepEqual(direct.rows,[{garage_id:garage}]);
      await assert.rejects(authenticated(actor,tx=>tx.query('select * from ah_core.operation_pairs')),/permission denied/);
    }
  });

  await t.test('Gleiche Kunden-, Auftrags- und Rechnungsnummern sind in beiden Beständen unabhängig',async()=>{
    const [a,b]=await Promise.all([rpc('ah_workshop_reserve_ids',{p_request_id:request}),
      run('ah_workshop_reserve_ids',{p_request_id:request})]);
    assert.equal(a.k.next,2);
    assert.equal(b.k.next,1);
    const model=seedWorkshop(),job={...model.auftraege[0],mechanikerName:'Lara Neu',beschreibung:'Echtauftrag'};
    const data=[save('kunden',{...model.kunden[0],nachname:'Echtkunde'}),
      save('fahrzeuge',{...model.fahrzeuge[0],modell:'Echtfahrzeug'}),
      save('mitarbeiter',{id:1,vorname:'Lara',nachname:'Neu'}),save('auftraege',job)];
    const payload={p_operations:data,p_request_id:randomUUID()};
    await run('ah_workshop_patch',payload);
    assert.equal((await run('ah_workshop_command_status',{p_request_id:payload.p_request_id})).applied,true);
    assert.equal((await rpc('ah_workshop_command_status',{p_request_id:payload.p_request_id})).applied,false);
    const [baseRows,liveRows]=await Promise.all([rpc(snapshot),run(snapshot)]);
    assert.deepEqual(baseRows.data.kunden,before.data.kunden);
    assert.equal(liveRows.data.kunden[0].nachname,'Echtkunde');
    assert.equal(liveRows.data.auftraege.length,1);
    assert.equal(liveRows.data.auftraege[0].beschreibung,'Echtauftrag');
    await run('ah_invoice_commit',book(ticket,500));
    assert.equal((await run('ah_invoice_state')).rows[0].total,500);
    assert.equal((await rpc('ah_invoice_state')).rows[0].total,250);
  });

  await t.test('Aktivität, Kalender, Prognosen, Gedächtnis, Workshops und Archive bleiben isoliert',async()=>{
    await run('ah_sales_save',sales(key,'Echtziel'));
    await run('ah_sales_save',sales('a:learn.history','Echtprognose'));
    await run('ah_shared',resources('vendors',[{id:1,name:'Echtlieferant'}]));
    await run('ah_shared',resources('capacity',{'Lara Neu':{tage:{1:8}}}));
    const call={phone:'+41615550123',topic:'Termin',note:'Echtnotiz'};
    await run('ah_callbacks_v2',{p_action:'create',p_id:callback,p_data:call});
    const due='2027-02-01T10:00';
    const timed=callbackTime.encode({...call,paper:'yellow',urgent:false,due});
    await run('ah_callbacks_v2',{p_action:'update',p_id:callback,p_rev:1,p_data:timed});
    assert.equal(callbackTime.decode((await run('ah_callbacks_v2'))[0]).due,due);
    assert.equal(callbackTime.decode((await rpc('ah_callbacks_v2'))[0]).due,null);
    const order=['orders','calls','work','week','waiting','cash','bday','list','approvals'];
    const layout={order,off:['cash'],sizes:Object.fromEntries(order.map(k=>[k,'medium']))};
    const values={p_garage:live,p_actor:admin,p_rev:0,p_layout:layout};
    await assert.rejects(run('ah_dashboard_layout',{...values,p_garage:base}),/AH_LAYOUT_DENIED/);
    assert.equal((await run('ah_dashboard_layout',values)).rev,1);
    const layoutRead={p_actor:admin,p_rev:null,p_layout:null};
    assert.equal((await rpc('ah_dashboard_layout',{...layoutRead,p_garage:base})).layout,null);
    assert.deepEqual((await run('ah_dashboard_layout',{...layoutRead,p_garage:live})).layout,layout);
    const area=(await run('ah_shared')).areas;
    assert.deepEqual(Object.keys(area).sort(),['capacity','vendors']);
    assert.equal(area.vendors.value[0].name,'Echtlieferant');
    assert.equal((await rpc('ah_shared')).areas.vendors.value[0].name,'Testlieferant');
    const archive=await run('ah_garage_archive'),testArchive=await rpc('ah_garage_archive');
    assert.equal(archive.sales[key].data.label,'Echtziel');
    assert.equal(testArchive.sales[key].data.label,'Testziel');
    assert.equal(archive.sales['a:learn.history'].data.label,'Echtprognose');
    assert.equal(archive.sales['a:learn.feedback'],undefined);
    assert.equal(archive.callbacks[0].note,timed.note);
    assert.equal(testArchive.callbacks[0].note,'Testnotiz');
    assert.doesNotMatch(JSON.stringify(archive),/Meier|Runser|Testziel|Testnotiz|Testprognose/);
    assert.doesNotMatch(JSON.stringify(testArchive),/Echtkunde|Echtauftrag|Echtziel|Echtnotiz|Echtprognose/);
  });

  await t.test('Terminlink des Echtbetriebs verwendet ausschliesslich dessen Auftrag',async()=>{
    const now=new Date(),monday=new Date(now.getTime()+86400000*(15-now.getUTCDay())).toISOString().slice(0,10);
    const at=monday+' 09:00',token=randomBytes(32).toString('hex');
    const data={company:'Echtbetrieb',mechanic:'Lara Neu',hours:2,token,revision:(await run(snapshot)).revision,slots:[{at,capacity:6}]};
    assert.equal((await run('ah_book_manage',{p_job:1,p_action:'create',p_data:data})).valid,true);
    const result=await db.transaction(async tx=>{
      await tx.exec('set local role anon');
      return (await tx.query('select public.ah_book_customer($1,$2) as result',[token,at])).rows[0].result;
    });
    assert.equal(result?.chosen,at);
    assert.equal((await run(snapshot)).data.auftraege[0].datum,monday);
    assert.equal((await rpc(snapshot)).data.auftraege[0].datum,before.data.auftraege[0].datum);
  });

  await t.test('Alle übrigen freigegebenen Fachfunktionen verwenden den gewählten Bestand',async()=>{
    const current=await run(snapshot);
    const imported=await run('ah_workshop_import',{p_data:testData,p_request_id:randomUUID()});
    assert.deepEqual(imported.data,current.data);
    assert.equal((await run('ah_callbacks'))[0].note,'Rückruf am 01.02.2027 um 10:00 Uhr (Schweiz)\nEchtnotiz');
    assert.deepEqual(await run('ah_cost_sheet'),[]);
    assert.deepEqual(await run('ah_approval_manage',{p_action:'read',p_job:1}),[]);
    assert.equal((await run('ah_vehicle_intake',{p_job:1})).protocol,null);
    await assert.rejects(run('ah_fleet_import',{p_rows:[{kid:'110',id:'11',firma:'Muster AG',marke:'VW'}],p_request:randomUUID()}),/AH_FLEET_NOT_EMPTY/);
    await assert.rejects(run('ah_camt_reconcile',{p_entries:[]}),/AH_BANK_INVALID/);
    await assert.rejects(run('ah_workshop_reassign',{p_order_id:1,p_from:'Lara Neu',p_to:'Andere Person',
      p_day:current.data.auftraege[0].datum,p_revision:current.revision-1,p_request_id:randomUUID()}),/AH_CONFLICT/);
    await assert.rejects(run('ah_workshop_tire_change',{p_order_id:1}),/AH_TIRE_CHECK/);
    const started=await run('ah_workshop_time',{p_action:'start',p_order_id:1,p_request_id:randomUUID()});
    assert.equal(started.data.auftraege[0].status,'in_arbeit');
    assert.deepEqual((await rpc(snapshot)).data.auftraege,before.data.auftraege);
  });

  await t.test('Kein Zugang bei Entzug der Rolle oder bei einem Wechsel der Stammgarage',async()=>{
    assert.deepEqual((await db.query('select * from public.profile order by id')).rows,beforeProfile);
    await db.query('update public.profile set garage_id=$1 where id=$2',[base,users.other]);
    const second=await state({p_actor:users.other},users.other);
    assert.equal(second.allowed,false);
    assert.equal(second.live,null);
    await assert.rejects(run(snapshot,{},users.other),/AH_OPERATION_SCOPE/);
    for(const [role,garage,active] of [['mechaniker',base,true],['admin',base,false],['admin',garages.other,true]]){
      await db.query('update public.profile set rolle=$1,garage_id=$2,aktiv=$3 where id=$4',[role,garage,active,admin]);
      await assert.rejects(run(snapshot),/AH_/);
      await assert.rejects(state({p_live:live}),/AH_/);
    }
  });
});
