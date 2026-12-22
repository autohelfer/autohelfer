import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';
import {createHandler} from '../supabase/functions/auteon/bridge.mjs';

const source=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const {matchCart}=vm.runInNewContext(source.slice(source.indexOf('const ahAuteon=(()=>{'),
  source.indexOf('const ahParts=(()=>{')) + '\nahAuteon');

test('Vom gespeicherten Auftrag bis zur Rücknahme einer Alternative ohne Datei',async t=>{
  const {db,rpc,authenticated,close}=await workshopDatabase();
  t.after(close);
  const garage=garages.own,actor=users.admin,job=1,version='2026-12-22T00:00:00Z';
  const seed=seedWorkshop(),material=[{artNr:'001 77',menge:2,preis:32,beschreibung:'Gelenk',bestellStatus:'offen'}];
  seed.fahrzeuge[0].vin='testf0cus12345678';
  seed.auftraege[0].datum='2026-12-22';
  Object.assign(seed.auftraege[0],{version,updatedAt:version,material});
  await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()});
  await db.query('select ah_core.operation_provision($1,$2)',[garage,actor]);
  const server='https://crm.invalid',vendor='https://dms-api-dev.auteon.io';
  const key='AUTEON_TEST_'+garage.replaceAll('-','').toUpperCase();
  const env={SUPABASE_URL:server,SUPABASE_ANON_KEY:'synthetic',[key+'_ID']:'demo',[key+'_SECRET']:'demo'};
  const json=x=>Response.json(x),found=x=>x?json(x):Response.json({error:{status:404,message:'Missing'}},{status:404});
  let remote,task,posts=0;
  async function request(url,opts){
    if(url===server+'/auth/v1/user')return json({id:actor});
    if(url===server+'/rest/v1/rpc/ah_auteon_context'){
      const params=JSON.parse(opts.body);
      const {rows}=await authenticated(actor,tx=>tx.query(
        'select public.ah_auteon_context($1,$2,$3,$4,$5) as data',
        [params.p_actor,params.p_garage,params.p_job,params.p_claim,params.p_expected??null]));
      return json(rows[0].data);
    }
    if(url===vendor+'/oauth2/token')return json({access_token:'mock-token'});
    assert.ok(url.startsWith(vendor+'/v1/'));
    const path=url.slice((vendor+'/v1/').length);
    if(opts.method==='POST'){
      posts++;
      const fresh={...JSON.parse(opts.body),id:randomUUID()};
      if(path==='job')return json(remote=fresh);
      assert.equal(path,'job/'+remote.id+'/addSearchTask');
      return json(task={...fresh,job_id:remote.id});
    }
    if(path.startsWith('jobByDmsId/'))return found(remote);
    if(path.startsWith('searchTaskByDmsId/'))return found(task);
    if(path==='job/'+remote.id+'/orders')return json({id:remote.id,supplier_orders:[]});
    assert.equal(path,'job/'+remote.id+'/cartItems');
    return json([{id:randomUUID(),job_id:remote.id,ordered_at:null,original_query:task.query,
      quantity:task.requested_quantity,product:{manufacturer_article_id:'XY12',name:'Ersatzteil'},
      offer:{currency:'CHF',supplier:{name:'Testlieferant'},purchase_price:'7.50'}}]);
  }
  const handle=createHandler({env:name=>env[name],request});
  const call=async(action,preview)=>{
    const res=await handle(new Request(server+'/functions/v1/auteon',{method:'POST',
      headers:{authorization:'Bearer demo','content-type':'application/json'},
      body:JSON.stringify({action,garage,job,kid:1,fid:1,version,preview,...(action==="push"?{vehicle:true,referenceStyle:'customer'}:{})})}));
    const result=await res.json();
    assert.equal(res.status,200,result.error);
    return result;
  };
  const {preview,queries,vehicle}=await call('status');
  assert.deepEqual(vehicle,{vin:'TESTF0CUS12345678',problem:false,reference:'A-260001',
    labels:{customer:'A-260001 · Meier · VW Golf',vehicle:'A-260001 · VW Golf'}});
  assert.deepEqual(queries,[{query:'001 77',requested_quantity:2}]);
  assert.equal(posts,0);
  const first=await call('push',preview);
  assert.equal(first.remoteId,remote.id);
  assert.equal(remote.vehicle_vin,vehicle.vin);
  assert.equal(remote.reference_name,vehicle.labels.customer);
  assert.equal(first.referenceMatch,true);
  await call('push',preview);
  const {items}=await call('pull');
  assert.equal(posts,2);
  const [match]=matchCart(items,material,{});
  assert.equal(match.change,true);
  assert.equal(match.index,0);
  assert.equal(match.blocked,false);
  assert.equal(match.p.purchase,7.50);
  assert.equal(matchCart(items,material,{'material:0':{}})[0].blocked,true);
  assert.equal(matchCart(items,[...material,{artNr:'XY12',menge:2}],{})[0].blocked,true);
  assert.deepEqual((await rpc('ah_workshop_snapshot')).data.auftraege[0].material,material);
});
