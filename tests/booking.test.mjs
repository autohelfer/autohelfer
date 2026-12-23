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
});
