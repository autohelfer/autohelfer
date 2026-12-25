const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const source=readFileSync(join(__dirname,'../lib/contact-review-ui.js'),'utf8');
function setup(options={}){
 const actions=[],k={id:1,vorname:'Mara',nachname:'Muster',email:'mara@example.test',mobile:'079 000 00 00'},f={id:2,kundeId:1,marke:'VW',modell:'Golf',kennzeichen:'BL12345'};
 const env={actions,requests:[],state:{proposals:[]},session:'garage-a:admin:1',scope:'garage-a:admin:1',seq:1,error:'',AH_SYNC:{outbox:[],conflict:false},db:{kunden:[k],fahrzeuge:[f],auftraege:[]},
  customer:id=>id===1?k:null,vehicle:id=>id===2?f:null,can:()=>true,key:()=>env.session,
  current:token=>env.seq===token&&env.scope===env.session,reset:()=>{env.seq++;env.scope='';},
  clean:input=>JSON.parse(JSON.stringify(input)),ahSyncEqual:(a,b)=>JSON.stringify(a)===JSON.stringify(b),
  sync:async()=>{options.onSync?.(env);return options.unavailable?null:{day:'2026-12-25'};},
  mutate:async(action,p,data)=>{actions.push(action);env.requests.push({action,p,data});const proposal={id:'proposal',rev:1,destination:options.dest||'41790000000',reviewBasis:env.reviewBasis(input,{})};
    options.changeBasis?.(proposal.reviewBasis);if(action==='draft')options.onDraft?.(env);return {proposal};},
  claimApproved:async()=>{actions.push('claim');options.onClaim?.(env);return {id:'proposal',rev:3,text:'Geprüft',dest:'41790000000'};}};
 const from=source.indexOf('function bookingPlan('),to=source.indexOf('\nasync function confirm(',from);
 assert.ok(from>=0&&to>from);vm.runInNewContext(source.slice(from,to),env);
 return {env,actions};
}
const input={purpose:'marketing',customer:1,vehicle:2,topic:'campaign',channel:'wa',text:'Geprüft',subject:'Vorschau'};
const review={reviewed:true,expectedDest:'41790000000'};
test('Nur identische geprüfte Adresse und Fahrzeugbasis erlauben draft → approve → claim',async()=>{
 const {env,actions}=setup();assert.equal((await env.handoff(input,review)).dest,review.expectedDest);
 assert.deepEqual(actions,['draft','approve','claim']);
});
test('Geänderte Adresse, Name, Kontrollschild oder Terminbasis bleiben vor Freigabe gesperrt',async()=>{
 for(const options of [{dest:'41790000099'},{changeBasis:b=>b.customer[1]='Andere Person'},
     {changeBasis:b=>b.vehicle[3]='BL99999'},{changeBasis:b=>b.plan=['anderer Termin']}]){
  const {env,actions}=setup(options);await assert.rejects(env.handoff(input,review),/erneut prüfen/);
  assert.deepEqual(actions,['draft']);
 }
});
test('Sitzungswechsel nach jedem Await darf keinen Schritt in der neuen Garage auslösen',async()=>{
 for(const point of ['onSync','onDraft','onClaim']){
  const {env,actions}=setup({[point]:e=>{e.session='garage-b:other:2';e.scope=e.session;e.seq++;}});
  await assert.rejects(env.handoff(input,review),/AH_SESSION_CHANGED/);
  assert.deepEqual(actions,point==='onSync'?[]:point==='onDraft'?['draft']:['draft','approve','claim']);
 }
});
test('Fehlgeschlagener Abgleich, fehlende Empfängerprüfung und offene Änderungen erzeugen keinen Entwurf',async()=>{
 for(const options of [{unavailable:true},{onSync:e=>e.error='offline'},{onSync:e=>e.AH_SYNC.outbox.push({})}]){
  const {env,actions}=setup(options);await assert.rejects(env.handoff(input,review));assert.deepEqual(actions,[]);
 }
 const {env,actions}=setup();await assert.rejects(env.handoff(input,{reviewed:true}));assert.deepEqual(actions,[]);
});
test('Bekannte Popup-Sperre verbraucht keinen einmaligen Übergabeanspruch',async()=>{
 const env={busy:false,dirty:new Map(),window:{open:()=>null},note:t=>env.notice=t,claimApproved:()=>{throw Error('Claim darf nicht aufgerufen werden');},run:fn=>fn()};
 const from=source.indexOf('async function launch('),to=source.indexOf('\nfunction dueEditor(',from);
 vm.runInNewContext(source.slice(from,to),env);await env.launch({id:'proposal'});assert.match(env.notice,/nichts übergeben/);
});

test('Termineinladung verwendet den gemeinsamen Vorschlag und überschreibt keinen fremden Entwurf',async()=>{
 const invitation={...input,purpose:'appointment_invite',dueId:'due-1',due:'2026-12-25'};
 let s=setup();s.env.state.proposals=[{...invitation,id:'existing',rev:7,status:'proposal',current:true}];
 await s.env.handoff(invitation,review);assert.equal(s.env.requests[0].p.id,'existing');assert.equal(s.env.requests[0].p.rev,7);
 for(const status of ['draft','approved','invalidated','claimed','confirmed','deferred']){
  s=setup();s.env.state.proposals=[{...invitation,id:'existing',rev:8,status,current:true,text:'Fremder persönlicher Entwurf'}];
  await assert.rejects(s.env.handoff(invitation,review));assert.deepEqual(s.actions,[]);
 }
});

test('Alte Terminbasis bleibt vierzehnteilig; nur ein vorhandener Reifenplan erweitert sie',()=>{
 const {env}=setup();const job={id:5,kundeId:1,fahrzeugId:2};
 assert.equal(env.bookingPlan(job).length,14);
 const plan={version:1,source:'stock',setId:7,season:'winter',kind:'komplett',balance:true};
 assert.equal(env.bookingPlan({...job,reifenPlan:plan}).length,15);
 assert.equal(env.bookingPlan({...job,reifenPlan:null}).length,15);
 env.db.auftraege=[{...job,reifenPlan:plan}];assert.equal(env.reviewBasis({...input,job:5},{}).plan.length,19);
});
