import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';
test('Terminauswahl sperrt parallele und ungeprüfte Buchungen',async t=>{
  const {db,rpc,close}=await workshopDatabase();
  t.after(close);
  const seed=seedWorkshop();
  const now=new Date();
  const monday=new Date(now.getTime()+86400000*(15-now.getUTCDay())).toISOString().slice(0,10);
  const stamp=monday+' 09:00';
  const init=await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()});
  const key=()=>randomBytes(32).toString('hex');
  const data=()=>({company:'Werkstatt',mechanic:'Pascal Runser',hours:2,revision:init.revision,token:key(),slots:[{at:stamp,capacity:6.8}]});
  const send=(p_job,p_data,user)=>rpc('ah_book_manage',{p_action:'create',p_job,p_data},user);
  function customer(token,at=null){
    return db.transaction(async tx=>{
      await tx.exec('set local role anon');
      return (await tx.query('select public.ah_book_customer($1,$2) as r',[token,at])).rows[0].r;
    });
  }
  const one=data(),two=data();
  await t.test('Keine Berechtigung, Mittagspause, falscher Kalenderstand',async()=>{
    await assert.rejects(send(1,one,users.pascal),/AH_ADMIN_REQUIRED/);
    await assert.rejects(send(1,{...one,revision:-1}),/AH_BOOK_JOB/);
    await assert.rejects(send(1,{...one,slots:[{at:monday+' 12:15',capacity:6}]}),/AH_BOOK_TAKEN/);
    await assert.rejects(send(1,{...one,slots:[{at:monday+' 16:30',capacity:6}]}),/AH_BOOK_TAKEN/);
    await assert.rejects(send(1,{...one,mechanic:'Unbekannt'}),/AH_BOOK_TAKEN/);
    assert.equal(await customer(key()),null);
  });
  await t.test('Nur vorgeschlagene Zeiten sind buchbar, ohne Offenlegung der Personaldaten',async()=>{
    assert.ok((await send(1,one)).valid);
    await send(2,two);
    const view=await customer(one.token,monday+' 09:30');
    assert.deepEqual(view.slots,[stamp]);
    assert.equal(view.chosen,null);
    assert.doesNotMatch(JSON.stringify(view),/Meier|Runser|BL123|capacity/);
    assert.equal((await rpc('ah_workshop_snapshot')).revision,init.revision);
  });
  await t.test('30 · Der Link berücksichtigt neue Kapazitäten beim Öffnen und bei der Buchung',async()=>{
    const cfg=hours=>JSON.stringify({'Pascal Runser':{tage:{1:hours},produktivitaet:80}});
    await db.query("insert into ah_core.resources(garage,area,rev,content,actor) values($1,'capacity',1,$2::jsonb,$3)",[garages.own,cfg(0),users.admin]);
    assert.deepEqual((await customer(one.token)).slots,[]);
    assert.equal((await customer(one.token,stamp)).chosen,null);
    await assert.rejects(send(3,data()),/AH_BOOK_TAKEN/);
    await db.query("update ah_core.resources set content=$1::jsonb where garage=$2 and area='capacity'",[cfg(8.5),garages.own]);
    assert.deepEqual((await customer(one.token)).slots,[stamp]);
  });
  await t.test('Konkurrierende Kunden und Wiederholung erzeugen nur eine Terminänderung',async()=>{
    const both=await Promise.all([customer(one.token,stamp),customer(two.token,stamp)]);
    assert.equal(both.filter(x=>x.chosen===stamp).length,1);
    const winner=both[0].chosen?one:two;
    assert.equal((await customer(winner.token,stamp)).chosen,stamp);
    const snapshot=await rpc('ah_workshop_snapshot');
    assert.equal(snapshot.revision,init.revision+1);
    assert.equal(snapshot.data.auftraege.filter(a=>a.datum===monday&&a.ankunft==='09:00').length,1);
    const arch=await rpc('ah_garage_archive');
    assert.equal(arch.bookings.length,2);assert.ok(!JSON.stringify(arch).includes('digest'));
    await assert.rejects(send(3,{...data(),revision:snapshot.revision,slots:[{at:monday+' 10:30',capacity:6}]}),/AH_BOOK_TAKEN/);
    await assert.rejects(send(3,{...data(),revision:snapshot.revision,slots:[{at:monday+' 13:30',capacity:3}]}),/AH_BOOK_TAKEN/);
  });
  await t.test('Widerruf und neue Abwesenheiten sperren die Auswahl',async()=>{
    const more={...data(),revision:init.revision+1,slots:[{at:monday+' 13:00',capacity:7}]};
    const r=await send(3,more);
    await rpc('ah_book_manage',{p_job:3,p_action:'revoke',p_data:{id:r.id}});
    assert.equal(await customer(more.token),null);
    more.token=key();await send(3,more);
    await db.query(`update public.ah_workshops set document=jsonb_set(document,'{mitarbeiter,0,abwesenheiten}',$1::jsonb) where garage_id=$2`,[JSON.stringify([{von:monday,bis:monday}]),garages.own]);
    assert.deepEqual((await customer(more.token)).slots,[]);
  });

  await t.test('14 · Ankunft sperrt neue und bestehende Links vor der ersten Zeitbuchung',async()=>{
    const prior=await rpc('ah_workshop_snapshot');
    const offer={...data(),revision:prior.revision,mechanic:'Ammar Demir'};
    assert.ok((await send(4,offer)).valid);
    assert.deepEqual((await customer(offer.token)).slots,[stamp]);
    const before=prior.data.auftraege.find(a=>a.id===4);
    const after={...before,eingetroffenAm:new Date().toISOString()};
    const arrived=await rpc('ah_workshop_patch',{p_request_id:randomUUID(),p_operations:[
      {kind:'auftraege',id:4,before,after}
    ]});
    assert.equal((await rpc('ah_book_manage',{p_action:'read',p_job:4})).valid,false);
    assert.equal(await customer(offer.token),null);
    assert.equal(await customer(offer.token,stamp),null);
    await assert.rejects(send(4,{...offer,revision:arrived.revision,token:key()}),/AH_BOOK_JOB/);
    const current=await rpc('ah_workshop_snapshot');
    assert.equal(current.revision,arrived.revision);
    assert.deepEqual(current.data.auftraege.find(a=>a.id===4),arrived.data.auftraege.find(a=>a.id===4));
  });

  await t.test('15 · Name korrigieren darf denselben Mechaniker nicht nochmals freigeben',async()=>{
    const current=await rpc('ah_workshop_snapshot');
    const person=current.data.mitarbeiter.find(m=>m.id===2);
    const before=current.data.auftraege.find(a=>a.id===3);
    const otherDay=new Date(Date.parse(monday)+7*86400000).toISOString().slice(0,10);
    const at=otherDay+' 09:00';
    const after={...before,datum:otherDay,ankunft:'09:00',wartekunde:true,mechanikerName:'Ruben Costa'};
    const updated=await rpc('ah_workshop_patch',{p_request_id:randomUUID(),p_operations:[
      {kind:'auftraege',id:3,before,after},
      {kind:'mitarbeiter',id:2,before:person,after:{...person,nachname:'COSTA'}}
    ]});
    const offer={...data(),revision:updated.revision,mechanic:'Ruben COSTA',slots:[{at,capacity:6}]};
    await assert.rejects(send(1,offer),/AH_BOOK_TAKEN/);
    const employee=updated.data.mitarbeiter.find(m=>m.id===2);
    const renamed=await rpc('ah_workshop_patch',{p_request_id:randomUUID(),p_operations:[
      {kind:'mitarbeiter',id:2,before:employee,after:{...employee,nachname:'Meier',planNamen:['Ruben COSTA']}}
    ]});
    const next={...offer,revision:renamed.revision,mechanic:'Ruben Meier'};
    await assert.rejects(send(1,next),/AH_BOOK_TAKEN/);
    assert.ok((await send(1,{...next,slots:[{at:otherDay+' 11:00',capacity:6}]})).valid);
    assert.ok((await send(2,{...next,mechanic:'Ammar Demir',token:key()})).valid);
  });

  await t.test('18 · Nur eine Montiermaschine, auch bei zwei zuvor erstellten Links',async()=>{
    const prior=await rpc('ah_workshop_snapshot');
    const p_operations=[1,2].map(id=>{
      const before=prior.data.auftraege.find(a=>a.id===id);
      const after=id===1?{...before,beschreibung:'Reifenwechsel'}:
        {...before,beschreibung:'Service',positionen:[{typ:'arbeit',beschreibung:'Pneus aufziehen'}]};
      return {kind:'auftraege',id,before,after};
    });
    const {revision}=await rpc('ah_workshop_patch',{p_request_id:randomUUID(),p_operations});
    const day=new Date(Date.parse(monday)+14*86400000).toISOString().slice(0,10);
    const at=day+' 11:00', overlap=day+' 13:00', next=day+' 14:00';
    const first={...data(),revision,slots:[{at,capacity:6}]};
    const second={...data(),revision,mechanic:'Ammar Demir',slots:[at,overlap,next].map(at=>({at,capacity:6}))};
    assert.ok((await send(1,first)).valid);
    assert.ok((await send(2,second)).valid);
    assert.deepEqual((await customer(second.token)).slots,[at,overlap,next]);
    assert.equal((await customer(first.token,at)).chosen,at);
    const blocked=await customer(second.token,at);
    assert.equal(blocked.chosen,null);
    assert.deepEqual(blocked.slots,[next]);
    assert.equal((await customer(second.token,overlap)).chosen,null);
    assert.equal((await customer(second.token,next)).chosen,next);
    const snapshot=await rpc('ah_workshop_snapshot');
    assert.equal(snapshot.data.auftraege.filter(a=>a.datum===day&&a.ankunft==='11:00').length,1);
  });
  await t.test('18 · Radwechsel und abgesagte Arbeiten belegen keine Maschine',async()=>{
    const check=async beschreibung=>(await db.query('select ah_approvals.needs_tire_machine($1::jsonb) as needed',
      [JSON.stringify({beschreibung,status:'geplant'})])).rows[0].needed;
    for(const s of ['Radwechsel','Reifenwechsel abgesagt','Ohne Reifenmontage','Reifen nicht wechseln','Reifenhotel'])assert.equal(await check(s),false,s);
    for(const s of ['Reifen de- und montieren','Pneuwechsel','Neuer Satz + Winterreifen vorne montieren','Montage von 4 neuen Reifen'])assert.equal(await check(s),true,s);
  });
});
