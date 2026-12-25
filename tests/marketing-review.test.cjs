const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../lib/marketing-review-ui.js'),'utf8');
const id='11111111-1111-4111-8111-111111111111';
const input={source:{kind:'offer',key:'a:radar.stock.test',rev:3},customer:1,vehicle:7,channel:'wa',language:'de',subject:'Fahrzeugangebot',text:'Grüezi Mara, möchtest Du das geprüfte Fahrzeug ansehen?'};
function setup(){
 const calls=[],opened=[],timers=[];let n=0;
 const env={AH_SYNC:{phase:'ready',garage:'g',actor:'a',epoch:1,outbox:[]},CURRENT_PROFILE:{id:'a',garage_id:'g',rolle:'admin',aktiv:true},CURRENT_USER:{id:'a'},
  ahStorage:{garage:'g',live:false},m51:{live:()=>false},document:{documentElement:{dataset:{m51:'standard'}}},el:()=>null,
  setInterval:(f,ms)=>timers.push({f,ms}),ahSyncFlush:async()=>{},ahSyncUuid:()=>`request-${++n}`,
  ahSyncRpc:async(name,args)=>{calls.push({name,args});return {ok:true,proposals:[{id}]};},
  ahContact:{open:async opts=>{opened.push(opts);return true;}},GARAGE:{name:'Synthetische Testgarage'},FIRMA:{}};
 vm.runInNewContext(source.replace('return Object.freeze({birthday,radar,reset});','globalThis.__test={greeting};return Object.freeze({birthday,radar,reset});'),env);
 return {env,calls,opened,timers,api:env.ahMarketingReview};
}
test('Ein Radar-Angebot erzeugt nur einen internen Vorschlag und öffnet die konkrete ungeprüfte Auswahl',async()=>{
 const s=setup();assert.equal(await s.api.radar(input),true);assert.equal(s.calls.length,1);
 assert.equal(s.calls[0].name,'ah_campaign_manage');assert.equal(s.calls[0].args.p_action,'draft_single');
 assert.equal(s.calls[0].args.p_data.source.rev,3);assert.equal(s.opened[0].ids.length,1);assert.equal(s.opened[0].ids[0],id);
 assert.equal(s.opened[0].reviewed,undefined);assert.equal(s.calls.some(c=>['approve','claim','confirm'].includes(c.args.p_action)),false);
 await s.api.radar(input);assert.equal(s.calls[1].args.p_request,s.calls[0].args.p_request,'Unklare Wiederholung behält dieselbe Anfrage-ID');
});
test('Eine verspätete Antwort oder geänderter Radar-Kontext öffnet keinen fremden Entwurf',async()=>{
 const s=setup();let resolve,started;const dispatched=new Promise(r=>{started=r;});s.env.ahSyncRpc=()=>new Promise(r=>{resolve=r;started();});
 const pending=s.api.radar(input);await dispatched;s.env.CURRENT_PROFILE.rolle='mechaniker';resolve({ok:true,proposals:[{id}]});
 assert.equal(await pending,false);assert.equal(s.opened.length,0);s.timers.find(t=>t.ms===250).f();
 const b=setup();let target=true;b.env.ahSyncRpc=async()=>{target=false;return {ok:true,proposals:[{id}]};};
 assert.equal(await b.api.radar(input,()=>target),false);assert.equal(b.opened.length,0);
});
test('Fehlende Sprache, Platzhalter und unerwartete private Felder bleiben vor dem RPC stehen',async()=>{
 for(const change of [{language:''},{text:'Hallo {Name}'},{purchaseCHF:12345}]){
  const s=setup();await assert.rejects(s.api.radar({...input,...change}),/AH_CONTACT_DRAFT/);assert.equal(s.calls.length,0);assert.equal(s.opened.length,0);
 }
 const s=setup();s.env.CURRENT_PROFILE.rolle='mechaniker';await assert.rejects(s.api.radar(input),/AH_SESSION_CHANGED/);assert.equal(s.calls.length,0);
});
test('Geburtstagstexte bleiben bearbeitbar und verwenden nur ausdrücklich bekannte Sprache und erlaubte Namen',()=>{
 const s=setup(),k={vorname:'Mara',nachname:'Muster',privateNote:'GEHEIM',purchaseCHF:12345};
 for(const lang of ['de','fr','it']){const text=s.env.__test.greeting(k,lang);assert.ok(text.includes('Mara Muster'));assert.ok(text.includes('Synthetische Testgarage'));assert.ok(!text.includes('GEHEIM')&&!text.includes('12345'));}
 assert.equal(s.env.__test.greeting(k,''),'');assert.equal(s.env.__test.greeting({},'de'),'');
});
