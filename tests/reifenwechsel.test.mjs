import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {workshopDatabase,seedWorkshop,users} from './support/workshop-db.mjs';

// Der Schlüssel muss mit einer echten Bereitstellung aus der Arbeitsliste übereinstimmen.
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const key=runInNewContext(html.slice(html.indexOf('function rlSetIdentity('),html.indexOf('function rlArrival('))+'\nrlPrepKey');

test('Digitaler Reifenwechsel in der Werkstatt',async t=>{
  const {db,rpc,close}=await workshopDatabase();
  t.after(close);
  const seed=seedWorkshop(),day=seed.auftraege[0].datum,arrival=day+'T07:45:00Z';
  for(const job of seed.auftraege)Object.assign(job,{beschreibung:'Winterräder montieren',eingetroffenAm:arrival});
  seed.auftraege[0].mechNotizen='Reifendruck kontrolliert';
  const snapshot=(user=users.admin)=>rpc('ah_workshop_snapshot',{},user);
  const stock=async(user=users.admin)=>(await rpc('ah_shared',{},user)).areas.tires;
  const state=async(user=users.admin)=>{
    const {revision,data}=await snapshot(user);
    return {revision,data,tires:await stock(user)};
  };
  const put=async rows=>rpc('ah_shared',{p_area:'tires',p_rev:(await stock())?.rev||0,p_value:{rows,next:2001,max:70}});
  const preview=(id=1,user=users.pascal)=>rpc('ah_workshop_tire_change',{p_order_id:id},user);
  const confirm=(data,id=1,user=users.pascal,request=randomUUID())=>rpc('ah_workshop_tire_change',
    {p_order_id:id,p_data:data,p_request_id:request},user);
  const change=({revision,stockRev},extra={})=>({revision,stockRev,setId:1,mounted:'winter',store:'sommer',
    umfang:'komplett',profiles:['5','4.5','6','5.5'],replace:false,slot:'A-01',...extra});
  const patch=async(id,fields)=>{
    const before=(await snapshot()).data.auftraege.find(a=>a.id===id);
    return rpc('ah_workshop_patch',{p_request_id:randomUUID(),p_operations:[{kind:'auftraege',id,before,after:{...before,...fields}}]});
  };
  const prepared={id:1,kundeId:1,fahrzeugId:1,saison:'winter',umfang:'komplett',einlagerungsNr:'1001',
    regal:'A-01',status:'eingelagert',datumEin:day,pruefDatum:day,zustand:'ok',ptVL:'7',ptVR:'7',ptHL:'7',ptHR:'7',
    bemerkung:'Interner Lagerhinweis',foto:'Privates Foto',dotVL:'1325'};
  prepared.bereitstellung=key(seed.auftraege[0],prepared);
  const second={...prepared,id:4,fahrzeugId:4,regal:'B-04',einlagerungsNr:'1004'};
  second.bereitstellung=key(seed.auftraege[3],second);
  const rows=[prepared,second];
  for(const user of [users.admin,users.other])await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()},user);
  await put(rows);
  for(const [id,user] of [[1,users.pascal],[3,users.ruben]])
    await rpc('ah_workshop_time',{p_action:'start',p_order_id:id,p_request_id:randomUUID()},user);

  await t.test('Vorschau zeigt nur den eigenen bereitgestellten Satz ohne interne Notizen oder Fotos',async()=>{
    const before=await state(),other=await state(users.other);
    const view=await preview();
    assert.deepEqual(view,{revision:before.revision,stockRev:before.tires.rev,canStore:true,review:false,
      prepared:{id:1,saison:'winter',umfang:'komplett',einlagerungsNr:'1001',regal:'A-01'}});
    assert.equal(await stock(users.pascal),undefined);
    assert.equal((await preview(1,users.other)).prepared,null);
    await assert.rejects(confirm(change(view),1,users.other),/AH_/);
    await assert.rejects(preview(1,users.ruben),e=>e.code==='42501');
    await assert.rejects(confirm(change(view),1,users.ruben),e=>e.code==='42501');
    await assert.rejects(db.transaction(async tx=>{
      await tx.exec('set local role anon');
      await tx.query('select public.ah_workshop_tire_change(1)');
    }),/permission denied/);
    assert.deepEqual(await state(),before);
    assert.deepEqual(await state(users.other),other);
  });

  await t.test('Fehlende, fremde und mehrdeutige Bereitstellungen lassen keine Lagerbuchung zu',async()=>{
    for(const variant of [
      [{...prepared,bereitstellung:undefined}],
      [{...prepared,bereitstellung:key(seed.auftraege[1],prepared)}],
      [{...prepared,regal:'F-10'}],
      [{...prepared,kundeId:99}],
      [prepared,{...second,fahrzeugId:1}],
      [prepared,{...second,fahrzeugId:null}],
      [{...prepared,zustand:'nok',handlungsbedarf:'Ersetzen'}]
    ]){
      await put(variant);
      const before=await state(),view=await preview();
      assert.equal(view.review,true);
      assert.equal(view.prepared,null);
      assert.equal(view.canStore,false);
      for(const setId of [1,null])await assert.rejects(confirm(change(view,{setId})),/AH_/);
      assert.deepEqual(await state(),before);
    }
    await put(rows);
    await patch(2,{fahrzeugId:1});
    assert.equal((await preview()).review,true);
    await patch(2,{fahrzeugId:2});
  });

  await t.test('Abschlusskontrollen gelten auch beim Reifenwechsel',async()=>{
    for(const [fields,error] of [
      [{eingetroffenAm:undefined},/AH_TIRE_CHECK/],
      [{checkliste:[{erledigt:false}]},/AH_TIRE_CHECK/],
      [{geloescht:true},/AH_ORDER_CLOSED/],
      [{auftragstyp:'intern'},/AH_ORDER_CLOSED/],
      [{beschreibung:'Reifen demontieren'},/AH_TIRE_INVALID/]
    ]){
      const view=await preview(2);
      const current=await patch(2,fields);
      await assert.rejects(preview(2),error);
      await assert.rejects(confirm(change(view,{revision:current.revision,setId:null,slot:'C-02'}),2),error);
      await patch(2,{eingetroffenAm:arrival,checkliste:[],geloescht:false,auftragstyp:undefined,beschreibung:'Winterräder montieren'});
    }
  });

  await t.test('Leistungskatalog und Saison beziehen sich nur auf Montagearbeiten',async()=>{
    for(const beschreibung of ['Ölwechsel und Reifen prüfen','Aufschlag Montage Runflat-Reifen (pro Reifen)','Kein Radwechsel']){
      await patch(1,{beschreibung});
      await assert.rejects(preview(),/AH_TIRE_INVALID/);
    }
    await patch(1,{beschreibung:'Winterräder montieren + Sommerräder einlagern'});
    assert.equal((await preview()).prepared.id,1);
    await patch(1,{beschreibung:'Sommerräder montieren'});
    assert.equal((await preview()).review,true);
    await patch(1,{beschreibung:'Service',positionen:[{typ:'arbeit',beschreibung:'Kompletträder montieren bis 18" (inkl. Auswuchtung + Material)'}]});
    assert.equal((await preview()).review,!['10','11','12','01','02','03'].includes(day.slice(5,7)));
    await patch(1,{beschreibung:'Winterräder montieren',positionen:[]});
  });

  await t.test('Veralteter Auftrag oder Lagerstand verlangt eine neue Prüfung',async()=>{
    const first=await preview();
    await patch(1,{mechNotizen:'Druck und Ventile kontrolliert'});
    const afterNote=await state();
    await assert.rejects(confirm(change(first)),/AH_/);
    assert.deepEqual(await state(),afterNote);
    const next=await preview();
    await put(rows);
    const afterStock=await state();
    await assert.rejects(confirm(change(next)),/AH_/);
    assert.deepEqual(await state(),afterStock);
  });

  await t.test('Falsche Eingaben oder belegtes Regal ändern weder Lager noch Uhr oder Auftrag',async()=>{
    const before=await state(),view=await preview();
    for(const invalid of [{mounted:'none',setId:null},{mounted:'none',store:'none'},{setId:4},{setId:null},{mounted:'sommer'},{store:'unbekannt'},
      {profiles:['4','4','5']},{profiles:['5','4','-1','6']},{profiles:['4','4mm','5','6']},{replace:undefined}]){
      await assert.rejects(confirm(change(view,invalid)),/AH_/);
    }
    const request=randomUUID();
    await assert.rejects(confirm(change(view,{slot:'b-04'}),1,users.pascal,request),/AH_.*SLOT/);
    const status=await rpc('ah_workshop_command_status',{p_request_id:request},users.pascal);
    assert.equal(status.applied,false);
    assert.deepEqual(await state(),before);
  });

  await t.test('Abschluss tauscht genau einen Satz, erhält Notizen und stoppt nur die eigene Uhr',async()=>{
    const before=await state(),own=await snapshot(users.pascal),request=randomUUID(),data=change(await preview());
    const run=()=>confirm(data,1,users.pascal,request);
    const [first,retry]=await Promise.all([run(),run()]);
    assert.equal(first.revision,before.revision+1);
    assert.equal(retry.revision,first.revision);
    assert.deepEqual(retry.data,first.data);
    assert.equal((await rpc('ah_workshop_command_status',{p_request_id:request},users.pascal)).applied,true);
    assert.equal((await rpc('ah_workshop_command_status',{p_request_id:request},users.ruben)).applied,false);
    const [job,...others]=first.data.auftraege;
    assert.equal(job.status,'fertig');
    assert.ok(job.reifenwechsel);
    assert.equal(job.mechNotizen,'Druck und Ventile kontrolliert');
    assert.equal(job.zeiterfassung.length,1);
    assert.ok(job.zeiterfassung[0].stop);
    assert.ok(!job.zeitPause);
    assert.deepEqual(others,own.data.auftraege.slice(1));
    assert.deepEqual((await snapshot()).data.auftraege.slice(1),before.data.auftraege.slice(1));
    const after=await state(),{rows:stored,max}=after.tires.value;
    assert.equal(after.tires.rev,before.tires.rev+1);
    assert.equal(max,70);
    assert.equal(stored.length,3);
    assert.deepEqual(stored.find(r=>r.id===4),second);
    const old=stored.find(r=>r.id===1),entry=stored.find(r=>r.id!==1&&r.id!==4);
    assert.equal(old.status,'ausgegeben');
    assert.equal(old.datumAus,day);
    assert.equal(old.foto,prepared.foto);
    assert.ok(!old.bereitstellung);
    assert.equal(entry.status,'eingelagert');
    assert.equal(entry.einlagerungsNr,'2001');
    assert.equal(after.tires.value.next,2002);
    assert.equal(entry.saison,'sommer');
    assert.equal(entry.regal,'A-01');
    assert.equal(entry.kundeId,1);
    assert.equal(entry.fahrzeugId,1);
    assert.deepEqual([entry.ptVL,entry.ptVR,entry.ptHL,entry.ptHR].map(Number),[5,4.5,6,5.5]);
    assert.ok(!entry.foto&&!entry.dotVL&&!entry.bereitstellung);
    await assert.rejects(confirm({...data,replace:true},1,users.pascal,request),/AH_REQUEST_REUSED/);
    await assert.rejects(confirm(data,1,users.admin,request),/AH_REQUEST_REUSED/);
    await assert.rejects(confirm(data),/AH_/);
    assert.deepEqual(await state(),after);
  });

  await t.test('Ersteinlagerung ohne Lagerausgabe erfasst Ersatzbedarf',async()=>{
    const paused=await preview(2);
    assert.equal(paused.canStore,false);
    await assert.rejects(confirm(change(paused,{setId:null,slot:'C-02'}),2),/AH_TIRE_REVIEW/);
    await rpc('ah_workshop_time',{p_action:'start',p_order_id:2,p_request_id:randomUUID()},users.pascal);
    const view=await preview(2);
    assert.equal(view.prepared,null);
    assert.equal(view.canStore,true);
    const data=change(view,{setId:null,slot:'C-02',umfang:'reifen',profiles:['1.5','4','4','5'],replace:true});
    await confirm(data,2);
    const entry=(await stock()).value.rows.find(r=>r.fahrzeugId===2);
    assert.equal(entry.regal,'C-02');
    assert.equal(entry.umfang,'reifen');
    assert.equal(entry.zustand,'nok');
    assert.ok(entry.handlungsbedarf);
  });

  await t.test('Mitgebrachte Räder ohne Einlagerung ändern den Bestand nicht',async()=>{
    const before=await stock(),{revision,stockRev}=await preview(3,users.ruben);
    const data={revision,stockRev,setId:null,mounted:'winter',store:'none',umfang:'komplett',slot:''};
    const result=await confirm(data,3,users.ruben);
    assert.equal(result.data.auftraege[2].status,'fertig');
    assert.ok(result.data.auftraege[2].reifenwechsel);
    assert.deepEqual(await stock(),before);
  });

  await t.test('Admin kann einen bereitgestellten Satz ohne Rücklagerung ausgeben',async()=>{
    const {revision,stockRev}=await preview(4,users.admin);
    const data={revision,stockRev,setId:4,mounted:'winter',store:'none',umfang:'komplett',slot:''};
    const before=await stock();
    await confirm(data,4,users.admin);
    const after=await stock();
    assert.equal(after.value.rows.length,before.value.rows.length);
    assert.equal(after.value.rows.find(r=>r.id===4).status,'ausgegeben');
    assert.equal(await stock(users.other),undefined);
  });

  await t.test('Nicht durchgeführter Wechsel ohne fiktive Montage oder Lagerbuchung',async()=>{
    const view=await preview(2,users.other);
    await confirm(change(view,{setId:null,mounted:'none',store:'none'}),2,users.other);
    const job=(await snapshot(users.other)).data.auftraege.find(a=>a.id===2);
    assert.equal(job.reifenwechsel.mounted,'none');
    assert.equal(await stock(users.other),undefined);
  });

  await t.test('Dieselbe Auftragsnummer einer anderen Garage startet mit einem eigenen leeren Lager',async()=>{
    const before=await state(),view=await preview(1,users.other);
    assert.equal(view.stockRev,0);
    assert.equal(view.canStore,true);
    await confirm(change(view,{setId:null}),1,users.other);
    const first=await stock(users.other);
    assert.equal(first.rev,1);
    assert.equal(first.value.rows.length,1);
    assert.equal(first.value.rows[0].einlagerungsNr,'1001');
    assert.equal(first.value.next,1002);
    assert.equal(first.value.rows[0].regal,'A-01');
    assert.deepEqual(await state(),before);
  });
});
test('Bekannter Sommersatz behält seine Nummer ohne sofortige Platzangabe',async t=>{
  const {rpc,close}=await workshopDatabase();
  t.after(close);
  const seed=seedWorkshop(),job=seed.auftraege[0];
  Object.assign(job,{beschreibung:'Winterräder montieren',eingetroffenAm:job.datum+'T07:45:00Z'});
  await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()},users.admin);
  const winter={id:1,einlagerungsNr:'1001',kundeId:1,fahrzeugId:1,umfang:'komplett',saison:'winter',
    regal:'A-01',datumEin:job.datum,status:'eingelagert',zustand:'ok'};
  winter.bereitstellung=key(job,winter);
  const summer={id:2,einlagerungsNr:'0027',kundeId:1,fahrzeugId:1,umfang:'komplett',saison:'sommer',
    status:'ausgegeben',amFahrzeug:true,regal:'E-05',hersteller:'Goodyear',breite:'225',quer:'75',rad:'16'};
  const rows=[winter,summer,{...summer,id:3,fahrzeugId:2,einlagerungsNr:'1003',regal:'',status:'eingelagert',amFahrzeug:false}];
  await rpc('ah_shared',{p_area:'tires',p_rev:0,p_value:{rows,next:2001,max:70}},users.admin);
  await rpc('ah_workshop_time',{p_action:'start',p_order_id:1,p_request_id:randomUUID()},users.pascal);
  const run=data=>rpc('ah_workshop_tire_change',{p_order_id:1,p_data:data,p_request_id:data?randomUUID():null},users.pascal);
  const view=await rpc('ah_workshop_tire_change',{p_order_id:1},users.pascal);
  assert.deepEqual(view.returns,[{id:2,nr:'0027',saison:'sommer',umfang:'komplett',mounted:true}]);
  const data={revision:view.revision,stockRev:view.stockRev,setId:1,mounted:'winter',store:'sommer',
    umfang:'komplett',profiles:['4','4','5','5'],replace:false,slot:''};
  for(const returnId of [null,1,3,9])await assert.rejects(run({...data,returnId}),/AH_TIRE_REVIEW/);
  const done=await run({...data,returnId:2});
  assert.equal(done.data.auftraege[0].reifenwechsel.newNr,'0027');
  const stock=(await rpc('ah_shared',{},users.admin)).areas.tires.value;
  assert.equal(stock.rows.length,3);
  assert.equal(stock.next,2001);
  const back=stock.rows.find(x=>x.id===2),onCar=stock.rows.find(x=>x.id===1);
  assert.equal(back.regal,'');assert.equal(back.regalManuell,'');
  assert.equal(back.einlagerungsNr,'0027');assert.equal(back.hersteller,'Goodyear');
  assert.equal(back.pruefAnlass,'Radwechsel');assert.equal(back.status,'eingelagert');
  assert.equal(onCar.regal,'');assert.equal(onCar.amFahrzeug,true);
  assert.equal(onCar.einlagerungsNr,'1001');
});

test('Kontrollierter Satz bekommt genau bei der ersten Einlagerung eine dauerhafte Nummer',async t=>{
  const {rpc,close}=await workshopDatabase();t.after(close);
  const seed=seedWorkshop(),jobs=seed.auftraege;
  for(const [i,beschreibung] of ['Service','Winterräder montieren','Sommerräder montieren','Winterräder montieren'].entries()){
    const datum=['2026-09-10','2026-10-15','2027-04-10','2027-10-15'][i];
    Object.assign(jobs[i],{beschreibung,datum,fahrzeugId:1,mechanikerName:'Pascal Runser',eingetroffenAm:datum+'T07:45:00Z'});
  }
  await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()},users.admin);
  const stock=async()=>(await rpc('ah_shared',{},users.admin)).areas.tires;
  const put=(rev,value)=>rpc('ah_shared',{p_area:'tires',p_rev:rev,p_value:value},users.admin);
  const start=id=>rpc('ah_workshop_time',{p_action:'start',p_order_id:id,p_request_id:randomUUID()},users.pascal);
  const tire=(id,data,request=randomUUID())=>rpc('ah_workshop_tire_change',
    {p_order_id:id,...(data?{p_data:data,p_request_id:request}:{})},users.pascal);
  const other={id:7,einlagerungsNr:'0012',kundeId:1,fahrzeugId:2,umfang:'komplett',saison:'sommer',
    status:'eingelagert',regal:'C-02'};
  await put(0,{rows:[other],next:2001,max:70});
  await start(1);
  const inspection=await tire(1,{action:'inspect_view'});
  const service=await tire(1,{action:'inspect_save',revision:inspection.revision,stockRev:inspection.stockRev,setId:null,
    grade:'ok',axle:'all',profiles:['6','6','5','5'],km:'87500',
    newWheel:{season:'sommer',front:{brand:'Goodyear',size:'225/75 R16C'}}});
  const check=service.data.auftraege[0].reifenKontrolle,id=check.setId;
  const inspected=await stock();
  assert.equal(inspected.value.next,2001);
  assert.equal(inspected.value.rows.find(r=>r.id===id).einlagerungsNr,undefined);

  await start(2);
  const first=await tire(2);
  assert.deepEqual(first.returns,[{id,nr:null,saison:'sommer',umfang:'komplett',mounted:true,
    hersteller:'Goodyear',breite:'225',quer:'75',rad:'R16C',pruefDatum:check.day}]);
  const store=({revision,stockRev},slot='')=>({revision,stockRev,setId:null,returnId:id,mounted:'winter',store:'sommer',
    umfang:'komplett',profiles:['5','5','4','4'],replace:false,slot});
  for(const returnId of [null,String(id),other.id])await assert.rejects(tire(2,{...store(first),returnId}),/AH_TIRE_REVIEW/);
  await assert.rejects(tire(2,store(first,'C-02')),/AH_SHARED_SLOT/);
  assert.deepEqual(await stock(),inspected);
  await put(inspected.rev,inspected.value);
  await assert.rejects(tire(2,store(first)),/AH_CONFLICT/);
  assert.deepEqual((await stock()).value,inspected.value);

  const view=await tire(2),data=store(view),request=randomUUID();
  const [done,retry]=await Promise.all([tire(2,data,request),tire(2,data,request)]);
  assert.equal(done.revision,view.revision+1);
  assert.equal(retry.revision,done.revision);assert.deepEqual(retry.data,done.data);
  await assert.rejects(tire(2,data),/AH_ORDER_CLOSED/);
  const receipt=done.data.auftraege[1].reifenwechsel;
  assert.equal(receipt.newId,id);assert.equal(receipt.newNr,'2001');
  const stored=await stock(),summer=stored.value.rows.find(r=>r.id===id);
  assert.equal(stored.rev,view.stockRev+1);
  assert.equal(stored.value.next,2002);assert.equal(stored.value.rows.length,2);
  assert.deepEqual(stored.value.rows.find(r=>r.id===other.id),other);
  assert.equal(summer.einlagerungsNr,'2001');assert.equal(summer.status,'eingelagert');assert.equal(summer.regal,'');
  assert.equal(summer.hersteller,'Goodyear');assert.equal(summer.rad,'R16C');
  assert.deepEqual(summer.montagePruefung,check);

  summer.bereitstellung=key(jobs[2],summer);
  await put(stored.rev,stored.value);
  await start(3);
  const issue=await tire(3);
  assert.equal(issue.prepared.einlagerungsNr,'2001');
  await tire(3,{revision:issue.revision,stockRev:issue.stockRev,setId:id,mounted:'sommer',store:'none',umfang:'komplett',slot:''});
  await start(4);
  const next=await tire(4);
  assert.deepEqual(next.returns,[{id,nr:'2001',saison:'sommer',umfang:'komplett',mounted:true}]);
  await tire(4,store(next,'B-07'));
  const after=(await stock()).value,back=after.rows.find(r=>r.id===id);
  assert.equal(after.rows.length,2);assert.equal(after.next,2002);
  assert.equal(back.einlagerungsNr,'2001');assert.equal(back.status,'eingelagert');assert.equal(back.regal,'B-07');
});

test('28 · Mitgebrachter Winterradsatz löst den montierten Sommersatz auch bei weiterem Lagerbestand ab',async t=>{
  const {rpc,close}=await workshopDatabase();t.after(close);
  const seed=seedWorkshop(),jobs=seed.auftraege;
  for(const [i,a] of jobs.entries())Object.assign(a,{
    beschreibung:i===2?'Service':'Winterräder montieren · Räder mitgebracht',fahrzeugId:1,
    datum:'2026-12-0'+(i+1),eingetroffenAm:'2026-12-0'+(i+1)+'T07:45:00Z',mechanikerName:'Pascal Runser'
  });
  await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()});
  const summer={id:1,einlagerungsNr:'1001',kundeId:1,fahrzeugId:1,umfang:'komplett',saison:'sommer',
    status:'eingelagert',regal:'A-02'};
  const wheels={...summer,id:2,einlagerungsNr:'0027',regal:'',status:'ausgegeben',amFahrzeug:true,abgeholtDurch:'Montiert · Auftrag 99'};
  const other={...wheels,id:3,einlagerungsNr:'1024',fahrzeugId:2};
  const stock=async()=>(await rpc('ah_shared')).areas.tires;
  await rpc('ah_shared',{p_area:'tires',p_rev:0,p_value:{rows:[summer,wheels,other],next:2001,max:70}});
  const tire=(id,data)=>rpc('ah_workshop_tire_change',{p_order_id:id,...(data?{p_data:data,p_request_id:randomUUID()}:{})},users.pascal);
  const start=id=>rpc('ah_workshop_time',{p_action:'start',p_order_id:id,p_request_id:randomUUID()},users.pascal);
  const request=async(id,mounted)=>{
    const {revision,stockRev,prepared,canStore}=await tire(id);
    assert.equal(prepared,null);assert.equal(canStore,false);
    return {revision,stockRev,setId:null,mounted,store:'none',umfang:'komplett',slot:''};
  };
  const before=await stock();
  await tire(1,await request(1,'none'));
  assert.deepEqual(await stock(),before);
  await assert.rejects(tire(2,await request(2,'winter')),/AH_TIRE_CHECK/);
  const text=html.slice(html.indexOf('const rwChange='));
  const msg=runInNewContext(text.slice(text.indexOf('function message(e)'),text.indexOf('function error(text)'))+'\nmessage');
  assert.match(msg(new Error('AH_TIRE_CHECK')),/eigene Zeiterfassung/);
  assert.deepEqual(await stock(),before);
  await start(2);
  const result=await tire(2,await request(2,'winter'));
  assert.equal(result.data.auftraege[1].reifenwechsel.mounted,'winter');
  const after=await stock();
  assert.equal(after.rev,before.rev+1);
  assert.deepEqual(after.value,{...before.value,rows:[summer,{...wheels,amFahrzeug:false},other]});
  await start(3);
  const view=await tire(3,{action:'inspect_view'});
  assert.equal(view.createWheel,true);
});

test('29 · Explizite Saison ist in der Bereitstellung und beim tatsächlichen Radwechsel identisch',async t=>{
  const {rpc,close}=await workshopDatabase();t.after(close);
  const seed=seedWorkshop(),job=seed.auftraege[0];
  Object.assign(job,{beschreibung:'Winterräder montieren',eingetroffenAm:job.datum+'T07:45:00Z'});
  await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()});
  await rpc('ah_workshop_time',{p_action:'start',p_order_id:1,p_request_id:randomUUID()},users.pascal);
  const winter={id:1,einlagerungsNr:'1001',kundeId:1,fahrzeugId:1,umfang:'komplett',saison:'winter',
    regal:'A-01',datumEin:job.datum,status:'eingelagert',zustand:'ok'};
  winter.bereitstellung=key(job,winter);
  const summer={...winter,id:2,einlagerungsNr:'1002',saison:'sommer',regal:'A-02',bereitstellung:null};
  const stock=async()=>(await rpc('ah_shared')).areas.tires;
  const put=async rows=>rpc('ah_shared',{p_area:'tires',p_rev:(await stock())?.rev||0,p_value:{rows,next:2001,max:70}});
  const view=()=>rpc('ah_workshop_tire_change',{p_order_id:1},users.pascal);
  const confirm=({revision,stockRev},setId)=>rpc('ah_workshop_tire_change',{p_order_id:1,p_request_id:randomUUID(),
    p_data:{revision,stockRev,setId,mounted:'winter',store:'none',umfang:'komplett',slot:''}},users.pascal);
  for(const rows of [[summer],[summer,{...winter,regal:'D-04'}],...[{saison:'winter'},{saison:null},{kundeId:99},{fahrzeugId:null}].map(v=>[winter,{...summer,...v}])]){
    await put(rows);
    const before=await stock(),preview=await view();
    assert.equal(preview.prepared,null);
    assert.equal(preview.canStore,false);
    await assert.rejects(confirm(preview,1),/AH_TIRE_REVIEW/);
    assert.deepEqual(await stock(),before);
  }
  await put([summer,winter]);
  const preview=await view();
  assert.equal(preview.prepared.id,winter.id);
  assert.equal(preview.canStore,true);
  await assert.rejects(confirm(preview,summer.id),/AH_TIRE_REVIEW/);
  await confirm(preview,winter.id);
  const after=(await stock()).value;
  assert.deepEqual(after.rows[0],summer);
  assert.equal(after.rows[1].amFahrzeug,true);
  assert.equal(after.rows[1].einlagerungsNr,'1001');
  assert.equal(after.next,2001);
});
