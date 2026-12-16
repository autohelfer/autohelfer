import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

test('Dashboard bleibt pro Konto und Garage getrennt und weist veraltete Änderungen zurück',async t=>{
  const {db,rpc,authenticated,close}=await workshopDatabase();
  t.after(close);
  for(const user of [users.admin,users.other]){
    await rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()},user);
  }
  const call=({user=users.admin,garage=garages.own,actor=user,rev=0,layout=null}={})=>
    authenticated(user,async tx=>(await tx.query(
      'select public.ah_dashboard_layout(p_garage=>$1::text,p_actor=>$2::uuid,p_rev=>$3::bigint,p_layout=>$4::jsonb) as result',
      [garage,actor,rev,layout===null?null:JSON.stringify(layout)]
    )).rows[0].result);
  const order=['orders','calls','work','week','waiting','cash','bday','list','approvals'];
  const sizes=Object.fromEntries(order.map(id=>[id,'medium']));
  const pc={order,off:['cash'],sizes};
  const ipad={order:['calls','work','orders',...order.slice(3)],off:[],sizes:{...sizes,work:'full'}};
  const empty={rev:0,layout:null,conflict:false};
  assert.deepEqual(await call(),empty);
  assert.deepEqual(await call({layout:pc}),{rev:1,layout:pc,conflict:false});
  assert.deepEqual(await call({layout:ipad}),{rev:1,layout:pc,conflict:true});
  const saved={rev:2,layout:ipad,conflict:false};
  assert.deepEqual(await call({rev:1,layout:ipad}),saved);
  assert.deepEqual(await call({rev:1,layout:pc}),{...saved,conflict:true});
  for(const change of [{order:['calls',...order.slice(1)]},{off:['cash','cash']},{off:['unknown']},
                       {sizes:{...sizes,calls:'huge'}},{sizes:{}},{extra:true}]){
    await assert.rejects(call({rev:2,layout:{...pc,...change}}),/AH_LAYOUT_INVALID/);
  }
  await assert.rejects(call({user:users.pascal}),/AH_LAYOUT_DENIED/);
  await assert.rejects(call({actor:users.other,layout:pc}),/AH_LAYOUT_DENIED/);
  await assert.rejects(call({garage:garages.other}),/AH_LAYOUT_DENIED/);
  await assert.rejects(authenticated(users.admin,tx=>tx.query('select * from ah_core.dashboard_layouts')),/permission denied/);
  await assert.rejects(db.transaction(async tx=>{
    await tx.exec('set local role anon');
    await tx.query('select public.ah_dashboard_layout(null,null,null,null)');
  }),/permission denied/);

  // Zwei Admins in derselben Garage und derselbe Admin nach einem Garagenwechsel.
  await db.query('update public.profile set garage_id=$1 where id=$2',[garages.own,users.other]);
  assert.deepEqual(await call({user:users.other}),empty);
  assert.deepEqual(await call({user:users.other,layout:pc}),{rev:1,layout:pc,conflict:false});
  await db.query('update public.profile set garage_id=$1 where id=$2',[garages.other,users.other]);
  assert.deepEqual(await call({user:users.other,garage:garages.other}),empty);
  assert.deepEqual(await call(),saved);
});
