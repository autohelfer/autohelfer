import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users} from './support/workshop-db.mjs';

let w;
before(async()=>{
  w=await workshopDatabase();
  for(const uid of [users.admin,users.other])
    await w.rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()},uid);
});
after(async()=>w.close());
const save=(p_key,p_rev,p_data,uid)=>w.rpc('ah_sales_save',{p_key,p_rev,p_data},uid);

test('Verkauf ist nur für aktive Admins derselben Garage sichtbar',async()=>{
  const prefs={mail:{state:'ok',dest:'person@example.org'}};
  await save('a:1',0,prefs);
  assert.deepEqual((await w.rpc('ah_sales_read'))['a:1'].data,prefs);
  assert.deepEqual(await w.rpc('ah_sales_read',{},users.other),{});
  assert.deepEqual(await w.rpc('ah_sales_read',{p_key:'a:2'}),{});
  await assert.rejects(w.rpc('ah_sales_read',{},users.pascal),/AH_ADMIN_REQUIRED/);
  await assert.rejects(save('a:1',1,{},users.pascal),/AH_ADMIN_REQUIRED/);
  await assert.rejects(w.authenticated(users.admin,tx=>tx.query('select * from public.ah_sales')),/permission denied/);
  assert.ok(!JSON.stringify(await w.rpc('ah_workshop_snapshot',{},users.pascal)).includes('person@example.org'));
});
test('Eine veraltete Bearbeitung kann einen Widerruf nicht überschreiben',async()=>{
  const a=await save('f:009',0,{wa:{state:'ok'}});
  const b=await save('f:009',a.rev,{wa:{state:'stop'}});
  await assert.rejects(save('f:009',a.rev,a.data),/AH_SALES_CONFLICT/);
  await assert.rejects(save('f:009',0,a.data),/AH_SALES_CONFLICT/);
  assert.deepEqual((await w.rpc('ah_sales_read'))['f:009'],b);
});
test('CSV-Import verändert weder Kundendaten noch vorhandene Freigaben',async()=>{
  const before=await w.rpc('ah_workshop_snapshot');
  await save('filaks',0,{rows:[{kid:'009',id:'2'}]});
  await assert.rejects(save('filaks',1,{rows:'falsch'}),/AH_INVALID_SALES_DATA/);
  assert.equal((await w.rpc('ah_sales_read'))['f:009'].data.wa.state,'stop');
  assert.deepEqual((await w.rpc('ah_workshop_snapshot')).data,before.data);
});
