import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

test('Umteilen ohne Änderung von Terminen oder Stempelungen',async t=>{
  const {db,rpc,authenticated,close}=await workshopDatabase();
  t.after(close);
  const now=new Date(),day=n=>new Date(+now+86400000*(15-now.getUTCDay()+n)).toISOString().slice(0,10);
  const seed=seedWorkshop(),from='Pascal Runser',to='Ruben Costa';
  seed.auftraege.forEach(a=>a.datum=day(0));
  Object.assign(seed.auftraege[0],{wartekunde:true,ersatzwagen:true,notizen:'Vor Abholung prüfen'});
  Object.assign(seed.auftraege[1],{auftragstyp:'intern',internMech:from});
  const m=seed.mitarbeiter[2];
  m.anstellungen=[{austritt:day(-1)},{eintritt:day(1)}];
  seed.mitarbeiter.push({id:4,vorname:'Test',nachname:'Ferien',abwesenheiten:[{von:day(0),bis:day(0)}]});
  seed.mitarbeiter[1].abwesenheiten=[{von:day(0),bis:day(0),stunden:1}];
  const initial=await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()});
  await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()},users.other);
  const defaults=[1,from,to,day(0),initial.revision,randomUUID(),0];
  const move=([id,owner,target,date,rev,request,cap],user=users.admin)=>authenticated(user,async tx=>
    (await tx.query('select public.ah_workshop_reassign($1,$2,$3,$4,$5,$6,$7) as result',
      [id,owner,target,date,rev,request,cap])).rows[0].result);
  const args=(changes={})=>Object.assign([...defaults],{5:randomUUID()},changes);
  const snapshot=()=>rpc('ah_workshop_snapshot');
  const timer=(p_action,p_order_id)=>rpc('ah_workshop_time',{p_action,p_order_id,p_request_id:randomUUID()});
  await t.test('Zugriff und falsche Vorschläge bleiben ohne Wirkung',async()=>{
    await assert.rejects(db.transaction(async tx=>{
      await tx.exec('set local role anon');
      await tx.query('select public.ah_workshop_reassign($1,$2,$3,$4,$5,$6,$7)',defaults);
    }),/permission denied/);
    await assert.rejects(move(defaults,users.pascal),/AH_ADMIN_REQUIRED/);
    for(const wrong of [{1:'Andere Person'},{3:day(1)},{4:initial.revision-1},{6:123}]){
      await assert.rejects(move(args(wrong)),/AH_CONFLICT/);
    }
    for(const unavailable of ['Unbekannt','Ammar Demir','Test Ferien']){
      await assert.rejects(move(args({2:unavailable})),/AH_MECHANIC_UNAVAILABLE/);
    }
    assert.deepEqual((await snapshot()).data,initial.data);
  });
  await t.test('Nur die Person wechselt, eine Wiederholung ist sicher',async()=>{
    const [a,b]=await Promise.all([move(defaults),move(defaults)]);
    assert.equal(a.revision,initial.revision+1);
    assert.equal(b.revision,a.revision);
    const expected=structuredClone(initial.data);
    Object.assign(expected.auftraege[0],{mechanikerName:to,updatedAt:a.data.auftraege[0].updatedAt});
    assert.deepEqual(a.data,expected);
    assert.deepEqual((await rpc('ah_workshop_snapshot',{},users.other)).data,initial.data);
    await assert.rejects(move([...defaults.slice(0,2),'Andere Person',...defaults.slice(3)]),/AH_REQUEST_REUSED/);
    await assert.rejects(move(args({0:2})),/AH_CONFLICT/);
  });
  await t.test('Fremde Uhr läuft unverändert, interne Zuordnung bleibt konsistent',async()=>{
    const active=await timer('start',1);
    const result=await move(args({0:2,4:active.revision}));
    assert.deepEqual(result.data.auftraege[0],active.data.auftraege[0]);
    assert.equal(result.data.auftraege[1].mechanikerName,to);
    assert.equal(result.data.auftraege[1].internMech,to);
    await assert.rejects(move(args({1:to,2:from,4:result.revision})),/AH_ORDER_STARTED/);
    const paused=await timer('pause',1);
    await assert.rejects(move(args({1:to,2:from,4:paused.revision})),/AH_ORDER_STARTED/);
    assert.deepEqual((await snapshot()).data,paused.data);
  });
  await t.test('Aktive Terminlinks und Rückfragen werden geschützt',async()=>{
    const current=await snapshot();
    await rpc('ah_book_manage',{p_action:'create',p_job:3,p_data:{company:'Werkstatt',mechanic:to,hours:2,
      revision:current.revision,token:randomBytes(32).toString('hex'),slots:[{at:day(1)+' 09:00',capacity:6.8}]}});
    await assert.rejects(move(args({0:3,1:to,2:from,4:current.revision})),/AH_BOOK_LINK_OPEN/);
    const before=current.data.auftraege[1];
    const after={...before,werkstattFragen:[{id:'1',status:'nicht_erreicht'}]};
    const changed=await rpc('ah_workshop_patch',{p_request_id:randomUUID(),p_operations:[{kind:'auftraege',id:2,before,after}]});
    await assert.rejects(move(args({0:2,1:to,2:from,4:changed.revision})),/AH_REASSIGN_BLOCKED/);
    const rows=await db.query('select count(*)::int as n from public.ah_workshop_sessions where garage_id=$1',[garages.own]);
    assert.equal(rows.rows[0].n,1);
  });
});
