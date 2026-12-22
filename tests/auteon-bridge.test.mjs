import test from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createHandler} from '../supabase/functions/auteon/bridge.mjs';

// Nur lokale Antworten. Jede nicht vorgesehene URL, Bestellung oder Weiterleitung
// ist ein Testfehler, selbst wenn der Handler den Netzwerkfehler abfängt.
const origin='https://autohelfer.github.io', supabase='https://crm.invalid';
const actor='d0000000-1111-4222-8333-444444444444', base='ace00001-2222-4333-8444-555555555555';
const remote='dc000002-2222-4333-8444-555555555555', task='ea000003-2222-4333-8444-555555555555';
const prefix='/v1/job/'+remote;
const input={job:31,kid:7,fid:4,version:'2026-12-22T00:00:00.000Z'};
const queries=[{query:'00123',requested_quantity:2}];
const json=(data,status=200)=>Response.json(data,{status});
const failure=status=>json({error:{status,message:'Vertraulich'}},status);

function fixture(mode='test'){
  const live=mode==='live', garage=(live?'live-':'')+base;
  const domain=live?'https://dms-api.auteon.io':'https://dms-api-dev.auteon.io';
  const key='AUTEON_'+mode.toUpperCase()+'_'+base.replaceAll('-','').toUpperCase();
  const env={SUPABASE_URL:supabase,SUPABASE_ANON_KEY:'anon-example',
    [key+'_ID']:'test-id',[key+'_SECRET']:'test-secret',[key+'_VERIFIED']:'yes'};
  const context={garage,mode,...input,material:[
    {artNr:'00123',menge:2,bestellStatus:'offen'},
    {artNr:'A97',menge:3,bestellStatus:'bestellt'},
    {artNr:'A98',menge:1,bestellStatus:'check'}, {menge:1}
  ]};
  const claims=new Set(), calls=[], writes=[], errors=[];
  const f={context,garage,env,key,claims,calls,writes,
    cart:[{id:'line',job_id:remote,ordered_at:null,quantity:2,original_query:'00123',
      product:{manufacturer_article_id:'X456',brand_name:'Marke',name:'Filter'},
      offer:{supplier:{name:'Händler',address:'Vertraulich'},currency:'CHF',purchase_price:8.25}}],
    orders:{id:remote,supplier_orders:[]}};
  async function request(url,init){
    const req=new Request(url,init), {origin:host,pathname:path,search}=new URL(req.url);
    const auth=req.headers.get('authorization'), method=req.method;
    const body=await req.text();
    calls.push({host,path,method,body});
    assert.equal(search,'');
    if(host===supabase){
      assert.equal(auth,'Bearer crm-session');
      assert.equal(req.headers.get('apikey'),'anon-example');
      if(path==='/auth/v1/user'){
        assert.equal(method,'GET');
        return f.unauthorized?failure(401):json({id:actor,email:'Vertraulich'});
      }
      assert.equal(path,'/rest/v1/rpc/ah_auteon_context');
      assert.equal(method,'POST');
      const args=JSON.parse(body);
      assert.equal(args.p_actor,actor);
      assert.equal(args.p_job,input.job);
      assert.equal(args.p_garage,garage);
      if(f.denied)return failure(403);
      if(args.p_claim==null){
        assert.equal(args.p_expected,undefined);
        return json(context);
      }
      assert.deepEqual(args.p_expected,context);
      if(f.atClaim)return failure(409);
      assert.match(args.p_claim,/^[0-9a-f]{64}$/);
      const claimed=!claims.has(args.p_claim);
      claims.add(args.p_claim);
      return json({...context,claimed});
    }
    assert.equal(host,domain);
    assert.equal(req.redirect,'error');
    assert.equal(req.headers.has('apikey'),false);
    if(path==='/oauth2/token'){
      assert.equal(method,'POST');
      assert.equal(new URLSearchParams(body).get('grant_type'),'client_credentials');
      assert.equal(auth,'Basic '+btoa('test-id:test-secret'));
      return f.tokenError?failure(401):json({access_token:'api-session',token_type:'Bearer',expires_in:600});
    }
    assert.equal(auth,'Bearer api-session');
    for(const value of [garage,actor,input.version,'Vertraulich','crm-session','test-secret','A97','A98']){
      assert.ok(!(body+path).includes(value));
    }
    if(method==='GET'){
      if(path.startsWith('/v1/jobByDmsId/')){
        if(f.lookupError)return failure(f.lookupError);
        return f.job&&path.endsWith('/'+f.job.dms_job_identifier)?json({...f.job,...f.jobPatch}):failure(404);
      }
      if(path.startsWith('/v1/searchTaskByDmsId/')){
        return f.task&&path.endsWith('/'+f.task.dms_task_identifier)?json({...f.task,...f.taskPatch}):failure(404);
      }
      if(path===prefix+'/cartItems')return json(f.cart);
      if(path===prefix+'/orders'){
        Object.assign(f.context,f.afterOrders);
        return json(f.orders);
      }
    }
    assert.equal(method,'POST');
    const data=JSON.parse(body);
    writes.push(path);
    if(path==='/v1/job'){
      assert.deepEqual(Object.keys(data).sort(),['dms_job_identifier','dms_vehicle_identifier','reference_name',
        ...(context.vin?['vehicle_vin']:[])]);
      assert.ok(data.dms_job_identifier&&data.dms_vehicle_identifier&&data.reference_name);
      if(f.abandon===path)return failure(503);
      f.job={...data,id:remote,archived_at:null};
      return f.uncertain?failure(503):json(f.job,201);
    }
    assert.equal(path,prefix+'/addSearchTask');
    assert.ok(data.dms_task_identifier);
    assert.deepEqual(data,{...queries[0],dms_task_identifier:data.dms_task_identifier});
    if(f.abandon===path)return failure(503);
    f.task={...data,id:task,job_id:remote};
    return json(f.task,201);
  }
  const handle=createHandler({env:name=>env[name],request:async(...args)=>{
    try{return await request(...args);}catch(error){errors.push(error);throw error;}
  }});
  f.call=async(action,changes={},headers={})=>{
    const preview=createHash('sha256').update(JSON.stringify([
      mode,garage,input.job,input.kid,input.fid,changes.version??input.version,f.previewQueries||queries
    ])).digest('hex');
    const req=new Request(supabase+'/functions/v1/auteon',{method:'POST',
      headers:{origin,authorization:'Bearer crm-session','content-type':'application/json',...headers},
      body:JSON.stringify({garage,...input,action,...(action==='push'?{preview}:{}),...changes})});
    const response=await handle(req);
    if(errors.length)throw errors[0];
    const raw=await response.text();
    assert.doesNotMatch(raw,/crm-session|api-session|test-secret|test-id|Vertraulich/);
    const data=JSON.parse(raw);
    if(response.ok){
      assert.equal(response.headers.get('access-control-allow-origin'),origin);
      assert.match(response.headers.get('cache-control'),/no-store/);
    }else{
      assert.ok(data.error);
      assert.equal(data.items,undefined);
    }
    return {ok:response.ok,data};
  };
  f.external=()=>calls.filter(c=>c.host!==supabase);
  return f;
}

test('Status prüft lokal die Berechtigung und verrät keine Schlüssel',async()=>{
  const f=fixture();
  const {ok,data}=await f.call('status');
  assert.ok(ok);
  assert.equal(data.ready,true);
  assert.equal(data.mode,'test');
  assert.equal(data.job,input.job);
  assert.deepEqual(data.queries,queries);
  assert.equal(f.external().length,0);
  assert.equal(f.claims.size,0);
});

test('Nur die angezeigten Artikel und Mengen verlassen die Garage',async()=>{
  const f=fixture();
  const {preview}=(await f.call('status')).data;
  assert.match(preview,/^[0-9a-f]{64}$/);
  f.context.material[0].menge=4;
  for(const value of [undefined,'f'.repeat(64),preview]){
    assert.equal((await f.call('push',{preview:value})).data.error,'stale');
  }
  assert.equal(f.external().length,0);
  assert.equal(f.claims.size,0);
});

test('Ein fehlender Testschlüssel oder fehlende Freigabe sperrt externe Aufrufe',async()=>{
  for(const mode of ['test','live','standard']){
    const f=fixture(mode);
    if(mode==='test'){
      delete f.env[f.key+'_SECRET'];
      for(const suffix of ['ID','SECRET','VERIFIED'])f.env[f.key.replace('TEST','LIVE')+'_'+suffix]='yes';
    }
    if(mode==='live')delete f.env[f.key+'_VERIFIED'];
    assert.notEqual((await f.call('status')).data.ready,true);
    for(const action of ['push','pull'])assert.equal((await f.call(action)).ok,false);
    assert.equal(f.external().length,0);
    assert.equal(f.claims.size,0);
  }
});

test('Fremde Website, unbekannte Aktion, zusätzliche Daten und ungültige Sitzungen gesperrt',async()=>{
  const f=fixture();
  for(const [action,changes,headers] of [
    ['push',{}, {origin:'https://fremd.invalid'}], ['push',{}, {authorization:''}], ['order',{}],
    ['push',{material:[]}], ['push',{mode:'live'}], ['push',{job:-1}], ['push',{fid:'4'}]
  ])assert.equal((await f.call(action,changes,headers)).ok,false);
  f.unauthorized=true;
  assert.equal((await f.call('push')).ok,false);
  f.unauthorized=false;
  f.denied=true;
  assert.equal((await f.call('pull')).ok,false);
  assert.equal(f.external().length,0);
});

test('Falsche Garage oder veralteter Auftrag blockiert jede Übertragung',async()=>{
  for(const patch of [{garage:actor},{job:32},{kid:8},{fid:5},{version:'neu'}]){
    const f=fixture();
    Object.assign(f.context,patch);
    assert.equal((await f.call('push')).ok,false);
    assert.equal(f.external().length,0);
  }
  for(const atClaim of [{version:'neu'},{material:[]}]){
    const f=fixture();
    f.atClaim=atClaim;
    assert.equal((await f.call('push')).ok,false);
    assert.deepEqual(f.writes,[]);
    assert.equal(f.claims.size,0);
    f.atClaim=null;
    assert.ok((await f.call('push')).ok);
  }
});

test('Leerer Serviceauftrag wird nur einmal angelegt, der Warenkorb bleibt leer',async()=>{
  const f=fixture();
  f.context.material=[];f.cart=[];f.previewQueries=[];
  const status=await f.call('status');
  assert.deepEqual(status.data.queries,[]);
  assert.equal(f.external().length,0);
  const missing=await f.call('pull');
  assert.equal(missing.data.error,'missing');
  assert.deepEqual(f.writes,[]);
  for(let i=0;i<2;i++){
    const created=await f.call('push',{preview:status.data.preview});
    assert.equal(created.data.remoteId,remote);
    assert.deepEqual(created.data.queries,[]);
    const cart=await f.call('pull');
    assert.deepEqual(cart.data.items,[]);
    assert.equal(cart.data.remoteId,remote);
  }
  assert.deepEqual(f.writes,['/v1/job']);
  assert.equal(f.claims.size,1);
});

test('Je Umgebung einmal Auftrag und Suchaufgabe, Wiederholung bleibt lesend',async()=>{
  const identifiers=[];
  for(const mode of ['test','live']){
    const f=fixture(mode);
    for(const version of [input.version,'2026-12-22T11:12:00.000Z']){
      f.context.version=version;
      const {ok,data}=await f.call('push',{version});
      assert.ok(ok,JSON.stringify(data));
      assert.equal(data.mode,mode);
      assert.equal(data.remoteId,remote);
      assert.deepEqual(data.queries,queries);
      assert.deepEqual(f.writes,['/v1/job',prefix+'/addSearchTask']);
      assert.equal(f.claims.size,2);
    }
    identifiers.push(f.job.dms_job_identifier);
  }
  assert.notEqual(identifiers[0],identifiers[1]);
});

test('Ungewisse Antworten lösen auch bei erneuter Übergabe keinen zweiten Schreibversuch aus',async()=>{
  for(const path of ['/v1/job',prefix+'/addSearchTask']){
    const f=fixture();
    f.abandon=path;
    assert.equal((await f.call('push')).ok,false);
    f.abandon=null;
    assert.equal((await f.call('push')).ok,false);
    assert.equal(f.writes.filter(x=>x===path).length,1);
  }
});

test('Abgelehnte Anmeldung oder fehlgeschlagene Suche gilt nie als fehlender Auftrag',async()=>{
  for(const fault of [{tokenError:true},{lookupError:401},{lookupError:503}]){
    const f=Object.assign(fixture(),fault);
    assert.equal((await f.call('push')).ok,false);
    assert.equal(f.writes.length,0);
    assert.equal(f.claims.size,0);
  }
});

test('Widersprüche bei Auftrag und Suchaufgabe blockieren den Abgleich',async()=>{
  const f=fixture();
  assert.ok((await f.call('push')).ok);
  for(const patch of [{id:'kein-auftrag'},{dms_job_identifier:'fremd'},{dms_vehicle_identifier:'fremd'}]){
    f.jobPatch=patch;
    assert.equal((await f.call('pull')).ok,false);
  }
  f.jobPatch=null;
  for(const patch of [{job_id:task},{dms_task_identifier:'fremd'},{query:'XX'},{requested_quantity:9}]){
    f.taskPatch=patch;
    assert.equal((await f.call('push')).ok,false);
  }
  assert.equal(f.writes.length,2);
});

test('Abruf legt nichts an. Archivierter Auftrag bleibt lesbar. Fremde Positionen blockiert',async()=>{
  const f=fixture();
  assert.equal((await f.call('pull')).ok,false);
  assert.equal(f.writes.length,0);
  assert.ok((await f.call('push')).ok);
  f.job.archived_at='2026-12-22T10:25:37Z';
  assert.equal((await f.call('push')).data.error,'archived');
  const {ok,data}=await f.call('pull');
  assert.ok(ok);
  assert.equal(data.remoteId,remote);
  assert.equal(data.items.length,1);
  const [item]=data.items;
  assert.equal(item.article,'X456');
  assert.equal(item.state,'open');
  assert.equal(item.purchase,8.25);
  assert.equal(item.supplier,'Händler');
  f.cart[0].job_id=task;
  assert.equal((await f.call('pull')).ok,false);
  assert.equal(f.writes.length,2);
});

test('Nur eindeutige Nummern und ganze Mengen, keine VIN, keine freien Texte',async()=>{
  const f=fixture();
  f.context.material.push(
    ...['TEST','TEST@123','WVWZZZ1KZ6W000001','WVW ZZZ1KZ6W000001','ba 23','BA23','00199'].map(artNr=>({artNr,menge:1})),
    {artNr:'00199',menge:1,bestellStatus:'bestellt'},
    {artNr:'Q9'},...[0,-1,1.5,10000,'1e1'].map((menge,i)=>({artNr:'Q'+i,menge})));
  const {ok,data}=await f.call('push');
  assert.ok(ok);
  assert.deepEqual(data.queries,queries);
  assert.equal(data.omitted,f.context.material.length-1);
  assert.equal(f.writes.length,2);
  f.context.material=[{artNr:'0007',menge:'9999'}];
  assert.deepEqual((await f.call('status')).data.queries,[{query:'0007',requested_quantity:9999}]);
});

test('Über 20 Nummern wird vor der ersten externen Anfrage gestoppt',async()=>{
  const f=fixture();
  f.context.material=Array.from({length:21},(_,i)=>({artNr:'A'+i,menge:1}));
  f.previewQueries=(await f.call('status')).data.queries;
  assert.equal((await f.call('push')).data.error,'limit');
  assert.equal(f.external().length,0);
  assert.equal(f.claims.size,0);
});

test('Gleichzeitige Anfragen und Mengenänderung erzeugen keine zweite Position',async()=>{
  const f=fixture();
  const replies=await Promise.all(Array.from({length:4},()=>f.call('push')));
  assert.ok(replies.some(r=>r.ok));
  assert.ok(replies.every(r=>r.ok||r.data.error==='uncertain'));
  f.context.material[0].menge=3;
  f.previewQueries=(await f.call('status')).data.queries;
  assert.equal((await f.call('push')).ok,false);
  assert.deepEqual(f.writes,['/v1/job',prefix+'/addSearchTask']);
  assert.equal(f.claims.size,2);
});

test('Unklarer POST wird durch Rücklesen bestätigt. Versionswechsel beim Abruf verwirft die Auswahl',async()=>{
  const f=fixture();
  f.uncertain=true;
  assert.ok((await f.call('push')).ok);
  assert.equal(f.writes.length,2);
  f.afterOrders={version:'neuer Auftrag'};
  const {ok,data}=await f.call('pull');
  assert.equal(ok,false);
  assert.equal(data.error,'stale');
  assert.equal(data.items,undefined);
});

const sampleVin='TESTF0CUS12345678';
function withVehicle(vin=sampleVin,vinProblem=false){
  const f=fixture();
  Object.assign(f.context,{vin,vinProblem,reference:'A-260031'});
  return f;
}

const labels={customer:'A-260031 · Meier · VW Golf',vehicle:'A-260031 · VW Golf'};
function withReferenceParts(mode){
  const f=fixture(mode);
  Object.assign(f.context,{vin:sampleVin,vinProblem:false,reference:'A-260031',
    referenceParts:{customer:'Meier',brand:'VW',model:'Golf'}});
  return f;
}

test('Aufschrift bleibt kompakt, ohne doppelte Marke, Steuerzeichen, Kontaktdaten oder VIN',async()=>{
  for(const [parts,withName,without] of [
    [{customer:"  D’Amico   & Fils SA ",brand:'Škoda',model:'ŠKODA Octavia 2.0'},' · D’Amico & Fils SA · Škoda Octavia 2.0',' · Škoda Octavia 2.0'],
    [{customer:'Müller-Meier',brand:'Ford',model:'Ford'},' · Müller-Meier · Ford',' · Ford'],
    [{customer:'',brand:'',model:''},'',''],
    [{customer:'123456789',brand:'',model:'Corsa-e'},' · Corsa-e',' · Corsa-e'],
    [{customer:'Bär',brand:'',model:''},' · Bär',''],
    ...['079 123 45 67','a@b.ch','www.garage.ch','client\nAdresse','x\u202ex',sampleVin,'<admin>','+formel'].map(
      customer=>[{customer,brand:'VW',model:sampleVin},' · VW',' · VW'])
  ]){
    const f=withReferenceParts('test');f.context.referenceParts=parts;
    const {vehicle}=(await f.call('status')).data;
    assert.deepEqual(vehicle.labels,{customer:'A-260031'+withName,vehicle:'A-260031'+without});
    assert.equal(f.external().length,0);
  }
  const f=withReferenceParts('live');
  f.context.referenceParts={customer:'Für '.repeat(48),brand:'Mercedes-Benz',model:'Sprinter '.repeat(25)};
  const {vehicle}=(await f.call('status')).data;
  for(const label of Object.values(vehicle.labels)){
    assert.match(label,/^A-260031 · .*Mercedes-Benz Sprinter/);
    assert.ok(Array.from(label).length<=80);
  }
});

test('Die gewählte Auftragsbezeichnung verlässt die Garage erst nach bestätigter Vorschau',async()=>{
  for(const mode of ['test','live'])for(const referenceStyle of ['customer','vehicle']){
    const f=withReferenceParts(mode);
    const {preview,vehicle}=(await f.call('status')).data;
    assert.deepEqual(vehicle,{vin:sampleVin,problem:false,reference:'A-260031',labels});
    assert.equal(f.external().length,0);
    const {ok,data}=await f.call('push',{preview,vehicle:true,referenceStyle});
    assert.ok(ok);
    assert.equal(f.job.reference_name,labels[referenceStyle]);
    assert.equal(f.job.vehicle_vin,sampleVin);
    assert.equal(data.referenceMatch,true);
    const pulled=await f.call('pull');
    assert.ok(pulled.ok);
    assert.equal(pulled.data.referenceMatch,referenceStyle==='customer');
    assert.deepEqual(f.writes,['/v1/job',prefix+'/addSearchTask']);
    for(const call of f.external()){
      assert.doesNotMatch(decodeURIComponent(call.path),/Meier|Golf|A-260031|TESTF0CUS/);
      if(referenceStyle==='vehicle'||call.path!=='/v1/job')assert.doesNotMatch(call.body,/Meier/);
    }
  }
});

test('Ältere Clients senden nur die Nummer und ältere Kontexte bleiben ohne Namensabgleich',async()=>{
  for(const mode of ['test','live'])for(const parts of [true,false]){
    const f=withReferenceParts(mode);
    if(!parts)delete f.context.referenceParts;
    const {preview,vehicle}=(await f.call('status')).data;
    assert.deepEqual(vehicle.labels,parts?labels:undefined);
    const sent=await f.call('push',{preview,vehicle:true});
    assert.ok(sent.ok);
    assert.equal(f.job.reference_name,'A-260031');
    const pulled=await f.call('pull');
    assert.ok(pulled.ok);
    assert.equal(pulled.data.referenceMatch,parts?false:undefined);
    if(!parts)assert.equal(sent.data.referenceMatch,undefined);
    for(const call of f.external())assert.doesNotMatch(call.body,/Meier|Golf/);
  }
});

test('Auswahl nur beim bestätigten Senden, keine freien Bezeichnungen oder vom Client gelieferten Namensdaten',async()=>{
  const f=withReferenceParts('test'),{preview}=(await f.call('status')).data;
  const approved={preview,vehicle:true,referenceStyle:'customer'};
  for(const action of ['status','pull']){
    assert.equal((await f.call(action,{referenceStyle:'vehicle'})).ok,false);
  }
  for(const referenceStyle of ['Meier','CUSTOMER','constructor',null,true,['customer'],{}]){
    assert.equal((await f.call('push',{...approved,referenceStyle})).ok,false);
  }
  for(const changes of [
    {vehicle:undefined},{vehicle:false},{preview:undefined},{preview:'0'.repeat(64)},
    {reference:'Fremd'},{reference_name:'Fremd'},{labels},{referenceParts:{customer:'Fremd'}}
  ])assert.equal((await f.call('push',{...approved,...changes})).ok,false);
  assert.equal(f.external().length,0);
  assert.equal(f.claims.size,0);
});

test('Geänderte Kunden- und Fahrzeugangaben machen die alte Vorschau ungültig',async()=>{
  for(const mode of ['test','live'])for(const field of ['customer','brand','model']){
    const f=withReferenceParts(mode),{preview}=(await f.call('status')).data;
    f.context.referenceParts[field]='Anders';
    const sent=await f.call('push',{preview,vehicle:true,referenceStyle:'customer'});
    assert.equal(sent.data.error,'stale');
    assert.equal(f.external().length,0);
    assert.equal(f.claims.size,0);
  }
});

test('Bestehende Bezeichnung nur abgleichen, nie spiegeln, überschreiben oder neuen Auftrag anlegen',async()=>{
  for(const mode of ['test','live']){
    const f=withReferenceParts(mode),{preview}=(await f.call('status')).data;
    const params={preview,vehicle:true,referenceStyle:'customer'};
    assert.ok((await f.call('push',params)).ok);
    const prior=structuredClone(f.job);
    assert.equal((await f.call('push',{...params,referenceStyle:'vehicle'})).data.referenceMatch,false);
    for(const reference_name of ['Vertraulich',null]){
      f.jobPatch={reference_name};
      for(const reply of [await f.call('push',params),await f.call('pull')]){
        assert.ok(reply.ok);
        assert.equal(reply.data.referenceMatch,false);
        assert.equal(reply.data.remoteId,remote);
      }
    }
    assert.deepEqual(f.job,prior);
    assert.deepEqual(f.writes,['/v1/job',prefix+'/addSearchTask']);
    f.afterOrders={referenceParts:{...f.context.referenceParts,model:'Polo'}};
    assert.equal((await f.call('pull')).data.error,'stale');
  }
});

test('Fahrzeug und Referenz erst nach Vorschau und Bestätigung, nie im Link, keine Dubletten',async()=>{
  for(const vin of [sampleVin,'']){
    const f=withVehicle(vin);
    f.context.material=[];f.cart=[];
    const {preview,vehicle}=(await f.call('status')).data;
    assert.deepEqual(vehicle,{vin,problem:false,reference:'A-260031'});
    for(const params of [{preview},{preview,vehicle:vin},{preview,vin},{preview,vehicle:true,reference:'Test'}]){
      assert.equal((await f.call('push',params)).ok,false);
    }
    assert.equal(f.external().length,0);
    for(let i=0;i<2;i++)assert.ok((await f.call('push',{preview,vehicle:true})).ok);
    assert.equal(f.job.reference_name,'A-260031');
    assert.equal(f.job.vehicle_vin,vin||undefined);
    assert.deepEqual(f.writes,['/v1/job']);
    assert.ok((await f.call('pull')).ok);
    assert.ok(f.external().every(c=>!c.path.includes(sampleVin)&&!c.path.includes('A-260031')));
  }
});

test('Änderung nach Vorschau, unklare VIN oder unzulässige Beschriftung sperren die Übertragung',async()=>{
  for(const change of [{vin:'TESTF0CUS12345679'},{vin:'',vinProblem:true},{vin:'I'.repeat(17)},
      {vin:'0'.repeat(17)},{reference:'O-260031'},{reference:'Garage X'},{reference:'A-260032'}]){
    const f=withVehicle(), {preview}=(await f.call('status')).data;
    Object.assign(f.context,change);
    assert.equal((await f.call('push',{preview,vehicle:true})).ok,false);
    assert.equal(f.external().length,0);
  }
  const f=withVehicle('',true);
  const {preview,vehicle}=(await f.call('status')).data;
  assert.ok(vehicle.problem);
  assert.equal((await f.call('push',{preview,vehicle:true})).data.error,'mismatch');
  assert.equal((await f.call('pull')).data.error,'mismatch');
  assert.equal(f.external().length,0);
});

test('Eine fehlende oder andere VIN in AUTEON stoppt vor Suche und Warenkorbabfrage',async()=>{
  for(const vehicle_vin of [null,undefined,'TESTF0CUS12345679',123]){
    const f=withVehicle(), {preview}=(await f.call('status')).data;
    f.jobPatch={vehicle_vin};
    assert.equal((await f.call('push',{preview,vehicle:true})).data.error,'mismatch');
    assert.equal((await f.call('pull')).data.error,'mismatch');
    assert.deepEqual(f.writes,['/v1/job']);
    assert.ok(!f.external().some(c=>/cartItems|orders|searchTask/i.test(c.path)));
  }
  const f=withVehicle(), {preview}=(await f.call('status')).data;
  assert.ok((await f.call('push',{preview,vehicle:true})).ok);
  f.afterOrders={vin:'TESTF0CUS12345679'};
  assert.equal((await f.call('pull')).data.error,'stale');
});

test('Originalwährung nur nach ausdrücklichem Abruf im Testbetrieb',async()=>{
  const settings={originalCurrency:true};
  for(const mode of ['live','test']){
    const f=fixture(mode);
    for(const action of ['push','status'])assert.equal((await f.call(action,settings)).data.error,'input');
    for(const flag of [false,'true',1,{}])assert.equal((await f.call('pull',{originalCurrency:flag})).data.error,'input');
    assert.equal(f.external().length,0);
    assert.ok((await f.call('push')).ok);
    const [line]=f.cart;
    const eur=structuredClone(line);
    eur.offer.currency='EUR';eur.offer.purchase_price='11.38';eur.id='second';
    eur.product.manufacturer_article_id='2193141';eur.original_query='2193141';
    f.cart.push(eur);
    assert.equal((await f.call('pull')).data.error,'cart');
    const calls=f.external().length;
    const {data}=await f.call('pull',settings);
    if(mode==='live'){
      assert.equal(data.error,'forbidden');
      assert.equal(f.external().length,calls);
      f.cart.pop();
      assert.equal((await f.call('pull')).data.items[0].currency,'CHF');
    }else{
      assert.deepEqual(data.items.map(x=>[x.article,x.currency,x.purchase]),
        [['X456','CHF',8.25],['2193141','EUR',11.38]]);
      assert.ok(f.external().slice(calls).every(c=>c.method==='GET'||c.path==='/oauth2/token'));
    }
  }
});

test('Die neue Vorschau meldet Währungs- und Preisfehler ohne Händlerdaten',async()=>{
  const f=fixture();
  assert.ok((await f.call('push')).ok);
  const [row]=f.cart;
  for(const [diff,expected] of [
    [{currency:null},'currency_missing'],[{currency:'USD'},'currency_unsupported'],
    [{purchase_price:null},'purchase_missing'],[{purchase_price:'Vertraulich'},'purchase_invalid'],
    [{purchase_price:{currency:'EUR',amount:11.38}},'currency_conflict']
  ]){
    f.cart=[{...row,offer:{...row.offer,...diff}}];
    assert.deepEqual((await f.call('pull',{originalCurrency:true})).data,{error:expected});
    assert.deepEqual((await f.call('pull')).data,{error:'cart'});
  }
});
