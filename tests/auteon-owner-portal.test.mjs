import test from 'node:test';
import assert from 'node:assert/strict';
import {createHandler} from '../supabase/functions/auteon/bridge.mjs';

// Alle HTTP-Antworten entstehen lokal. Nur das Anlegen eines Auftrags und einer
// Suchposition ist im simulierten DMS erlaubt. Bestellungen sind immer Testfehler.
const backend='https://crm.invalid',actor='11111111-1111-4111-8111-111111111111';
const base='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',live='live-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const otherLive='live-cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const hosts={live:'https://dms-api.auteon.io',test:'https://dms-api-dev.auteon.io'};
const input={garage:base,job:31,kid:7,fid:4,version:'2026-12-22T08:00:00Z'};
const real={portal:'live'};
const push=preview=>({...real,preview,vehicle:true,referenceStyle:'vehicle'});
const pull=preview=>({...real,preview,originalCurrency:true});
const json=(data,status=200)=>Response.json(data,{status});
const problem=status=>json({error:{status,message:'nicht-weitergeben'}},status);

function fixture(){
  const env={SUPABASE_URL:backend,SUPABASE_ANON_KEY:'mock-anon',SUPABASE_SERVICE_ROLE_KEY:'mock-service'};
  const ctx={...input,mode:'test',vin:'TESTF0CUS12345678',vinProblem:false,reference:'A-260031',
    referenceParts:{customer:'Meier',brand:'VW',model:'Golf'},
    material:[{artNr:'00123',menge:2,bestellStatus:'offen'}]};
  const stores={test:{id:'22222222-2222-4222-8222-222222222222'},live:{id:'33333333-3333-4333-8333-333333333333'}};
  const errors=[],rpc=[],external=[],writes=[],claims=new Set();
  const f={env,ctx,stores,rpc,external,writes,claims,testAccess:true};
  let portal;
  async function request(url,init){
    const req=new Request(url,init),{origin,pathname:path,search}=new URL(req.url);
    const auth=req.headers.get('authorization'),body=await req.text(),method=req.method;
    assert.equal(req.redirect,'error');
    assert.equal(search,'');
    if(origin===backend){
      if(path==='/rest/v1/rpc/ah_auteon_connection'){
        assert.equal(method,'POST');
        assert.equal(auth,'Bearer mock-service');
        assert.equal(req.headers.get('apikey'),'mock-service');
        const args=JSON.parse(body),action=args.p_action,owner=portal==='live';
        rpc.push(action);
        assert.ok((owner?['owner_state','owner_read']:['state','read']).includes(action));
        assert.deepEqual(args,{p_actor:actor,p_garage:base,p_mode:portal,p_action:action});
        if(owner&&f.denied)return problem(403);
        const read=action==='owner_read'||action==='read';
        return json({garage:owner?live:base,mode:portal,configured:true,enabled:true,
          ...(owner||f.testAccess?{ownerPortal:true}:{}),
          ...(read?{client_id:portal+'-id',client_secret:portal+'-secret'}:{}),
          ...(owner?f.ownerPatch:{}),...(action==='owner_read'?f.readPatch:{})});
      }
      assert.equal(auth,'Bearer mock-user');
      assert.equal(req.headers.get('apikey'),'mock-anon');
      if(path==='/auth/v1/user'){
        assert.equal(method,'GET');
        return json({id:actor});
      }
      assert.equal(path,'/rest/v1/rpc/ah_auteon_context');
      assert.equal(method,'POST');
      const args=JSON.parse(body);
      assert.deepEqual(args,{p_actor:actor,p_garage:base,p_job:input.job,p_claim:args.p_claim,
        ...(args.p_claim?{p_expected:ctx}:{})});
      if(args.p_claim===null)return json(ctx);
      assert.match(args.p_claim,/^[0-9a-f]{64}$/);
      const claimed=!claims.has(args.p_claim);
      claims.add(args.p_claim);
      return json({...ctx,claimed});
    }
    external.push({origin,path,method});
    assert.equal(origin,hosts[portal]);
    assert.equal(req.headers.has('apikey'),false);
    const outbound=JSON.stringify([Object.fromEntries(req.headers),url,body]);
    for(const marker of [actor,base,live,input.version,'mock-user','mock-anon','mock-service','-secret']){
      assert.ok(!outbound.includes(marker),marker);
    }
    if(path==='/oauth2/token'){
      assert.equal(method,'POST');
      assert.equal(auth,'Basic '+btoa(portal+'-id:'+portal+'-secret'));
      assert.equal(body,'grant_type=client_credentials');
      return json({access_token:portal+'-token'});
    }
    assert.equal(auth,'Bearer '+portal+'-token');
    const store=stores[portal],prefix='/v1/job/'+store.id;
    if(method==='GET'){
      assert.equal(body,'');
      if(path.startsWith('/v1/jobByDmsId/')){
        if(f.revokeAt==='job')f.denied=true;
        if(f.moveAtLookup)f.ownerPatch={garage:otherLive};
        return store.job&&path.endsWith('/'+store.job.dms_job_identifier)?json(store.job):problem(404);
      }
      if(path.startsWith('/v1/searchTaskByDmsId/')){
        if(f.revokeAt==='task')f.denied=true;
        return store.task&&path.endsWith('/'+store.task.dms_task_identifier)?json(store.task):problem(404);
      }
      if(path===prefix+'/orders'){
        if(f.revokeAt==='cart')f.denied=true;
        return json({id:store.id,dms_job_identifier:store.job.dms_job_identifier,supplier_orders:[]});
      }
      assert.equal(path,prefix+'/cartItems');
      return json([{id:'position',job_id:store.id,quantity:2,ordered_at:null,original_query:'00123',
        product:{manufacturer_article_id:'00123',name:'Filter'},
        offer:{currency:'CHF',purchase_price:9.85,supplier:{name:'Demo'}}}]);
    }
    assert.equal(method,'POST');
    const data=JSON.parse(body);
    writes.push(path);
    if(path==='/v1/job'){
      assert.equal(store.job,undefined);
      assert.equal(data.vehicle_vin,ctx.vin);
      assert.deepEqual(Object.keys(data).sort(),['dms_job_identifier','dms_vehicle_identifier','reference_name','vehicle_vin']);
      store.job={...data,id:store.id,archived_at:null};
      return json(store.job);
    }
    assert.equal(path,prefix+'/addSearchTask');
    assert.equal(store.task,undefined);
    assert.deepEqual(data,{query:'00123',requested_quantity:2,dms_task_identifier:data.dms_task_identifier});
    store.task={...data,id:'44444444-4444-4444-8444-444444444444',job_id:store.id};
    return json(store.task);
  }
  // Unerwartete Aufrufe auch dann melden, wenn der Handler eine Exception abfängt.
  const handle=createHandler({env:name=>env[name],request:async(...args)=>{
    try{return await request(...args);}catch(error){errors.push(error);throw error;}
  }});
  f.call=async(action,params={},ok=true)=>{
    portal=params.portal==='live'?'live':'test';
    const result=await handle(new Request(backend+'/functions/v1/auteon',{method:'POST',
      headers:{origin:'https://autohelfer.github.io',authorization:'Bearer mock-user','content-type':'application/json'},
      body:JSON.stringify({...input,action,...params})}));
    if(errors.length)throw errors[0];
    const raw=await result.text();
    assert.equal(result.headers.get('cache-control'),'no-store');
    assert.doesNotMatch(raw,/client_id|client_secret|mock-|nicht-weitergeben|-(?:secret|token)|live-bbbbbbbb/);
    assert.equal(result.ok,ok,action+' '+raw);
    const data=JSON.parse(raw);
    if(!ok){
      assert.deepEqual(Object.keys(data),['error']);
      assert.ok(typeof data.error==='string'&&data.error.length);
    }
    return data;
  };
  return f;
}

test('Der CRM-Testbetrieb öffnet nur nach bewusster Auswahl das echte Inhaberportal',async()=>{
  const f=fixture();
  const sandbox=await f.call('status');
  assert.equal(sandbox.ownerPortal,true);
  assert.notEqual(sandbox.portal,'live');
  const status=await f.call('status',real);
  assert.equal(status.mode,'test');
  assert.equal(status.ownerPortal,true);
  assert.equal(status.portal,'live');
  assert.equal(status.ready,true);
  assert.equal(status.vehicle.labels.vehicle,'A-260031 · VW Golf');
  assert.match(status.preview,/^[0-9a-f]{64}$/);
  assert.notEqual(sandbox.preview,status.preview);
  assert.deepEqual(f.rpc,['state','owner_state']);
  assert.equal(f.external.length,0);
  const sent=await f.call('push',push(status.preview));
  assert.equal(sent.remoteId,f.stores.live.id);
  assert.equal(sent.mode,'test');
  assert.equal(sent.portal,'live');
  assert.equal(f.stores.live.job.reference_name,status.vehicle.labels.vehicle);
  assert.ok(f.rpc.includes('owner_read'));
  assert.ok(f.rpc.filter(action=>action==='owner_state').length>=3);
  await f.call('push',push(status.preview));
  const cart=await f.call('pull',pull(status.preview));
  assert.equal(cart.remoteId,sent.remoteId);
  assert.equal(cart.mode,'test');
  assert.equal(cart.portal,'live');
  assert.equal(cart.items[0].article,'00123');
  assert.equal(f.rpc.filter(action=>action==='owner_read').length,3);
  assert.equal(f.writes.length,2);
  assert.equal(f.stores.test.job,undefined);
  const testJob=await f.call('push',{preview:sandbox.preview,vehicle:true,referenceStyle:'customer'});
  assert.equal(testJob.remoteId,f.stores.test.id);
  assert.equal(f.stores.test.job.reference_name,sandbox.vehicle.labels.customer);
  for(const key of ['dms_job_identifier','dms_vehicle_identifier']){
    assert.notEqual(f.stores.test.job[key],f.stores.live.job[key]);
  }
  assert.notEqual(f.stores.test.task.dms_task_identifier,f.stores.live.task.dms_task_identifier);
  assert.equal((await f.call('pull')).remoteId,testJob.remoteId);
  assert.equal(f.claims.size,4);
  assert.equal(f.writes.length,4);
});

test('Vorschau, Portal, Stil und Originalwährung sind verbindlich und lassen sich nicht vermischen',async()=>{
  const f=fixture(),sandbox=await f.call('status'),{preview}=await f.call('status',real);
  for(const change of [{preview:undefined},{preview:sandbox.preview},{vehicle:undefined},{referenceStyle:undefined},
    {referenceStyle:'Fremd'},{portal:undefined},{ownerPortal:true},{mode:'live'}]){
    await f.call('push',{...push(preview),...change},false);
  }
  for(const change of [{preview:undefined},{preview:sandbox.preview},{originalCurrency:undefined},
    {originalCurrency:false},{portal:undefined}])await f.call('pull',{...pull(preview),...change},false);
  for(const portal of ['https://example.invalid','LIVE',true,{}])await f.call('status',{portal},false);
  await f.call('order',real,false);
  f.ctx.referenceParts.model='Polo';
  await f.call('push',push(preview),false);
  await f.call('pull',pull(preview),false);
  assert.equal(f.external.length,0);
  assert.equal(f.claims.size,0);
});

test('Entzogene Rechte, unklare Zielgarage und fehlende Schlüssel erlauben keinen Wechsel auf einen anderen Zugang',async()=>{
  for(const patch of [{ownerPortal:false},{ownerPortal:undefined},{ownerPortal:'true'},{mode:'test'},
    {garage:base},{garage:'live-ungültig'},{garage:otherLive},{configured:false},{enabled:false},
    {client_id:undefined},{client_secret:''},{client_id:42},{client_secret:'   '},{client_secret:{}}]){
    const f=fixture(),{preview}=await f.call('status',real);
    f.readPatch=patch;
    await f.call('push',push(preview),false);
    await f.call('pull',pull(preview),false);
    assert.equal(f.external.length,0);
    assert.equal(f.claims.size,0);
  }
  const f=fixture(),{preview}=await f.call('status',real);
  f.denied=true;f.testAccess=false;
  assert.notEqual((await f.call('status')).ownerPortal,true);
  const prefix='AUTEON_TEST_'+base.toUpperCase().replaceAll('-','');
  f.env[prefix+'_ID']='unused';
  f.env[prefix+'_SECRET']='unused';
  for(const [action,params] of [['status',real],['push',push(preview)],['pull',pull(preview)]]){
    await f.call(action,params,false);
  }
  assert.equal(f.external.length,0);
  assert.equal(f.claims.size,0);
});

test('Kein Echtzugriff ohne Serverfreigabe, mit altem Datenstand oder einer zweiten hinterlegten Verbindung',async()=>{
  for(const variant of ['server','context','second','mode']){
    const f=fixture(),{preview}=await f.call('status',real);
    if(variant==='server')delete f.env.SUPABASE_SERVICE_ROLE_KEY;
    if(variant==='context')delete f.ctx.referenceParts;
    if(variant==='second'){
      const key='AUTEON_LIVE_'+live.slice(5).toUpperCase().replaceAll('-','');
      f.env[key+'_ID']='unused';
      f.env[key+'_SECRET']='unused';
      f.env[key+'_VERIFIED']='yes';
    }
    if(variant==='mode')f.ctx.mode='live';
    await f.call('push',push(preview),false);
    await f.call('pull',pull(preview),false);
    assert.equal(f.external.length,0);
    assert.equal(f.claims.size,0);
  }
});

test('Der Inhaber kann den Kundennamen bestätigen. Ein Wechsel der Zielgarage vor dem Schreiben sperrt die Übergabe',async()=>{
  for(const move of [false,true]){
    const f=fixture(),{preview}=await f.call('status',real);
    f.moveAtLookup=move;
    await f.call('push',{...push(preview),referenceStyle:'customer'},!move);
    if(move)assert.equal(f.writes.length,0);
    else assert.equal(f.stores.live.job.reference_name,'A-260031 · Meier · VW Golf');
  }
});

test('Wegfall der Inhaberfreigabe vor Auftrag, Suchposition oder Rückgabe sperrt den jeweiligen Schritt',async()=>{
  for(const point of ['job','task','cart']){
    const f=fixture(),{preview}=await f.call('status',real);
    if(point==='cart')await f.call('push',push(preview));
    f.revokeAt=point;
    if(point==='cart')await f.call('pull',pull(preview),false);
    else await f.call('push',push(preview),false);
    assert.equal(f.writes.length,{job:0,task:1,cart:2}[point]);
    assert.equal(f.rpc.at(-1),'owner_state');
  }
});
