const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
const from=html.indexOf('const ahArchive=(()=>{'),to=html.indexOf('\nfunction appBackup()',from);
const source=html.slice(from,to).replace('await build(content,','await __build(content,')+'\nglobalThis.api=ahArchive;';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function setup(){
 const nodes=new Map(),timers=[],created=[],revoked=[],calls=[];let number=0;
 const mount=()=>{for(const id of ['ah-export','ah-export-go','ah-export-status','ah-export-download'])nodes.set(id,{id,isConnected:true,hidden:true,style:{},removeAttribute(k){delete this[k];},remove(){for(const n of nodes.values())n.isConnected=false;}});};mount();
 const el=id=>nodes.get(id),data={garage:'g',workshop:{data:{auftraege:[]}},billing:{rows:[]},approvals:[],vehicleHistory:[{privateNote:'SYNTHETIC_PRIVATE'}]};
 const env={el,CURRENT_PROFILE:{id:'a',garage_id:'g',rolle:'admin',aktiv:true},CURRENT_USER:{id:'a'},AH_SYNC:{phase:'ready',epoch:1,garage:'g',actor:'a',outbox:[]},
  ahBills:{busy:false,conflicts:()=>[]},ahStorage:{garage:'g',live:false,keys:()=>[],getItem:()=>null},document:{documentElement:{dataset:{}}},
  ahSyncFlush:async()=>{},ahSyncRpc:async()=>{calls.push('read');return data;},ahSettings:{refresh:async()=>true,archive:()=>({})},
  ahShared:{ready:true,busy:false,refresh:async()=>{},archive:()=>({})},db:{},MA_KEY:'ma',RL_KEY:'rl',RL_CNT_KEY:'rlc',CAP_KEY:'cap',EW_KEY:'ew',FZ_DETAIL_STORAGE:'fzd',TEAM_STORAGE:'team',LIEF_KEY:'lief',isoDate:()=> '2026-12-25',
  URL:{createObjectURL:()=>{const u='blob:synthetic-'+(++number);created.push(u);return u;},revokeObjectURL:u=>revoked.push(u)},
  setInterval:f=>timers.push(f),__build:async()=>({size:10})};env.window=env;env.m51={live:()=>env.ahStorage.live};vm.runInNewContext(source,env);
 return {env,el,mount,api:env.api,calls,created,revoked,data,poll:()=>timers.forEach(f=>f())};
}
const changes=[s=>s.env.CURRENT_PROFILE.aktiv=false,s=>s.env.CURRENT_PROFILE.rolle='mechaniker',s=>s.env.CURRENT_USER.id='b',
 s=>s.env.AH_SYNC.actor='b',s=>s.env.CURRENT_PROFILE.garage_id='h',s=>s.env.ahStorage.garage='h',s=>s.env.AH_SYNC.epoch++,
 s=>s.env.document.documentElement.dataset.m51='test',s=>s.env.m51.live=()=>true];
test('Archiv startet nur mit aktivem identischem Admin-, Benutzer-, Garagen- und Betriebsartkontext',async()=>{
 for(const change of changes.filter((_,i)=>![6,7].includes(i))){const s=setup();change(s);await s.api.start();assert.equal(s.calls.length,0);assert.equal(s.api.settings(),'');}
});
test('Späte Server- und ZIP-Antworten erzeugen nach Kontextverlust keinen privaten Download',async()=>{
 for(const stage of ['rpc','zip'])for(const change of changes){
  const s=setup(),started=deferred(),late=deferred();
  if(stage==='rpc')s.env.ahSyncRpc=async()=>{started.resolve();return late.promise;};else s.env.__build=async()=>{started.resolve();return late.promise;};
  const pending=s.api.start();await started.promise;change(s);late.resolve(stage==='rpc'?s.data:{size:10});await pending;
  assert.equal(s.el('ah-export-download').hidden,true);assert.equal(s.created.length,0);
 }
});
test('Bekannter Zugriffsverlust entwertet vorhandene Blob-URLs und Downloads beim nächsten Guardlauf',async()=>{
 for(const change of changes){const s=setup();await s.api.start();assert.equal(s.el('ah-export-download').hidden,false);change(s);s.poll();
  assert.equal(s.el('ah-export-download').hidden,true);assert.equal(s.el('ah-export-download').href,undefined);assert.deepEqual(s.revoked,s.created);}
});
test('Downloadklick prüft den Zugriff sofort auch vor dem nächsten 250ms-Lauf',async()=>{
 const s=setup();await s.api.start();let prevented=false;const link=s.el('ah-export-download');link.onclick({preventDefault(){prevented=true;}});assert.equal(prevented,false);
 s.env.CURRENT_PROFILE.aktiv=false;link.onclick({preventDefault(){prevented=true;}});assert.equal(prevented,true);assert.equal(link.href,undefined);assert.deepEqual(s.revoked,s.created);
});
test('Alte ZIP-Antwort nach Reset darf einen neu gestarteten gültigen Export nicht löschen oder überschreiben',async()=>{
 const s=setup(),started=deferred(),late=deferred();s.env.__build=async()=>{started.resolve();return late.promise;};const old=s.api.start();await started.promise;
 s.api.reset();s.mount();s.env.__build=async()=>({size:20});await s.api.start();const current=s.el('ah-export-download').href;
 late.resolve({size:10});await old;assert.equal(s.el('ah-export-download').href,current);assert.equal(s.el('ah-export-download').hidden,false);assert.equal(s.created.length,1);assert.equal(s.revoked.length,0);
});
