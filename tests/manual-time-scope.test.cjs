const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
const start=html.indexOf('async function ahSyncTime(');
const source=html.slice(start,html.indexOf("\ndocument.addEventListener('visibilitychange'",start));
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function app(options={}){
 const calls=[],applied=[],warnings=[];
 const env={AH_SYNC:{phase:'ready',epoch:1,garage:'test-a',actor:'actor-a',timeBusy:false,error:''},
  CURRENT_USER:{id:'actor-a'},CURRENT_PROFILE:{id:'actor-a',garage_id:'test-a',rolle:'admin',aktiv:true},ahStorage:{live:false},
  document:{documentElement:{dataset:{m51:'test'}}},showToast:x=>warnings.push(x),ahSyncRenderStatus(){},
  ahSyncUuid:()=> '11111111-1111-4111-8111-111111111111',ahSyncMessage:()=> 'Lokaler Testfehler',
  ahSyncFlush:()=>options.flush||Promise.resolve(),ahSyncApply:x=>applied.push(x),
  ahSyncRpc:async(name,args)=>{calls.push({name,args});return options.rpc?options.rpc(name,args):{localSnapshot:true};}};
 vm.runInNewContext(source,env);return {env,calls,applied,warnings};
}
test('Der sichtbare Zeitdialog verlangt aktive identische Person, Garage und Betriebsart',()=>{
 const at=html.indexOf('function mfsTimeScope('),fn=html.slice(at,html.indexOf('\nfunction mfsAddZeit(',at));
 const make=()=>{
  const e={AH_SYNC:{phase:'ready',garage:'test-a',actor:'actor-a'},CURRENT_USER:{id:'actor-a'},
   CURRENT_PROFILE:{id:'actor-a',garage_id:'test-a',rolle:'admin',aktiv:true},ahStorage:{garage:'test-a',live:false},
   m51:{live:()=>false},ahSyncUsesCloud:()=>true,mechIstArbeitsauftrag:a=>a?.status==='offen',mfsSpeechScope:()=> 'berechtigter Auftrag'};
  vm.runInNewContext(fn,e);return e;
 };
 const job={id:7,status:'offen',kundeId:1,fahrzeugId:2,mechanikerName:'Testperson'},valid=make();
 assert.ok(valid.mfsTimeScope(job));assert.notEqual(valid.mfsTimeScope(job),valid.mfsTimeScope({...job,internFahrzeugId:4}));
 for(const change of [s=>s.CURRENT_PROFILE.aktiv=false,s=>s.CURRENT_PROFILE.id='actor-b',s=>s.CURRENT_USER.id='actor-b',
  s=>s.CURRENT_PROFILE.garage_id='test-b',s=>s.ahStorage.garage='test-b',s=>s.ahStorage.live=true,
  s=>s.AH_SYNC.phase='offline',s=>s.mfsSpeechScope=()=>null]){
  const e=make();change(e);assert.equal(e.mfsTimeScope(job),null);
 }
});
test('Manuelle Zeit nutzt den bestehenden RPC; Doppeltipp schreibt nur einmal',async()=>{
 const pending=deferred(),s=app({rpc:()=>pending.promise});
 const first=s.env.ahSyncTime('add_time',7,{p_minutes:90});await Promise.resolve();
 assert.equal(await s.env.ahSyncTime('add_time',7,{p_minutes:90}),false);
 assert.equal(s.calls.length,1);pending.resolve({localSnapshot:true});assert.equal(await first,true);
 assert.equal(s.applied.length,1);assert.equal(s.env.AH_SYNC.timeBusy,false);
});
test('Kontextwechsel während Flush startet keinen Zeit-RPC im neuen Bereich',async()=>{
 for(const change of [s=>s.AH_SYNC.epoch++,s=>s.AH_SYNC.garage='test-b',s=>s.AH_SYNC.actor='actor-b',
  s=>s.CURRENT_USER.id='actor-b',s=>s.CURRENT_PROFILE.rolle='mechaniker',s=>s.CURRENT_PROFILE.aktiv=false,s=>s.CURRENT_PROFILE.id='actor-b',
  s=>s.CURRENT_PROFILE.garage_id='test-b',s=>s.ahStorage.live=true,s=>s.document.documentElement.dataset.m51='live']){
  const flush=deferred(),s=app({flush:flush.promise});const result=s.env.ahSyncTime('add_time',7,{p_minutes:90});
  change(s.env);flush.resolve();assert.equal(await result,false);assert.equal(s.calls.length,0);assert.equal(s.applied.length,0);
 }
});
test('Späte erfolgreiche Zeitantwort überschreibt nach Rollenverlust keinen neuen Bildschirm',async()=>{
 const rpc=deferred(),s=app({rpc:()=>rpc.promise});const result=s.env.ahSyncTime('add_time',7,{p_minutes:90});
 while(!s.calls.length)await Promise.resolve();s.env.CURRENT_PROFILE.aktiv=false;rpc.resolve({privateOldSnapshot:true});
 assert.equal(await result,false);assert.equal(s.calls.length,1);assert.equal(s.applied.length,0);assert.equal(s.warnings.length,0);
});
test('Später Fehler fragt den alten Request nicht im neuen Kontext ab',async()=>{
 const rpc=deferred(),s=app({rpc:()=>rpc.promise});const result=s.env.ahSyncTime('add_time',7,{p_minutes:90});
 while(!s.calls.length)await Promise.resolve();s.env.AH_SYNC.garage='test-b';rpc.reject(Error('simuliert'));
 assert.equal(await result,false);assert.equal(s.calls.length,1);assert.equal(s.applied.length,0);assert.equal(s.env.AH_SYNC.error,'');
});
test('Verlorene Antwort wird im gleichen Kontext nur über den Requeststatus geklärt',async()=>{
 const s=app({rpc:(name)=>{if(name==='ah_workshop_time')throw Error('simuliert');return {applied:true,snapshot:{confirmedSnapshot:true}};}});
 assert.equal(await s.env.ahSyncTime('add_time',7,{p_minutes:90}),true);
 assert.deepEqual(s.calls.map(c=>c.name),['ah_workshop_time','ah_workshop_command_status']);assert.equal(s.applied.length,1);
});
test('Eine verspätete fehlgeschlagene Statusabfrage bleibt ohne Fehlermeldung im fremden Bereich',async()=>{
 const status=deferred(),s=app({rpc:(name)=>{if(name==='ah_workshop_time')throw Error('simuliert');return status.promise;}});
 const result=s.env.ahSyncTime('add_time',7,{p_minutes:90});
 while(s.calls.length<2)await Promise.resolve();s.env.ahStorage.live=true;status.reject(Error('simuliert'));
 assert.equal(await result,false);assert.equal(s.applied.length,0);assert.equal(s.warnings.length,0);assert.equal(s.env.AH_SYNC.error,'');
});
