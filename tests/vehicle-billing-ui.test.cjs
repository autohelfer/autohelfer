const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=process.env.AH_TEST_REPO_ROOT||path.join(__dirname,'..');
const source=fs.readFileSync(path.join(root,'lib/vehicle-billing-ui.js'),'utf8');
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function setup({cost=null,previous=null,benefit=false}={}){
 const nodes=new Map(),calls=[],timers=[],closed=[];let serial=0;
 const data={id:1,auftragstyp:benefit?'kunde':'intern',typ:benefit?'kunde':'intern',internFahrzeugId:benefit?null:7,fahrzeugId:benefit?7:null,kundeId:benefit?3:null,beschreibung:'Synthetische Arbeit',datum:'2026-12-25',status:'erledigt',updatedAt:'2026-12-25T08:00:00Z'};
 function form(html,kind){const f={elements:{},inert:false,submit:{disabled:false,textContent:''},reportValidity(){return !!this.elements.period?.value&&this.elements.reviewed.checked;},querySelector:s=>s==='button'||s==='[type=submit]'?f.submit:null,querySelectorAll:()=>[]};
  if(kind==='cost'){for(const name of ['rate','hours','material','external'])f.elements[name]={value:new RegExp('name="'+name+'"[^>]*value="([^"]*)"').exec(html)?.[1]||''};f.elements.period={value:''};f.elements.reviewed={checked:false};nodes.set('avb-cost-form',f);}
  else{f.elements.promise={value:''};f.elements.scope={checked:false};f.elements.whole={checked:false};nodes.set('avb-benefit-form',f);nodes.set('avb-whole',f.submit);}return f;
 }
 class Node{
  constructor(){this.open=false;this.hidden=false;this.nodes=new Map();}
  set innerHTML(html){this.html=html;if(html.includes('class="avb-body"')){this.nodes.set('.avb-body',new Node());this.nodes.set('[role=status]',new Node());this.nodes.set('[data-avb-close]',{});}if(html.includes('id="avb-cost-form"'))this.form=form(html,'cost');if(html.includes('id="avb-benefit-form"'))this.form=form(html,'benefit');if(html.includes('id="avb-print"'))nodes.set('avb-print',{});if(html.includes('id="avb-fix-date"'))nodes.set('avb-fix-date',{});}
  get innerHTML(){return this.html||'';}setAttribute(){}querySelector(s){return this.nodes.get(s)||null;}replaceChildren(){this.html='';this.nodes.clear();}showModal(){this.open=true;}close(){this.open=false;this.onclose?.();}
 }
 const doc={documentElement:{dataset:{}},createElement:()=>new Node(),body:{append:n=>nodes.set(n.id,n)}};
 const state=()=>({garage:'g',actor:'admin',mode:'standard',vehicle:7,rev:8,ownerRev:1,periods:[{id:'period',boughtOn:'2026-12-01',state:'owned'}],documents:previous?[previous]:[],promises:benefit?[{id:'promise',text:'Nächster Service',eligible:true,remaining:1}]:[]});
 const env={document:doc,window:{open:()=>{throw Error('Kein Druck ohne bewusste Aktion');}},setInterval:(f,ms)=>timers.push({f,ms}),
  AH_SYNC:{phase:'ready',actor:'admin',garage:'g',epoch:1,error:'',conflict:false,storageError:false,outbox:[]},CURRENT_PROFILE:{id:'admin',garage_id:'g',rolle:'admin'},CURRENT_USER:{id:'admin'},ahStorage:{garage:'g',live:false},m51:{live:()=>false},
  db:{auftraege:[data]},el:id=>nodes.get(id)||null,esc:String,chf:n=>n.toFixed(2),auftragNr:a=>'AUF-'+a.id,ahSyncStable:x=>x,ahSyncCopy:x=>JSON.parse(JSON.stringify(x)),ahSyncUuid:()=>`request-${++serial}`,ahSyncFlush:async()=>{},ahSyncRefresh:async()=>{},appConfirm:async()=>true,mechCalcGesamtzeit:()=>3600000,mechHatLaufendeSession:()=>false,showToast:()=>{},renderPositionen:()=>{},ahCheckDraft:()=>{},ahInvoiceSource:'synthetic-source',_positionen:[],val:()=>1,closeModal:id=>closed.push(id),
  ahSyncRpc:async(name,args)=>{calls.push({name,args});if(name==='ah_cost_sheet'){assert.equal(Object.hasOwn(args,'p_values'),false,'Kosten werden nur zusammen mit dem Beleg geschrieben');return cost?[cost]:[];}return state();}};
 // Nur im isolierten Test auf den privaten Handler zugreifen; Produkt-API bleibt unverändert.
 vm.runInNewContext(source.replace('  async function openBenefit(id){','  globalThis.__openBenefit=openBenefit;\n  async function openBenefit(id){'),env);
 return {env,nodes,calls,state,data,closed,api:env.ahVehicleBilling,benefit:env.__openBenefit,poll:ms=>timers.filter(t=>t.ms===ms).forEach(t=>t.f()),status:()=>nodes.get('avb-dialog')?.querySelector('[role=status]')?.textContent||''};
}
function values(f,extra={}){for(const [key,value] of Object.entries({rate:'50',hours:'1',material:'10',external:'0',period:'period',...extra}))f.elements[key].value=value;f.elements.reviewed.checked=true;f.oninput?.();}
const submit=f=>f.onsubmit({preventDefault(){}});

test('Kosten und Beleg werden einmal atomar angefragt; Verzögerung sperrt das Formular, Fehler erhält Eingaben und Wiederholungsschlüssel',async()=>{
 const s=setup({cost:{job:1,revision:4,rate:50,hours:1,material:10,external:0}});await s.api.openInternal(1);
 const form=s.nodes.get('avb-cost-form');assert.ok(form);values(form,{material:'20'});
 const first=deferred(),writes=[],original=s.env.ahSyncRpc;let pending=first;
 s.env.ahSyncRpc=async(name,args)=>{if(name==='ah_vehicle_history'&&args.p_action==='internal_receipt'){writes.push(args);return pending.promise;}return original(name,args);};
 const attempt=submit(form);assert.equal(form.inert,true);assert.equal(form.submit.disabled,true);assert.equal(writes.length,1);
 await submit(form);assert.equal(writes.length,1,'Doppeltipp erzeugt keine zweite Beleganfrage');
 const sent=JSON.parse(JSON.stringify(writes[0]));assert.equal(sent.p_data.costRev,4);assert.equal(sent.p_rev,8);assert.deepEqual(sent.p_data.values,{rate:50,hours:1,material:20,external:0});assert.equal(s.calls.filter(c=>c.name==='ah_cost_sheet').length,1,'Nur anfänglicher Kosten-Leseaufruf');
 first.reject(Error('Synthetischer Verbindungsabbruch'));await attempt;
 assert.equal(form.inert,false);assert.equal(form.submit.disabled,false);assert.equal(form.elements.material.value,'20');assert.equal(form.elements.reviewed.checked,true);assert.match(s.status(),/Keine Speicherbestätigung/);
 pending=deferred();const retry=submit(form);assert.equal(writes.length,2);assert.equal(writes[1].p_request,writes[0].p_request);assert.equal(writes[1].p_data.costRev,4);
 const doc={id:'doc',job:1,kind:'internal',number:'INT-TEST',status:'final',snapshot:{values:sent.p_data.values},total:70,complete:true};pending.resolve({ok:true,document:'doc',state:{...s.state(),rev:9,documents:[doc]}});await retry;assert.match(s.nodes.get('avb-dialog').querySelector('.avb-body').innerHTML,/INT-TEST/);
});

test('Identische bestehende Kosten werden mit Kostenrevision wiederverwendet; vorhandener Entwurf behält seine ID',async()=>{
 const previous={id:'draft',period:'period',job:1,kind:'internal',status:'draft',data:{values:{rate:50,hours:1,material:10,external:0}}};
 const s=setup({previous,cost:{job:1,revision:4,rate:50,hours:1,material:10,external:0}});await s.api.openInternal(1);const form=s.nodes.get('avb-cost-form');values(form);let sent;
 s.env.ahSyncRpc=async(name,args)=>{assert.equal(name,'ah_vehicle_history');sent=args;throw Error('AH_VEHICLE_CONFLICT');};await submit(form);
 assert.equal(sent.p_id,'draft');assert.equal(sent.p_data.costRev,4);assert.equal(Object.hasOwn(sent.p_data,'values'),false);assert.equal(form.inert,false);assert.equal(form.elements.material.value,'10');assert.match(s.status(),/anderen Gerät geändert/);
});

test('Vollständige Gratisanfrage sperrt sämtliche Felder; Fehler gibt denselben geprüften Entwurf wieder frei',async()=>{
 const s=setup({benefit:true});await s.benefit(1);const form=s.nodes.get('avb-benefit-form');assert.ok(form);form.elements.promise.value='promise';form.elements.scope.checked=true;form.elements.whole.checked=true;form.onchange();
 const late=deferred(),writes=[];s.env.ahSyncRpc=async(name,args)=>{writes.push({name,args});return late.promise;};
 const pending=s.nodes.get('avb-whole').onclick();assert.equal(form.inert,true);assert.equal(form.submit.disabled,true);await s.nodes.get('avb-whole').onclick();assert.equal(writes.length,1);assert.equal(writes[0].args.p_action,'redeem');
 late.reject(Error('Synthetischer Abbruch'));await pending;assert.equal(form.inert,false);assert.equal(form.submit.disabled,false);assert.equal(form.elements.promise.value,'promise');assert.equal(form.elements.whole.checked,true);assert.equal(s.closed.length,0);
});

test('Späte Gratisantwort nach Scopewechsel öffnet keinen privaten Beleg und schliesst keinen fremden Rechnungsentwurf',async()=>{
 const s=setup({benefit:true});await s.benefit(1);const form=s.nodes.get('avb-benefit-form');form.elements.promise.value='promise';form.elements.scope.checked=true;form.elements.whole.checked=true;
 const late=deferred();s.env.ahSyncRpc=()=>late.promise;const pending=s.nodes.get('avb-whole').onclick();s.env.AH_SYNC.epoch++;s.poll(250);late.resolve({ok:true,document:'late',state:{...s.state(),documents:[{id:'late',job:1,kind:'free',snapshot:{scope:'Vertraulicher Text'}}]}});await pending;
 assert.equal(s.nodes.get('avb-dialog').innerHTML,'');assert.equal(s.nodes.get('avb-dialog').open,false);assert.equal(s.closed.length,0);
});

test('Ein fehlendes Arbeitsdatum wird vor der Beleganfrage zur direkten Korrektur angeboten',async()=>{
 const s=setup();delete s.data.datum;let opened;
 s.env.ahSheet={close(){}};s.env.openModal=(type,id)=>{opened=[type,id];};s.env.aeShowPane=()=>{};
 await s.api.openInternal(1);assert.match(s.nodes.get('avb-dialog').querySelector('.avb-body').innerHTML,/Arbeitsdatum fehlt/);
 assert.equal(s.calls.length,0,'Kein Kosten- oder Beleg-RPC bei fehlendem Datum');
 assert.ok(s.nodes.get('avb-fix-date'));s.nodes.get('avb-fix-date').onclick();assert.deepEqual(opened,['auftrag',1]);
});
