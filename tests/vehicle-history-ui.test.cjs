const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../lib/vehicle-history-ui.js'),'utf8');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function setup(){
 const nodes=new Map(),timers=[],calls=[],events=new Map();let serial=0;
 const doc={hidden:false,activeElement:null,documentElement:{dataset:{}},getElementById:id=>nodes.get(id)||null};
 class Node{
  constructor(id=''){this.id=id;this.open=false;this.hidden=false;this.value='';this.checked=false;this.children=[];this.dataset={};this.classList={contains:()=>true};this.scrollTop=0;}
  set innerHTML(v){this.html=v;if(this.id==='avh-dialog'){for(const id of nodes.keys())if(id.startsWith('avh-')&&id!=='avh-dialog')nodes.delete(id);for(const m of v.matchAll(/\bid="([^"]+)"/g))nodes.set(m[1],new Node(m[1]));for(const m of v.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g))nodes.get(m[1]).hidden=/\bhidden(?:[\s=>]|$)/.test(m[0]);for(const m of v.matchAll(/<input[^>]*id="([^"]+)"[^>]*value="([^"]*)"/g))nodes.get(m[1]).value=m[2];for(const m of v.matchAll(/<textarea[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/textarea>/g))nodes.get(m[1]).value=m[2];}}
  get innerHTML(){return this.html||'';}get textContent(){return (this.text||'')+this.children.map(n=>n.textContent).join('');}set textContent(v){this.text=v;}
  append(...children){this.children.push(...children);for(const n of children)if(n.id)nodes.set(n.id,n);}
  replaceChildren(){this.children=[];this.innerHTML='';this.text='';}setAttribute(){}removeAttribute(){}scrollIntoView(){}
  focus(){doc.activeElement=this;}contains(n){return !!n?.id?.startsWith('avh-');}querySelectorAll(){return [];}
  querySelector(s){return s==='.avh-body'?this.body||(this.body=new Node()):null;}
  showModal(){this.open=true;}close(){this.open=false;this.onclose?.();}
 }
 doc.createElement=()=>new Node();doc.body=new Node();nodes.set('fzd-private-history',new Node('fzd-private-history'));
 const state=rev=>({garage:'g',actor:'a',mode:'standard',vehicle:7,rev,ownerRev:1,day:'2026-12-25',summary:{soldByUs:'unknown',stockState:'unknown',currentPeriod:null,purchaseCHF:null,internalCHF:null,totalCHF:null,incomplete:true,openServices:0},periods:[],promises:[],notes:[],redemptions:[],documents:[]});
 const env={document:doc,window:{addEventListener:(n,f)=>events.set(n,f)},setInterval:(f,ms)=>timers.push({f,ms}),
  AH_SYNC:{phase:'ready',actor:'a',garage:'g',epoch:1,outbox:[],fetching:null,conflict:false,error:''},CURRENT_PROFILE:{id:'a',garage_id:'g',rolle:'admin'},CURRENT_USER:{id:'a'},ahStorage:{garage:'g',live:false},m51:{live:()=>false},db:{kunden:[{id:3,nachname:'Muster'}],fahrzeuge:[{id:7,kundeId:3,marke:'Test',kennzeichen:'TEST7'}],auftraege:[]},ahSyncUuid:()=>`request-${++serial}`,
  localStorage:new Proxy({}, {get(){throw Error('Private Gerätespeicherung verboten');}}),
  ahSyncRpc:async(name,args)=>{calls.push({name,args});return args.p_action==='hint'?{...state(1),summary:{soldByUs:'yes',lastSale:{date:'2026-12-12',warrantyLabel:'Quality1'},openServices:1}}:state(1);}};
 vm.runInNewContext(source.replace('return Object.freeze({mount,open,preparePromise,prepareNote,renderMemory,reset});','globalThis.__test={money,amount,formHTML,summaryText,startForm,save,refresh,active:()=>active};return Object.freeze({mount,open,preparePromise,prepareNote,renderMemory,reset});'),env);
 return {env,nodes,api:env.ahVehicleHistory,t:env.__test,state,calls,events,poll:ms=>timers.filter(t=>t.ms===ms).forEach(t=>t.f())};
}
test('Öffentliche API gibt weder Vollzustand noch Notizdaten zurück; Header verwendet nur sicheren Hinweis',async()=>{
 const s=setup();assert.deepEqual(Object.keys(s.api).sort(),['mount','open','prepareNote','preparePromise','renderMemory','reset']);assert.equal(await s.api.mount(7),undefined);
 assert.equal(s.calls[0].args.p_action,'hint');const text=s.nodes.get('fzd-private-history').textContent;assert.match(text,/Von uns verkauft.*Quality1.*1 Gratisservice offen/);assert.doesNotMatch(text,/purchaseCHF|internalCHF|Notiz/);
 s.env.CURRENT_PROFILE.rolle='mechaniker';s.poll(250);assert.equal(s.nodes.get('fzd-private-history').hidden,true);await s.api.open(7);assert.equal(s.calls.length,1);
});
test('Verspäteter Hinweis wird nach Reset oder Fahrzeugwechsel nicht angezeigt',async()=>{
 const s=setup(),late=deferred();s.env.ahSyncRpc=()=>late.promise;const pending=s.api.mount(7);s.api.reset();late.resolve({...s.state(1),summary:{soldByUs:'yes',openServices:9}});await pending;assert.equal(s.nodes.get('fzd-private-history').hidden,true);
});
test('Privater Vollzustand wird beim Schliessen entfernt und nach Scopewechsel niemals nachgetragen',async()=>{
 const s=setup();await s.api.open(7);assert.equal(s.nodes.get('avh-dialog').open,true);s.nodes.get('avh-close').onclick();assert.equal(s.nodes.get('avh-dialog').innerHTML,'');
 const late=deferred();s.env.ahSyncRpc=()=>late.promise;const pending=s.api.open(7);s.env.AH_SYNC.epoch++;s.poll(250);late.resolve({...s.state(2),notes:[{text:'SECRET',actor:'a',at:'2026-12-25'}]});await pending;assert.equal(s.nodes.get('avh-dialog').innerHTML,'');assert.equal(s.nodes.get('avh-dialog').open,false);
});
test('Offene Schliessentscheidung bleibt nach spätem Haltersignal sichtbar und der Entwurf bis zum bewussten Verwerfen erhalten',async()=>{
 const s=setup();await s.api.open(7);const a=s.t.active();s.t.startForm(a,'note',null,{});
 s.nodes.get('avh-note').value='Eigener Entwurf vor Haltersignal';s.nodes.get('avh-form').oninput({target:s.nodes.get('avh-note')});
 s.nodes.get('avh-close').onclick();assert.equal(s.nodes.get('avh-unsaved').hidden,false);
 s.env.db.fahrzeuge[0].besitzHistory=[{kundeId:3,von:'2026-12-25',bis:null}];s.poll(250);
 assert.equal(s.nodes.get('avh-unsaved').hidden,false,'Ein Halterrefresh darf die bewusste Schliessentscheidung nicht ausblenden');
 assert.equal(s.nodes.get('avh-note').value,'Eigener Entwurf vor Haltersignal');assert.equal(a.conflict,true);
 assert.equal(s.calls.filter(c=>!['read','hint'].includes(c.args.p_action)).length,0);
 s.nodes.get('avh-discard').onclick();assert.equal(a.draft,null);assert.equal(s.nodes.get('avh-unsaved').hidden,true);
 s.nodes.get('avh-close').onclick();assert.equal(s.nodes.get('avh-dialog').open,false);
 await s.api.open(7);assert.equal(s.t.active().draft,null,'Nur das bewusste Verwerfen entfernt den gemerkten Entwurf');
});
test('Alte oder fremde Sprachentwürfe verursachen keinen privaten Lese- oder Schreibzugriff',async()=>{
 const s=setup(),base={fid:7,kid:3,text:'Nächster Service gratis',garage:'g',actor:'a',epoch:1};
 for(const change of [{actor:'b'},{garage:'andere'},{epoch:0},{fid:99},{kid:99}])await s.api.preparePromise({...base,...change});assert.equal(s.calls.length,0);
});
test('Unbekannte Preise bleiben null, Null bleibt CHF 0; unklare Beträge werden nicht geraten',()=>{
 const s=setup();s.nodes.set('price',{value:''});assert.equal(s.t.amount('price'),null);s.nodes.get('price').value='0';assert.equal(s.t.amount('price'),0);s.nodes.get('price').value='12,50';assert.equal(s.t.amount('price'),12.5);s.nodes.get('price').value='12x';assert.ok(Number.isNaN(s.t.amount('price')));assert.equal(s.t.money(null),'Unbekannt');assert.match(s.t.money(0),/0/);
});
test('CAS hält eigenen Entwurf, lädt neuen Stand bewusst und verwendet beim zweiten Speichern die neue Revision',async()=>{
 const s=setup();let rev=1,fail=true;
 s.env.ahSyncRpc=async(name,args)=>{s.calls.push({name,args});if(args.p_action==='hint')return {...s.state(rev),summary:{}};if(args.p_action==='read')return s.state(rev);if(fail){fail=false;rev=2;throw Error('AH_VEHICLE_CONFLICT');}assert.equal(args.p_rev,rev);return {ok:true,state:s.state(++rev)};};
 await s.api.open(7);let active=s.t.active();s.t.startForm(active,'note',null,{});s.nodes.get('avh-note').value='Eigener Text';s.nodes.get('avh-form').oninput({target:s.nodes.get('avh-note')});await s.t.save(active);
 assert.equal(s.nodes.get('avh-note').value,'Eigener Text');assert.equal(active.conflict,true);await s.t.refresh(active);assert.equal(active.draft.baseRev,1);s.nodes.get('avh-rebase').onclick();await s.t.save(active);assert.equal(active.state.rev,3);
 s.t.startForm(active,'note',null,{});s.nodes.get('avh-note').value='Zweite Notiz';s.nodes.get('avh-form').oninput({target:s.nodes.get('avh-note')});await s.t.save(active);assert.equal(active.state.rev,4);assert.deepEqual(s.calls.filter(c=>c.args.p_action==='note').map(c=>c.args.p_rev),[1,2,3]);
});

function ownershipDraft(s,type='sell',buyer=4){
 const a=s.t.active();s.env.db.kunden.push({id:buyer,nachname:'Neuer Halter'});
 s.t.startForm(a,type,type==='sell'?'period':null,type==='sell'?{date:'2026-12-25',buyer,saleCHF:100,warranty:{type:'none'}}:{date:'2026-12-25',purchaseCHF:100});
 if(type==='sell'){s.nodes.get('avh-buyer').value=String(buyer);s.nodes.get('avh-warranty-type').value='none';}
 s.nodes.get('avh-reviewed').checked=true;return a;
}
function promiseDraft(s,buyer){
 const a=s.t.active();s.t.startForm(a,'promise',null,{buyer,kind:'service',qty:1,text:'Nächster Service gratis'});
 for(const [id,v] of Object.entries({'avh-buyer':String(buyer),'avh-promise-kind':'service','avh-promise-state':'active'}))s.nodes.get(id).value=v;
 s.nodes.get('avh-reviewed').checked=true;return a;
}
test('Eigener bestätigter Verkauf und Ankauf warten auf frischen Workshopstand; der folgende Zusageentwurf wird nicht als Fremdänderung gesperrt',async()=>{
 for(const type of ['sell','acquire']){
  const s=setup(),gate=deferred(),started=deferred();let server=s.state(1),writes=0;
  s.env.ahSyncRpc=async(name,args)=>{s.calls.push({name,args});if(args.p_action===type){writes++;server={...s.state(2),ownerRev:2};return {ok:true,state:server};}if(args.p_action==='promise'){writes++;server={...server,rev:3};return {ok:true,state:server};}return server;};
  s.env.ahSyncRefresh=async()=>{started.resolve();await gate.promise;s.env.db.fahrzeuge[0].kundeId=type==='sell'?4:null;s.env.db.fahrzeuge[0].besitzHistory=[{kundeId:type==='sell'?4:null,von:'2026-12-25',bis:null}];};
  await s.api.open(7);const a=ownershipDraft(s,type),saving=s.t.save(a);await started.promise;
  assert.equal(a.busy,true);s.t.startForm(a,'promise',null,{buyer:4});assert.equal(a.draft.type,type,'Kein neuer Entwurf vor bestätigtem Workshopstand');
  gate.resolve();await saving;s.poll(250);assert.equal(a.busy,false);assert.equal(a.ownerConflict,false);assert.equal(a.ownerPending,false);assert.equal(a.state.ownerRev,2);assert.equal(a.draft,null);assert.equal(writes,1);
  if(type==='sell'){promiseDraft(s,4);s.poll(250);assert.equal(a.conflict,false);await s.t.save(a);assert.equal(writes,2);assert.equal(s.calls.filter(c=>c.args.p_action==='promise').length,1);}
 }
});

test('Eine fremde Halteränderung einschliesslich A–B–A während des eigenen Abgleichs bleibt gesperrt und erzeugt keinen zweiten Verkauf',async()=>{
 for(const buyer of [5,4]){
  const s=setup(),gate=deferred(),started=deferred();let server=s.state(1),writes=0;
  s.env.ahSyncRpc=async(name,args)=>{if(args.p_action==='sell'){writes++;server={...s.state(2),ownerRev:2};return {ok:true,state:server};}return server;};
  s.env.ahSyncRefresh=async()=>{started.resolve();await gate.promise;s.env.db.fahrzeuge[0].kundeId=buyer;server={...s.state(4),ownerRev:4};};
  await s.api.open(7);const a=ownershipDraft(s),saving=s.t.save(a);await started.promise;gate.resolve();await saving;
  assert.equal(writes,1);assert.equal(a.state.ownerRev,2,'Eigene erfolgreiche Bestätigung bleibt als gespeichert erkennbar');assert.equal(a.draft,null);assert.equal(a.ownerPending,true);assert.equal(a.ownerConflict,true);assert.match(a.message,/Änderung gespeichert/);
  s.t.startForm(a,'promise',null,{buyer});assert.equal(a.draft,null,'Keine neue Zusage vor bewusstem Halterabgleich');
  s.env.ahSyncRefresh=async()=>{};await s.t.refresh(a);assert.equal(a.state.ownerRev,4);assert.equal(a.ownerPending,false);assert.equal(a.ownerConflict,false);assert.equal(writes,1);
 }
});

test('Fehlender Workshopabgleich nach bestätigtem Verkauf hält neue Zusagen an und bietet keine erneute Anlage an',async()=>{
 const s=setup();let server=s.state(1),writes=0;
 s.env.ahSyncRpc=async(name,args)=>{if(args.p_action==='sell'){writes++;server={...s.state(2),ownerRev:2};return {ok:true,state:server};}return server;};
 s.env.ahSyncRefresh=async()=>{s.env.AH_SYNC.error='Synthetisch offline';};
 await s.api.open(7);const a=ownershipDraft(s);await s.t.save(a);assert.equal(writes,1);assert.equal(a.draft,null);assert.equal(a.ownerPending,true);assert.match(a.message,/nicht erneut anlegen/);s.t.startForm(a,'promise',null,{buyer:4});assert.equal(a.draft,null);
});

test('Verspäteter Workshopabgleich nach Rollen-/Epochenwechsel reaktiviert weder Dialog noch gespeicherten Verkaufsentwurf',async()=>{
 for(const change of [s=>s.env.AH_SYNC.epoch++,s=>s.env.CURRENT_PROFILE.rolle='mechaniker']){
  const s=setup(),gate=deferred(),started=deferred();let server=s.state(1),reads=0;
  s.env.ahSyncRpc=async(name,args)=>{if(args.p_action==='sell'){server={...s.state(2),ownerRev:2};return {ok:true,state:server};}reads++;return server;};s.env.ahSyncRefresh=async()=>{started.resolve();await gate.promise;};
  await s.api.open(7);const a=ownershipDraft(s),saving=s.t.save(a);await started.promise;change(s);s.poll(250);gate.resolve();await saving;assert.equal(s.t.active(),null);assert.equal(s.nodes.get('avh-dialog').innerHTML,'');assert.equal(s.nodes.get('avh-dialog').open,false);assert.equal(reads,1,'Nach Scopewechsel keine weitere private Leseanfrage');
 }
});

test('Gedächtnisansicht ohne aktuelle Fahrzeugzuordnung gibt keinen privaten Zustand zurück',async()=>{
 const s=setup();assert.equal(await s.api.renderMemory(7,3,'Test'),undefined);assert.equal(s.calls.length,0);
 for(const change of [{actor:'b'},{garage:'andere'},{epoch:0},{fid:99},{kid:99}])await s.api.prepareNote({fid:7,kid:3,text:'Prüfen',garage:'g',actor:'a',epoch:1,...change});
 assert.equal(s.calls.length,0);
});

test('Geschützte Gedächtnisanzeige rendert nur eigene Fahrzeugdaten, gibt nichts zurück und verwirft späte Antworten',async()=>{
 const s=setup(),area=s.env.document.createElement('div');area.isConnected=true;s.nodes.set('gm-private-results',area);
 const panel=s.env.document.createElement('div');panel.dataset.ixView='memory';s.nodes.set('aa-panel',panel);
 s.env.ixHub={voiceContext:()=>({fid:7,kid:3})};s.env.ahGarageMemoryCore={tokens:()=>[]};
 s.env.ahSyncRpc=async()=>({...s.state(1),notes:[{text:'Klimacheck',at:'2026-12-25'}],promises:[{buyer:3,text:'Eigene Zusage',remaining:1,eligible:true},{buyer:5,text:'Fremde Zusage',remaining:1,eligible:true},{buyer:3,text:'Abgelaufene Zusage',remaining:1,eligible:false},{buyer:3,text:'Ungeprüfte Zusage',remaining:1},{buyer:3,text:'Eingelöste Zusage',remaining:0,eligible:true}],documents:[{data:'Privater Beleg'}]});
 assert.equal(await s.api.renderMemory(7,3,''),undefined);
 assert.match(area.innerHTML,/Klimacheck/);assert.match(area.innerHTML,/Eigene Zusage/);assert.doesNotMatch(area.innerHTML,/Fremde Zusage|Privater Beleg|Abgelaufene Zusage|Ungeprüfte Zusage|Eingelöste Zusage/);
 const late=deferred();s.env.ahSyncRpc=()=>late.promise;const pending=s.api.renderMemory(7,3,'');
 s.env.AH_SYNC.epoch++;late.resolve({...s.state(2),notes:[{text:'VERALTET'}]});await pending;
 assert.doesNotMatch(area.innerHTML,/VERALTET/);
});
