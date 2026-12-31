import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

const migration='20261231011700_move_loaner.sql';
const command=(...p_operations)=>({p_operations,p_request_id:randomUUID()});
const business=({updatedAt,zeiterfassung,zeitPause,...job})=>job;
const stored=({revision,data})=>({revision,data});
const edit=(before,changes)=>({kind:'auftraege',id:before.id,before,after:{...before,...changes}});
const appointment=(job,changes)=>({...edit(job,changes),kind:'move_appointment'});
const move=(job,changes,rev,vehicle=1)=>({...edit(job,changes),kind:'move_loaner',rev,issue:11,vehicle});

test('Termin und Ersatzwagen im selben Schreibvorgang',async t=>{
  const {db,rpc,close}=await workshopDatabase({stopBefore:migration});
  t.after(close);
  const seed=seedWorkshop(),today=seed.auftraege[0].datum;
  const day=n=>new Date(Date.parse(today+'T12:00:00Z')+86400000*n).toISOString().slice(0,10);
  const dates=(first,last=first)=>({datum:day(first),abholDatum:day(last)});
  Object.assign(seed.auftraege[0],dates(0),{ersatzwagen:true});
  seed.auftraege[3].fahrzeugannahme={job:4,kid:1,fid:4,at:today};
  const issue={id:11,fahrzeugId:1,kundeId:1,auftragId:1,von:today,bis:today,notiz:'Reservation aus Schnelltermin',zurueck:false};
  const fleet=(...ausgaben)=>({fahrzeuge:[{id:1},{id:2},{id:3}],ausgaben,_c:14});
  const saveCars=(p_rev,p_value)=>rpc('ah_shared',{p_area:'cars',p_rev,p_value});
  const snapshot=()=>rpc('ah_workshop_snapshot');
  const cars=async()=>(await rpc('ah_shared')).areas.cars;
  const job=async()=>business((await snapshot()).data.auftraege[0]);
  const patch=(cmd,user)=>rpc('ah_workshop_patch',cmd,user);
  const state=async()=>[stored(await snapshot()),await cars()];
  const denied=async(cmd,pattern,user)=>{
    const before=await state();
    await assert.rejects(patch(cmd,user),pattern);
    assert.deepEqual(await state(),before);
  };
  await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()});
  await saveCars(0,fleet(issue));
  const original=await job(),initial=command(move(original,dates(2,3),1));

  await t.test('Alte Datenbank lehnt den neuen Auftrag ab, Migration lässt Daten und Revisionen unverändert',async()=>{
    const before=await snapshot(),old=await cars();
    await denied(initial,/AH_INVALID_PATCH/);
    await denied(command(appointment(original,dates(2))),/AH_INVALID_PATCH/);
    await db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
    assert.deepEqual(stored(await snapshot()),stored(before));
    assert.deepEqual(await cars(),old);
  });

  await t.test('Rolle, Garage, einzelne Operation und exakte Zuordnung sind Pflicht',async()=>{
    const op=initial.p_operations[0];
    await denied(initial,/AH_ADMIN_REQUIRED/,users.pascal);
    await denied(command(appointment(original,dates(1))),/AH_CONFLICT_CAR_ISSUE/);
    await denied(command({...appointment(original,dates(1)),vehicle:1}),/AH_INVALID_PATCH/);
    await denied(initial,/AH_LOGIN_REQUIRED/,null);
    await denied(initial,/AH_IMPORT_REQUIRED/,users.other);
    await denied(command(op,op),/AH_INVALID_PATCH/);
    await denied(command(edit(original,{ankunft:'10:00'}),op),/AH_INVALID_PATCH/);
    for(const invalid of [{issue:12},{after:{...op.after,kundeId:2}},{after:{...op.after,ersatzwagen:false}}])
      await denied(command({...op,...invalid}),/AH_CONFLICT_CAR_ISSUE/);
    await denied(command({...op,vehicle:99}),/AH_SHARED_BUSY/);
    await denied(command(move(original,{...dates(2,3),status:'offerte'},1)),/AH_INVALID_PATCH/);
    await denied(command({...op,id:2}),/AH_INVALID_PATCH/);
    for(const span of [dates(-1),dates(3,2),{datum:'2027-02-30'}])
      await denied(command(move(original,span,1)),/AH_SHARED_DATE/);
  });

  await t.test('Vergangene Reservation ist auch in einer zweiten Garage mit gleichen IDs gesperrt',async()=>{
    const other=seedWorkshop();
    Object.assign(other.auftraege[0],dates(-1),{ersatzwagen:true});
    const order=(await rpc('ah_workshop_import',{p_data:other,p_request_id:randomUUID()},users.other)).data.auftraege[0];
    const value=fleet({...issue,von:day(-1),bis:day(-1)});
    await rpc('ah_shared',{p_area:'cars',p_rev:0,p_value:value},users.other);
    await denied(initial,/AH_CONFLICT/,users.other);
    await denied(command(move(business(order),dates(1),1)),/AH_CONFLICT_CAR_ISSUE/,users.other);
    assert.deepEqual((await rpc('ah_shared',{},users.other)).areas.cars,{rev:1,value});
    assert.deepEqual((await rpc('ah_workshop_snapshot',{},users.other)).data.auftraege[0],order);
  });

  await t.test('Ältere Clients können Zeiten anpassen, aber keine getrennten Daten speichern',async()=>{
    for(const change of [dates(1),{abholDatum:day(1)},{kundeId:2}])
      await denied(command(edit(original,change)),/AH_CONFLICT_CAR_ISSUE/);
    await patch(command(edit(original,{ankunft:'09:15'})));
    assert.equal((await job()).ankunft,'09:15');
    assert.equal((await cars()).rev,1);
    await denied(initial,/AH_CONFLICT/);
  });

  await t.test('Ungültiger Kernpatch rollt die vorbereitete Reservation und die Anfrage zurück',async()=>{
    const invalid=command(move(await job(),{...dates(1),reifenPlan:{}},1));
    await denied(invalid,/AH_TIRE_PLAN_INVALID/);
    assert.equal((await rpc('ah_workshop_command_status',{p_request_id:invalid.p_request_id})).applied,false);
  });

  await t.test('Laufende, abweichende, zurückgegebene und mehrdeutige Reservationen bleiben unangetastet',async()=>{
    for(const rows of [
      [{...issue,kmAusgabe:100}],[{...issue,notiz:'Manuell'}],[{...issue,kundeId:9}],
      [{...issue,auftragId:2}],[{...issue,bis:day(1)}],[{...issue,zurueck:true}],
      [issue,{...issue,id:12,fahrzeugId:2}]
    ]){
      await saveCars((await cars()).rev,fleet(...rows));
      await denied(command(move(await job(),dates(3),(await cars()).rev)),/AH_CONFLICT_CAR_ISSUE/);
    }
  });

  await t.test('Beide Randtage und die ausstehende Rückgabe blockieren auch einen Wagenwechsel',async()=>{
    const other={...issue,id:12,auftragId:2,fahrzeugId:2,von:day(3),bis:day(4)};
    const late={...other,id:13,fahrzeugId:3,von:day(-2),bis:day(-1)};
    await saveCars((await cars()).rev,fleet(issue,other,late));
    const rev=(await cars()).rev,j=await job();
    for(const [span,vehicle] of [[dates(2,3),2],[dates(4,5),2],[dates(1,7),2],[dates(5),3]])
      await denied(command(move(j,span,rev,vehicle)),/AH_SHARED_BUSY/);
    await denied(command(move(j,dates(5),rev-1)),/AH_SHARED_CHANGED/);
  });

  await t.test('Heute beginnende Reservation mit Wagenwechsel und Auftrag gemeinsam speichern, nur einmal ausführen',async()=>{
    const c=await cars(),before=await snapshot(),j=await job();
    const cmd=command(move(j,{...dates(5,6),abholung:'15:30',beschreibung:'Service und Kontrolle'},c.rev,2));
    const saved=await patch(cmd);
    assert.equal(saved.revision,before.revision+1);
    assert.deepEqual(business(saved.data.auftraege[0]),cmd.p_operations[0].after);
    const after=await cars();
    assert.equal(after.rev,c.rev+1);
    assert.deepEqual(after.value.ausgaben,[{...issue,von:day(5),bis:day(6),fahrzeugId:2},...c.value.ausgaben.slice(1)]);
    assert.deepEqual(stored(await patch(cmd)),stored(saved));
    assert.deepEqual(await cars(),after);
    assert.equal((await rpc('ah_workshop_command_status',{p_request_id:cmd.p_request_id})).applied,true);
    await denied({...cmd,p_operations:[{...cmd.p_operations[0],vehicle:1}]},/AH_REQUEST_REUSED/);
  });

  await t.test('Zwei Aufrufe mit derselben Wagenrevision können sich nicht überschreiben',async()=>{
    const c=await cars(),j=await job();
    const results=await Promise.allSettled([
      patch(command(move(j,dates(8),c.rev))),
      saveCars(c.rev,{...c.value,_c:15})
    ]);
    assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
    assert.match(results.find(x=>x.status==='rejected').reason.message,/AH_SHARED_CHANGED/);
    const final=await cars();
    assert.equal(final.rev,c.rev+1);
    assert.equal(final.value.ausgaben[0].von,(await job()).datum);
  });

  await t.test('Aktiver Terminlink und bestehende Fahrzeugannahme sperren die Verschiebung',async()=>{
    const state=await snapshot();
    const j=business(state.data.auftraege[2]);
    const tuesday=day(16-new Date(today).getUTCDay());
    const link=await rpc('ah_book_manage',{p_action:'create',p_job:j.id,p_data:{company:'Testgarage',mechanic:j.mechanikerName,
      hours:2,revision:state.revision,token:randomBytes(32).toString('hex'),slots:[{at:tuesday+' 09:00',capacity:6.8}]}});
    await denied(command(appointment(j,dates(4))),/AH_BOOK_LINK_OPEN/);
    await rpc('ah_book_manage',{p_action:'revoke',p_job:j.id,p_data:{id:link.id}});
    await denied(command(appointment(business(state.data.auftraege[3]),dates(4))),/AH_CONFLICT:/);
  });

  await t.test('Termin ohne zugeteilten Wagen prüft beim Speichern Auftrag und zwischenzeitliche Reservation',async()=>{
    const j=business((await snapshot()).data.auftraege[2]);
    const cmd=command(appointment(j,dates(4)));
    await denied(cmd,/AH_ADMIN_REQUIRED/,users.pascal);
    const c=await cars();
    const assigned={...issue,id:14,auftragId:j.id,von:j.datum,bis:j.datum,fahrzeugId:2};
    await saveCars(c.rev,fleet(...c.value.ausgaben,assigned));
    await denied(cmd,/AH_CONFLICT_CAR_ISSUE/);
    await saveCars(c.rev+1,c.value);
    const unchanged=await cars(),saved=await patch(cmd);
    assert.equal(saved.data.auftraege[2].datum,day(4));
    assert.deepEqual(stored(await patch(cmd)),stored(saved));
    assert.deepEqual(await cars(),unchanged);
    await denied(command(appointment(j,dates(3))),/AH_CONFLICT/);
    const arrived={...business(saved.data.auftraege[2]),eingetroffenAm:today};
    await patch(command(edit(business(saved.data.auftraege[2]),arrived)));
    await denied(command(appointment(arrived,dates(6))),/AH_CONFLICT/);
  });

  await t.test('Annahme, Abholung und bereits geleistete Arbeit sperren die Verschiebung',async()=>{
    const rev=(await cars()).rev;
    for(const fields of [{eingetroffenAm:today},{abgeholtAm:today},{status:'fertig'}]){
      const j=await job();
      await patch(command(edit(j,fields)));
      await denied(command(move(await job(),dates(9),rev)),/AH_CONFLICT:/);
      await patch(command({kind:'auftraege',id:j.id,before:await job(),after:j}));
    }
    const time=p_action=>rpc('ah_workshop_time',{p_order_id:1,p_request_id:randomUUID(),p_action},users.pascal);
    await time('start');
    await denied(command(move(await job(),dates(9),rev)),/AH_CONFLICT:/);
    await time('pause');
    await patch(command(edit(await job(),{status:'offen'})));
    await denied(command(move(await job(),dates(9),rev)),/AH_CONFLICT:/);
  });

  await t.test('Betriebsarten verwenden getrennte Aufträge, Wagenbücher und Anfragen',async()=>{
    const before=await state(),p_actor=users.admin,p_base=garages.own;
    const p_garage=(await db.query('select ah_core.operation_provision($1,$2) as g',[p_base,p_actor])).rows[0].g;
    await rpc('ah_operation_start',{p_actor,p_base,p_live:p_garage,p_settings:{}});
    const run=(p_rpc,p_args={})=>rpc('ah_operation_rpc',{p_garage,p_actor,p_rpc,p_args});
    await run('ah_workshop_reserve_ids',{p_size:16,p_request_id:randomUUID()});
    await run('ah_workshop_patch',command({kind:'auftraege',id:1,before:null,after:original}));
    await run('ah_shared',{p_area:'cars',p_rev:0,p_value:fleet(issue)});
    const moved=await run('ah_workshop_patch',initial);
    assert.equal(moved.data.auftraege[0].datum,day(2));
    assert.equal((await run('ah_shared')).areas.cars.value.ausgaben[0].bis,day(3));
    assert.deepEqual(await state(),before);
  });
});
