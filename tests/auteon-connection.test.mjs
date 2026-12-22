import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHandler} from '../supabase/functions/auteon/bridge.mjs';

// Lokale Antworten für den gesamten Verbindungsaufbau. Der echte HTTP-Client
// wird nie aufgerufen. Die Datenbankrechte werden separat mit PGlite geprüft.
const actor='11111111-1111-4111-8111-111111111111';
const base='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const live='live-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const job={job:4,kid:9,fid:8,version:'2026-12-12'};
const setup={garage:base,action:'connection',mode:'test'};
const pair={client_id:'fake-id',client_secret:'fake-secret+:'};
const connect={...setup,action:'connect',...pair};
const json=(data,status=200)=>Response.json(data,{status});
const problem=status=>json({error:{status,message:'private-detail'}},status);

function fixture(mode='test'){
  const target=mode==='live'?live:base;
  const backend='https://project.invalid';
  const vendor=mode==='live'?'https://dms-api.auteon.io':'https://dms-api-dev.auteon.io';
  const env={SUPABASE_URL:backend,SUPABASE_ANON_KEY:'fake-anon',SUPABASE_SERVICE_ROLE_KEY:'fake-service'};
  const context={mode,garage:target,...job,material:[]};
  const state={mode,garage:target,enabled:false,configured:false};
  const calls=[],errors=[];
  const f={env,calls,state};
  async function request(url,init){
    const req=new Request(url,init),{origin,pathname,search}=new URL(req.url);
    const body=await req.text(),headers=req.headers,auth=headers.get('authorization');
    assert.equal(req.redirect,'error');
    assert.equal(search,'');
    if(origin===backend){
      if(pathname==='/rest/v1/rpc/ah_auteon_connection'){
        assert.equal(req.method,'POST');
        assert.equal(headers.get('apikey'),'fake-service');
        assert.equal(auth,'Bearer fake-service');
        const args=JSON.parse(body),action=args.p_action;
        calls.push(action);
        assert.ok(['status','save','state','read'].includes(action));
        assert.deepEqual(args,{p_actor:actor,p_garage:['state','read'].includes(action)?target:base,
          p_mode:mode,p_action:action,...(action==='save'?{p_client_id:pair.client_id,p_client_secret:pair.client_secret}:{})});
        if(f.denied)return problem(403);
        if(action==='save'){
          if(f.conflict)return problem(409);
          assert.equal(state.configured,false);
          Object.assign(state,{configured:true,enabled:mode==='test'});
        }
        return json({...state,...(action==='read'&&state.enabled&&!f.noSecret?pair:{}),...f.patch});
      }
      assert.equal(headers.get('apikey'),'fake-anon');
      assert.equal(auth,'Bearer fake-user');
      if(pathname==='/auth/v1/user'){
        calls.push('auth');
        assert.equal(req.method,'GET');
        assert.equal(body,'');
        return f.expired?problem(401):json({id:actor});
      }
      assert.equal(pathname,'/rest/v1/rpc/ah_auteon_context');
      calls.push('context');
      assert.deepEqual(JSON.parse(body),{p_actor:actor,p_garage:target,p_job:job.job,p_claim:null});
      return json(context);
    }
    assert.equal(origin,vendor);
    assert.ok(!headers.has('apikey'));
    const external=JSON.stringify([Object.fromEntries(headers),url,body]);
    for(const marker of [actor,base,live,'fake-user','fake-anon','fake-service',pair.client_secret,job.version]){
      assert.ok(!external.includes(marker),marker);
    }
    if(pathname==='/oauth2/token'){
      calls.push('token');
      assert.equal(req.method,'POST');
      assert.equal(auth,'Basic '+btoa('fake-id:fake-secret%2B%3A'));
      assert.equal(body,'grant_type=client_credentials');
      return f.token?.()??json({access_token:'fake-token',token_type:'Bearer'});
    }
    calls.push('lookup');
    assert.equal(req.method,'GET');
    assert.equal(auth,'Bearer fake-token');
    assert.equal(body,'');
    assert.match(pathname,/^\/v1\/jobByDmsId\/ah-[a-f0-9]{28}$/);
    return f.lookup?.()??problem(404);
  }
  // Auch wenn der Handler unerwartete Fehler abfängt, bleiben sie Testfehler.
  const handle=createHandler({env:name=>env[name],request:async(...args)=>{
    try{return await request(...args);}catch(err){errors.push(err);throw err;}
  }});
  f.call=async(payload,status=200)=>{
    const result=await handle(new Request(backend+'/functions/v1/auteon',{method:'POST',
      headers:{origin:'https://autohelfer.github.io',authorization:'Bearer fake-user','content-type':'application/json'},
      body:JSON.stringify(payload)}));
    if(errors.length)throw errors[0];
    const raw=await result.text();
    assert.equal(result.status,status,raw);
    assert.equal(result.headers.get('cache-control'),'no-store');
    assert.doesNotMatch(raw+JSON.stringify(Object.fromEntries(result.headers)),/fake-|private-detail|client_(secret|id)|access_token|Basic |Bearer /i);
    return JSON.parse(raw);
  };
  return f;
}

test('Einrichten nur nach Anmeldung und Inhaberprüfung, keine Anbieterkontakte bei Ablehnung',async()=>{
  for(const request of [setup,connect]){
    const f=fixture();
    f.expired=true;
    assert.deepEqual(await f.call(request,401),{error:'auth'});
    assert.deepEqual(f.calls,['auth']);
    f.expired=false;f.denied=true;
    assert.deepEqual(await f.call(request,403),{error:'forbidden'});
    assert.deepEqual(f.calls,['auth','auth','status']);
  }
  const f=fixture();
  delete f.env.SUPABASE_SERVICE_ROLE_KEY;
  assert.deepEqual(await f.call(connect,503),{error:'storage'});
  assert.deepEqual(f.calls,['auth']);
});

test('Nur genau definierte Anfragen und Zugangsfelder für den gewählten Bereich zulassen',async()=>{
  const f=fixture();
  for(const fields of [{mode:'standard'},{mode:'production'},{mode:undefined},{garage:''},{p_actor:actor},
    {enabled:true},{job:1},{endpoint:'https://example.invalid/'},{action:'connection'},{action:'read'},
    {client_id:' '},{client_id:'x'.repeat(513)},{client_secret:null},{client_secret:'a\nb'},
    {client_secret:'é'.repeat(1025)},{client_secret:{secret:'x'}}]){
    assert.deepEqual(await f.call({...connect,...fields},400),{error:'input'});
  }
  assert.deepEqual(f.calls,[]);
});

test('Testverbindung und vorbereitete Echtverbindung werden strikt getrennt und nie überschrieben',async()=>{
  for(const mode of ['test','live']){
    const f=fixture(mode),enabled=mode==='test';
    assert.deepEqual(await f.call({...setup,mode}),{mode,configured:false,enabled:false});
    assert.deepEqual(f.calls,['auth','status']);
    assert.deepEqual(await f.call({...connect,mode}),{mode,configured:true,enabled});
    assert.deepEqual(f.calls.slice(2),['auth','status','token','lookup','save']);
    assert.deepEqual(await f.call({...setup,mode}),{mode,configured:true,enabled});
    assert.deepEqual(await f.call({...connect,mode},409),{error:'configured'});
    assert.deepEqual(f.calls.slice(7),['auth','status','auth','status']);
  }
  const f=fixture();
  f.conflict=true;
  assert.deepEqual(await f.call(connect,409),{error:'configured'});
  assert.deepEqual(f.calls,['auth','status','token','lookup','save']);
});

test('Bestehende Umgebungsschlüssel haben Vorrang vor einer Neueinrichtung',async()=>{
  const f=fixture();
  const prefix='AUTEON_TEST_'+base.toUpperCase().replaceAll('-','');
  f.env[prefix+'_ID']='fake-env';
  f.env[prefix+'_SECRET']='fake-env-key';
  assert.deepEqual(await f.call(setup),{mode:'test',configured:true,enabled:true});
  assert.deepEqual(await f.call(connect,409),{error:'configured'});
  assert.deepEqual(f.calls,['auth','status','auth','status']);
});

test('Ein vorbereiteter Live-Schlüssel darf nicht durch eine zweite Konfiguration verdeckt werden',async()=>{
  const f=fixture('live');
  const prefix='AUTEON_LIVE_'+live.slice(5).toUpperCase().replaceAll('-','');
  f.env[prefix+'_ID']='fake-env';
  f.env[prefix+'_SECRET']='fake-env-key';
  assert.deepEqual(await f.call({...setup,mode:'live'}),{configured:true,enabled:false,mode:'live'});
  assert.deepEqual(await f.call({...connect,mode:'live'},409),{error:'configured'});
  assert.deepEqual(f.calls,['auth','status','auth','status']);
});

test('Abweichende Zielgarage, Betriebsart oder ungültige Zustände verhindern OAuth',async()=>{
  for(const patch of [{mode:'live'},{garage:actor},{garage:live},{enabled:true},{configured:'false'}]){
    const f=fixture();
    f.patch=patch;
    assert.deepEqual(await f.call(connect,409),{error:'mismatch'});
    assert.deepEqual(f.calls,['auth','status']);
  }
});

test('OAuth- und Prüfantworten müssen vor dem Speichern eindeutig sein',async()=>{
  for(const token of [()=>problem(401),()=>json({}),()=>json({access_token:'bad value'}),
    ()=>json({access_token:'fake-token',token_type:'Basic'})]){
    const f=fixture();
    f.token=token;
    assert.deepEqual(await f.call(connect,502),{error:'credentials'});
    assert.deepEqual(f.calls,['auth','status','token']);
  }
  for(const lookup of [()=>problem(403),()=>json({id:actor}),()=>json({error:{status:400,message:'private-detail'}},404),
    ()=>json({error:{status:404}},404),()=>new Response('<html>private-detail</html>',{status:404})]){
    const f=fixture();
    f.lookup=lookup;
    assert.ok(['probe','format'].includes((await f.call(connect,502)).error));
    assert.deepEqual(f.calls,['auth','status','token','lookup']);
    assert.equal(f.state.configured,false);
  }
});

test('Status liest nur Metadaten, Abruf verwendet ausschliesslich freigegebene Zugangsdaten',async()=>{
  for(const mode of ['test','live']){
    const f=fixture(mode),garage=f.state.garage;
    Object.assign(f.state,{configured:true,enabled:mode==='test'});
    const status=await f.call({...job,garage,action:'status'});
    assert.equal(status.ready,mode==='test');
    assert.deepEqual(f.calls,['auth','context','state']);
    if(mode==='live'){
      assert.deepEqual(await f.call({...job,garage,action:'pull'},403),{error:'disabled'});
      assert.deepEqual(f.calls.slice(3),['auth','context','read']);
      f.state.enabled=true;
    }
    f.noSecret=true;
    assert.deepEqual(await f.call({...job,garage,action:'pull'},503),{error:'storage'});
    assert.deepEqual(f.calls.slice(-3),['auth','context','read']);
    f.noSecret=false;
    assert.deepEqual(await f.call({...job,garage,action:'pull'},404),{error:'missing'});
    assert.deepEqual(f.calls.slice(-5),['auth','context','read','token','lookup']);
  }
});

test('Ein generischer HTTP-404 löst keine Reservierung und keinen Auftrag aus',async()=>{
  const f=fixture();
  Object.assign(f.state,{configured:true,enabled:true});
  const {preview}=await f.call({...job,garage:base,action:'status'});
  f.lookup=()=>new Response('Not found',{status:404});
  assert.deepEqual(await f.call({...job,garage:base,action:'push',preview},502),{error:'format'});
  assert.deepEqual(f.calls.slice(3),['auth','context','read','token','lookup']);
});
