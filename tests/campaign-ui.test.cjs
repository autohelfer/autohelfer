const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../lib/campaign-ui.js'),'utf8');
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function setup(){
 const nodes=new Map(),timers=[],calls=[],reviews=[];let count=0;
 const context={garage:'g',actor:'a',mode:'standard',day:'2026-12-25'},id='00000000-0000-4000-8000-000000000001';
 let group={id,rev:1,key:'a:audience.'+id,version:1,name:'Testgruppe',purpose:'marketing',topic:'campaign',rules:{all:[{field:'vehicle.brand',op:'eq',value:'VW'}],any:[],exclude:[]},sort:{field:'customer.name',dir:'asc'},archived:false,valid:true};
 const fields=[{field:'vehicle.model',type:'text',ops:['eq','ne','contains','is_unknown']},{field:'customer.city',type:'text',ops:['eq','ne','contains','is_unknown']},{field:'vehicle.brand',type:'text',ops:['eq','ne','contains','is_unknown']},{field:'set.stored',type:'boolean',ops:['eq','ne','is_unknown']},{field:'vehicle.km',type:'number',ops:['eq','gte','lte','between','is_unknown']}];
 const row={customer:3,name:'Anna Beispiel',vehicleIds:[7,8],cases:[{vehicle:7,topic:'campaign'},{vehicle:8,topic:'campaign'}],vehicles:[{id:7,brand:'VW',model:'Golf',plate:'TEST7',facts:{purchaseCHF:'PRIVATE_SECRET'}},{id:8,brand:'VW',model:'Polo',plate:'TEST8'}],channel:'wa',destination:'41790000000',language:'de',tone:'sie',eligible:true,reason:'Prüfen',reviewBasis:{version:1,owner:1},tokens:{Anrede:'Grüezi Anna Beispiel',Name:'Anna Beispiel',Fahrzeuge:'VW Golf TEST7, VW Polo TEST8',Garage:'Testgarage'}};
 const evaluation=()=>({...context,group,stats:{persons:1,vehicles:2,eligibleContacts:1,excludedContacts:1,unknownFacts:0},rows:[row],excluded:[{name:'Gesperrter Kontakt',reason:'Abgemeldet'}]});
 const doc={activeElement:null,hidden:false,documentElement:{dataset:{}},getElementById:id=>nodes.get(id)||null};
 class Node{constructor(id=''){this.id=id;this.value='';this.disabled=false;this.hidden=false;this.dataset={};this.isConnected=true;this.classList={contains:()=>true};}
  set innerHTML(html){const before=this.beforeReplace;this.beforeReplace=null;before?.();this.html=html;if(this.id==='acu-root'){for(const id of nodes.keys())if(id.startsWith('acu-')&&id!=='acu-root')nodes.delete(id);for(const m of html.matchAll(/\bid="([^"]+)"/g))nodes.set(m[1],new Node(m[1]));for(const m of html.matchAll(/<input[^>]*id="([^"]+)"[^>]*value="([^"]*)"/g))nodes.get(m[1]).value=m[2];}}
  get innerHTML(){return this.html||'';}querySelector(){return null;}querySelectorAll(){return [];}replaceChildren(){this.html='';}contains(n){return !!n?.id?.startsWith('acu-');}focus(){doc.activeElement=this;}setAttribute(){}scrollIntoView(){}
 }
 nodes.set('acu-root',new Node('acu-root'));nodes.set('page-verkauf',new Node('page-verkauf'));
 const env={document:doc,window:{addEventListener(){}},setInterval:(f,ms)=>timers.push({f,ms}),AH_SYNC:{phase:'ready',actor:'a',garage:'g',epoch:1,outbox:[]},CURRENT_PROFILE:{id:'a',garage_id:'g',rolle:'admin'},CURRENT_USER:{id:'a'},ahStorage:{garage:'g',live:false},m51:{live:()=>false},showPage(){},ahSales:{focusProfile(){}},ahSyncUuid:()=>`00000000-0000-4000-8000-${String(++count+100).padStart(12,'0')}`,
  ahContact:{open:async args=>{reviews.push(args);return true;}},ahSyncRpc:async(name,args)=>{calls.push({name,args});if(args.p_action==='list')return {...context,groups:[group],fields};if(args.p_action==='evaluate')return evaluation();if(args.p_action==='save'){group={...args.p_data,id:args.p_id,rev:args.p_rev+1};return {...context,ok:true,group};}if(args.p_action==='draft')return {...context,ok:true,proposals:[{id:'10000000-0000-4000-8000-000000000001',status:'draft'}]};throw Error('Nicht erlaubte Aktion');}};
 vm.runInNewContext(source.replace('return Object.freeze({mount,open,reset});','globalThis.__test={preview,renderText,record,render,run,prepare,choose,flatRules,draft:()=>draft,selected:()=>selected};return Object.freeze({mount,open,reset});'),env);
 return {env,nodes,calls,reviews,row,evaluation,context,api:env.ahCampaign,t:env.__test,poll:()=>timers.filter(x=>x.ms===250).forEach(x=>x.f())};
}

test('Bestehende Zielgruppe wird frisch ausgewertet, Personen gebündelt und keine Freigabe vorausgewählt',async()=>{
 const s=setup();await s.api.mount();assert.deepEqual(Object.keys(s.api).sort(),['mount','open','reset']);assert.deepEqual(s.calls.map(c=>c.args.p_action),['list','evaluate']);assert.equal(s.t.selected().size,0);assert.match(s.nodes.get('acu-root').innerHTML,/1 Personen · 2 Fahrzeuge/);assert.doesNotMatch(s.nodes.get('acu-root').innerHTML,/PRIVATE_SECRET/);assert.equal(s.nodes.get('acu-prepare').disabled,true);
});
test('Vorlagen personalisieren nur erlaubte Felder, verdoppeln die Anrede nicht und halten Unbekanntes sichtbar',async()=>{
 const s=setup();await s.api.mount();const p=s.t.preview(s.row);assert.match(p.text,/Grüezi Anna Beispiel\n\n/);assert.doesNotMatch(p.text,/Anna Beispiel Anna Beispiel/);assert.equal(p.problem,'');assert.equal(s.t.preview({...s.row,tokens:{...s.row.tokens,Anrede:''}}).problem,'Anrede fehlt.');assert.match(s.t.preview({...s.row,language:null}).problem,/Kundensprache fehlt/);const blocked=s.t.renderText('{purchaseCHF} {interneNotiz}',s.row);assert.equal(blocked.text,'{purchaseCHF} {interneNotiz}');
});
test('Entwurf geht nur nach frischer identischer Auswahl an die bestehende Kontaktprüfung, niemals direkt an approve oder claim',async()=>{
 const s=setup();await s.api.mount();s.t.selected().add('3');await s.t.prepare();assert.deepEqual(s.calls.map(c=>c.args.p_action),['list','evaluate','evaluate','draft']);const draft=s.calls.at(-1).args;assert.equal(draft.p_data.targets.length,1);assert.deepEqual(JSON.parse(JSON.stringify(draft.p_data.targets[0].vehicleIds)),[7,8]);assert.equal(draft.p_data.targets[0].subject,'');assert.equal(s.reviews.length,1);assert.deepEqual([...s.reviews[0].ids],['10000000-0000-4000-8000-000000000001']);assert.equal(s.reviews[0].preselected,undefined);
});
test('Abmeldung oder Terminbuchung nach Auswahl stoppt jeden Kampagnenentwurf',async()=>{
 const s=setup();await s.api.mount();s.t.selected().add('3');const original=s.env.ahSyncRpc;s.env.ahSyncRpc=async(name,args)=>args.p_action==='evaluate'?(s.calls.push({name,args}),{...s.evaluation(),rows:[{...s.row,eligible:false,reason:'Zwischenzeitlich abgemeldet',reviewBasis:{version:2}}]}):original(name,args);await s.t.prepare();assert.equal(s.calls.filter(c=>c.args.p_action==='draft').length,0);assert.equal(s.reviews.length,0);
});

test('Drei Beispiele sind ausschliesslich lokale Entwürfe und boolesche Filter bleiben echte Ja/Nein-Werte',async()=>{
 const s=setup();await s.api.mount();const before=s.calls.length;s.nodes.get('acu-example').value='0';s.nodes.get('acu-use-example').onclick();assert.equal(s.calls.length,before);assert.equal(s.t.draft().id,null);assert.equal(s.t.draft().data.rules.all[1].value,true);
 s.nodes.get('acu-add-field').value='set.stored';s.nodes.get('acu-add').onclick();assert.equal(s.t.flatRules().at(-1).condition.value,true);
});
test('Gruppe speichert nur definierte Regelfelder und hält CAS-Konflikte mit eigenen Angaben sichtbar',async()=>{
 const s=setup();await s.api.mount();s.nodes.get('acu-name').value='Eigene Fassung';s.nodes.get('acu-root').oninput({target:s.nodes.get('acu-name')});
 const original=s.env.ahSyncRpc;s.env.ahSyncRpc=async(name,args)=>{if(args.p_action==='save'){s.calls.push({name,args});assert.equal(Object.hasOwn(args.p_data,'key'),false);assert.equal(Object.hasOwn(args.p_data,'id'),false);throw Error('AH_SALES_CONFLICT');}return original(name,args);};
 await s.t.run();assert.equal(s.t.draft().data.name,'Eigene Fassung');assert.match(s.nodes.get('acu-root').innerHTML,/Gespeicherte und eigene Regeln zuerst vergleichen/);assert.equal(s.nodes.get('acu-run').disabled,true);assert.equal(s.reviews.length,0);
});
test('Blockierte Kontaktprüfung meldet gespeicherte ungeprüfte Vorschläge und öffnet keine zweite Pipeline',async()=>{
 const s=setup();await s.api.mount();s.env.ahContact.open=async args=>{s.reviews.push(args);return false;};s.t.selected().add('3');await s.t.prepare();assert.match(s.nodes.get('acu-root').innerHTML,/Kontaktprüfung noch nicht geöffnet/);assert.equal(s.calls.filter(c=>c.args.p_action==='draft').length,1);await s.t.prepare();assert.equal(s.calls.filter(c=>c.args.p_action==='draft').length,1);
});
test('Verspätete Antworten nach Rollen-, Modus- oder Epochenwechsel füllen keinen Kampagnenbereich nach',async()=>{
 for(const change of [s=>s.env.CURRENT_PROFILE.rolle='mechaniker',s=>s.env.document.documentElement.dataset.m51='test',s=>s.env.AH_SYNC.epoch++]){
  const s=setup(),late=deferred();s.env.ahSyncRpc=()=>late.promise;const mounting=s.api.mount();change(s);s.poll();late.resolve({...s.context,groups:[],fields:[]});await mounting;assert.equal(s.nodes.get('acu-root').innerHTML,'');assert.equal(s.reviews.length,0);
 }
});

test('Vorbereitete persönliche Nachricht bleibt deckungsgleich mit den gespeicherten Vorschlägen',async()=>{
 const s=setup();await s.api.mount();s.nodes.get('acu-root').oninput({target:{dataset:{acuText:'3'},value:'Grüezi Anna, mein geprüfter persönlicher Text.'}});s.t.selected().add('3');await s.t.prepare();const sent=s.calls.find(c=>c.args.p_action==='draft').args.p_data.targets[0].text;
 assert.equal(sent,'Grüezi Anna, mein geprüfter persönlicher Text.');s.nodes.get('acu-root').onclick({target:{closest:()=>({dataset:{acuResetPerson:'3'}})}});assert.equal(s.t.preview(s.row).text,sent);assert.match(s.nodes.get('acu-root').innerHTML,/data-acu-reset-person="3" disabled/);assert.equal(s.calls.filter(c=>c.args.p_action==='draft').length,1);
});
test('Späte Draft-Antwort nach Seitenwechsel öffnet keine Kontaktprüfung über der neuen Aufgabe',async()=>{
 const s=setup();await s.api.mount();s.t.selected().add('3');const late=deferred(),started=deferred(),original=s.env.ahSyncRpc;
 s.env.ahSyncRpc=async(name,args)=>{if(args.p_action==='draft'){started.resolve();return late.promise;}return original(name,args);};const preparing=s.t.prepare();await started.promise;s.nodes.get('acu-root').isConnected=false;s.poll();late.resolve({...s.context,ok:true,proposals:[{id:'10000000-0000-4000-8000-000000000001'}]});await preparing;assert.equal(s.reviews.length,0);
});
test('Leerer E-Mail-Betreff hält den Entwurf bereits in der persönlichen Vorschau an',async()=>{
 const s=setup();await s.api.mount();s.nodes.get('acu-channel').value='mail';s.nodes.get('acu-root').onchange({target:s.nodes.get('acu-channel')});s.row.channel='mail';s.row.destination='anna@example.test';await s.t.run();s.nodes.get('acu-root').oninput({target:{dataset:{acuSubject:'3'},value:''}});assert.equal(s.t.preview(s.row).problem,'E-Mail-Betreff fehlt.');s.t.selected().add('3');await s.t.prepare();assert.equal(s.calls.filter(c=>c.args.p_action==='draft').length,0);
});

test('Bucket-Wechsel ignoriert reentrante Werteereignisse der alten Darstellung und erhält den gespeicherten Regelbaum',async()=>{
 const s=setup();await s.api.mount();const rules=s.t.draft().data.rules;
 rules.all=[{field:'customer.city',op:'eq',value:'Basel'},{field:'vehicle.model',op:'eq',value:'Golf'}];rules.any=[{field:'vehicle.brand',op:'eq',value:'VW'},{field:'vehicle.km',op:'gte',value:180000}];rules.exclude=[];s.t.render();
 const root=s.nodes.get('acu-root'),generation=root.innerHTML.match(/data-acu-generation="(\d+)"/)[1];
 const oldValue={dataset:{acuValue:'1',acuGeneration:generation},value:'Golf',isConnected:true};
 root.beforeReplace=()=>root.onchange({target:oldValue});
 root.onchange({target:{dataset:{acuBucket:'1',acuGeneration:generation},value:'exclude',isConnected:true}});
 root.onchange({target:oldValue});
 assert.equal(rules.any[0].value,'VW');assert.equal(rules.any[1].value,180000);assert.equal(rules.exclude[0].value,'Golf');
 await s.t.run();const saved=s.calls.find(c=>c.args.p_action==='save').args.p_data.rules;
 assert.deepEqual(JSON.parse(JSON.stringify(saved)),{all:[{field:'customer.city',op:'eq',value:'Basel'}],any:[{field:'vehicle.brand',op:'eq',value:'VW'},{field:'vehicle.km',op:'gte',value:180000}],exclude:[{field:'vehicle.model',op:'eq',value:'Golf'}]});
});

test('Gespeicherte Gruppen starten mit kompakten Details; neue Regeln öffnen nur die bewusste Bearbeitung',async()=>{
 const s=setup();await s.api.mount();let html=s.nodes.get('acu-root').innerHTML;
 assert.match(html,/<details id="acu-definition" >/);assert.match(html,/<details id="acu-filter-details" >/);assert.match(html,/Gewählte Bedingungen \(1\)/);
 s.nodes.get('acu-add-field').value='vehicle.model';s.nodes.get('acu-add').onclick();assert.equal(s.nodes.get('acu-filter-details').open,true);
 s.nodes.get('acu-example').value='1';s.nodes.get('acu-use-example').onclick();s.nodes.get('acu-guard-discard').onclick();
 assert.equal(s.t.draft().data.rules.all[2].field,'vehicle.topicContacted');assert.equal(s.t.draft().data.rules.all[2].value,false);
 html=s.nodes.get('acu-root').innerHTML;assert.match(html,/<details id="acu-definition" open>/);assert.match(html,/<details id="acu-filter-details" open>/);
});
