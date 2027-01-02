const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
function section(a,b,offset=0){
  const start=html.indexOf(a,offset),end=html.indexOf(b,start+a.length);
  assert.ok(start>=0&&end>start,a);return html.slice(start,end);
}
function ticket(channel='wa'){
  return {id:'local-contact',rev:3,channel,dest:channel==='wa'?'41790000001':'ticket@example.test',
    text:'Geprüfter Tickettext',subject:'Geprüfter Betreff'};
}
function appWindow(events){
  const popup={closed:false,location:{replace:url=>events.push(['navigate',url])},close(){this.closed=true;events.push(['close']);}};
  return {popup,window:{open:url=>{events.push(['open',url]);return popup;},location:{}}};
}
function sales(options={}){
  const events=[],app=appWindow(events),k={id:1,vorname:'Ada',nachname:'Beispiel'},f={id:7,kundeId:1};
  const r={key:'a:1',k,f,vkey:'v:7',name:'Ada Beispiel',car:'VW Golf',p:{},
    ok:{wa:true,mail:true},dest:{wa:'41790000999',mail:'old@example.test'},...options.row};
  const campaign={recipients:[r],i:0,ch:options.channel||'wa',message:'Persönlicher Entwurf',title:'Mein Betreff',
    seen:new Set(),template:options.topic?'recall':'offer',recall:!!options.topic};
  if(options.topic)r.recall={kind:options.topic,when:'2026-12-31',dueId:'due',proposalId:'proposal',channel:options.channel||'wa'};
  const nodes={button:{disabled:false,before(){}},review:{checked:options.reviewed!==false},sent:{hidden:true},
    error:{textContent:''},dialog:{open:true}};
  const env={campaign,data:{'a:1':{rev:1,data:{}}},rows:[],selection:new Set(['a:1']),
    db:{kunden:[k],fahrzeuge:[f]},AH_SYNC:{epoch:1,actor:'admin',outbox:[]},
    rebuild:()=>{env.rows=[r];events.push(['rebuild']);},permitted:(r,ch,recall)=>recall?r.recall?.channel===ch:!!r.ok[ch],canSell:()=>options.allowed!==false,$:s=>s.includes('launch')?nodes.button:s.includes('sent')?nodes.sent:
      s==='#vs-contact-reviewed'?nodes.review:s==='dialog'?nodes.dialog:nodes.error,
    labels:{wa:'WhatsApp',mail:'E-Mail'},window:app.window,
    ahSyncRefresh:async()=>events.push(['refresh']),
    ahSyncRpc:async(name)=>{events.push([name]);assert.equal(name,'ah_sales_read');return env.data;},
    ahSyncEqual:(a,b)=>JSON.stringify(a)===JSON.stringify(b),buildRows:()=>[r],
    ahContact:{handoff:async(input,review)=>{events.push(['claim',input,review]);
      if(options.denied)throw Error('Keine Kontaktfreigabe.');options.change?.(env,nodes);return ticket(campaign.ch);},
      confirm:async t=>events.push(['confirm',t])},warn:text=>{nodes.error.textContent=text;},
    problem:e=>e.message,advance:()=>events.push(['advance'])};
  vm.runInNewContext(section('  async function launch() {','  // FILAKS PLUS: frei'),env);
  return {env,events,nodes,campaign,r,...app};
}
test('Direkte Service- und MFK-Einstiege öffnen ausschliesslich die gemeinsame Prüfung',()=>{
  const calls=[],env={ahContact:{open:args=>calls.push(args)}};
  vm.runInNewContext(section('function openServiceErinnerungenModal()','\nfunction ')+
    section('function seOpenKontaktkarte(','\nfunction '),env);
  env.openServiceErinnerungenModal();env.seOpenKontaktkarte('7','MFK');env.seOpenKontaktkarte(8,'Service');
  assert.equal(JSON.stringify(calls),JSON.stringify([{importLegacy:true},{vehicle:7,topic:'mfk',importLegacy:true},
    {vehicle:8,topic:'service',importLegacy:true}]));
});
test('Abholbereit-Panels bieten nur berechtigten Admins den geprüften Auftragskontakt an',()=>{
  for(const admin of [true,false]){
    const a={id:9,kundeId:1,fahrzeugId:7},wrap={style:{}},content={};
    const common={db:{kunden:[{id:1,nachname:'Beispiel',mobile:'079 000 00 00'}],fahrzeuge:[{id:7,modell:'Golf'}]},
      auftrag:a,ahSales:{allowed:()=>admin},ahAbholbereit:()=>true,ahKundeBenachrichtigt:()=>false,esc:String};
    const env={...common,document:{getElementById:id=>id==='a-ki-wrap'?wrap:content}};
    vm.runInNewContext(section('function renderAdminKundeInformieren(','\nfunction adminKiLog('),env);
    env.renderAdminKundeInformieren(a);
    const start=html.indexOf('  // ── 3b. KUNDE INFORMIERT'),end=html.indexOf("  h+=extra('parts'",start);
    const mfs={...common,h:''};vm.runInNewContext(html.slice(start,end),mfs);
    for(const rendered of [content.innerHTML,mfs.h]){
      assert.doesNotMatch(rendered,/wa\.me|mailto:/);
      assert.match(rendered,/tel:0790000000/);
      assert.match(rendered,/Bereits informiert/);
      if(admin)assert.match(rendered,/ahMessage\.open\(9\)/);
      else{assert.doesNotMatch(rendered,/ahMessage/);assert.match(rendered,/Kundendienst kontaktieren/);}
    }
  }
});
test('Verkauf blockiert ungeprüfte Texte und ungeklärte Importzuordnungen',async()=>{
  for(const opts of [{reviewed:false},{row:{key:'f:1'}},{allowed:false}]){
    const s=sales(opts);await s.env.launch();assert.deepEqual(s.events,[]);
  }
});
test('Verkauf verwendet nur Ticketwerte und bestätigt keinen Kontakt beim Öffnen',async()=>{
  const s=sales();await s.env.launch();assert.equal(s.events[0][1],'about:blank');
  const claim=s.events.find(x=>x[0]==='claim');
  assert.equal(claim[1].purpose,'marketing');assert.equal(claim[1].customer,1);assert.equal(claim[1].vehicle,7);
  assert.equal(claim[2].reviewed,true);assert.equal(claim[2].expectedDest,s.r.dest.wa);
  assert.equal(s.events.at(-1)[1],'https://wa.me/41790000001?text='+encodeURIComponent(ticket().text));
  assert.ok(!s.events.some(x=>x[0]==='confirm'));
  const length=s.events.length;await s.env.launch();assert.equal(s.events.length,length);
  await s.env.sent();assert.equal(s.events.filter(x=>x[0]==='confirm').length,1);
  assert.equal(s.events.at(-1)[0],'advance');await s.env.sent();
  assert.equal(s.events.filter(x=>x[0]==='confirm').length,1);
});
test('Konkrete Service- und MFK-Wiederkontakte werden als Termineinladung geprüft',async()=>{
  for(const topic of ['Service','MFK']){
    const s=sales({topic});await s.env.launch();const input=s.events.find(x=>x[0]==='claim')[1];
    assert.equal(input.purpose,'appointment_invite');assert.equal(input.topic,topic.toLowerCase());
    assert.equal(input.dueId,'due');assert.equal(input.due,'2026-12-31');
  }
});
test('Abgelehnte oder veränderte Verkaufsentwürfe verlassen Autohelfer nicht',async()=>{
  for(const opts of [{denied:true},{change:env=>env.campaign.message+=' korrigiert'},
      {change:env=>env.AH_SYNC.actor='other'},{change:env=>env.db.fahrzeuge[0].kundeId=2}]){
    const s=sales(opts);await s.env.launch();assert.ok(s.popup.closed);
    assert.ok(!s.events.some(x=>x[0]==='navigate'));assert.equal(s.nodes.sent.hidden,true);
    assert.ok(s.campaign.message.startsWith('Persönlicher Entwurf'));
  }
});
test('E-Mail verwendet ausschliesslich den freigegebenen Empfänger, Betreff und Text',async()=>{
  const s=sales({channel:'mail'});await s.env.launch();const t=ticket('mail');
  assert.equal(s.window.location.href,'mailto:'+t.dest+'?subject='+encodeURIComponent(t.subject)+'&body='+encodeURIComponent(t.text));
  assert.ok(!s.events.some(x=>x[0]==='open'||x[0]==='confirm'));
});

function draftSnapshot(request,changes={}){
  return {...request,actor:'admin',garage:'garage',revision:7,profileRev:1,invoiceRev:4,blocked:false,stops:[],...changes};
}
function jobMessage(options={}){
  const events=[],app=appWindow(events),go={disabled:false},done={hidden:true,disabled:false};
  const src={k:{id:1},a:{fahrzeugId:7,datum:'2026-12-31'},key:'a:1',sig:'same',dest:{wa:'41790000999',mail:'old@example.test'}};
  const env={go,done,src,handed:null,alive:()=>true,bill:options.bill||null,id:9,share:'',booking:false,
    delay:!!options.delay,ahDelay:{risk:()=>options.risk===false?null:{level:'red'},red:r=>r?.level==='red'||r?.level==='amber'},
    mode:{value:options.delay?'question':'appointment'},language:{value:'de'},ch:{value:'wa'},check:{checked:true},
    body:{value:'Korrigierbarer Text'},subject:{value:'Mein Betreff'},status:{textContent:''},
    modes:{appointment:'Termin bestätigen',ready:'Fahrzeug abholbereit',question:'Rückfrage'},
    db:{fahrzeuge:[{id:7,kundeId:1}]},AH_SYNC:{outbox:[],actor:'admin',garage:'garage',revision:7},window:app.window,
    ahBills:{revision:1,pending:()=>!!options.noSync,isLocal:()=>!!options.local,busy:!!options.busy},
    source:()=>src,address:()=>src.dest.wa,store:{'a:1':{rev:1}},ahAbholbereit:()=>false,
    ahSyncRefresh:async()=>{},ahSyncRpc:async (name,args)=>{
      events.push([name]);
      if(name==='ah_contact_manage'){
        assert.equal(args.p_action,'read');
        if(args.p_data?.draftCheck)return draftSnapshot(args.p_data.draftCheck,options.last);
        return {consents:options.stops===undefined?[]:options.stops};
      }
      return {'a:1':{rev:1,data:{}}};
    },
    ahContact:{handoff:async(input,review)=>{events.push(['claim',input,review]);
      if(options.denied)throw Error('Kontakt gesperrt.');options.change?.(env);return ticket();},
      confirm:async t=>events.push(['confirm',t])},
    rechnungVersand:async(...args)=>{events.push(['bill',...args]);return true;},
    close:()=>events.push(['closed']),showToast(){}};
  src.r={id:options.bill,_rev:4};
  Object.assign(env,{withFile:()=>false,pdfButton:{},delivery:{kind:options.kind||'pdf'},billCurrent:()=>!options.stale});
  const block=section('const ahMessage=(()=>{','const ahBooking=(()=>{');
  const from=block.indexOf('    let preparing=false;'),to=block.indexOf('\n  }\n  return {close,open};',from);
  const stops=section('function riStopped(','function riContactStamp(');
  assert.ok(to>from);vm.runInNewContext(stops+block.slice(from,to),env);
  return {env,events,go,done,...app};
}
test('Auftragsnachricht braucht ein job_message-Ticket und eine tatsächliche Versandbestätigung',async()=>{
  const s=jobMessage();await s.go.onclick();
  const input=s.events.find(x=>x[0]==='claim')[1];
  assert.equal(input.purpose,'job_message');assert.equal(input.topic,'appointment');assert.equal(input.job,9);
  assert.equal(input.customer,1);assert.equal(input.vehicle,7);assert.equal(s.events.find(x=>x[0]==='claim')[2].expectedDest,'41790000999');
  assert.ok(!s.events.some(x=>x[0]==='confirm'));assert.equal(s.done.hidden,false);
  assert.match(s.events.find(x=>x[0]==='navigate')[1],/41790000001/);
  await s.done.onclick();assert.equal(s.events.filter(x=>x[0]==='confirm').length,1);
  assert.ok(!s.events.some(x=>x[0]==='ah_sales_save'));
});
test('Auftragsnachricht blockiert Adapterfehler und verspätete Antworten auf korrigierten Text',async()=>{
  for(const opts of [{denied:true},{change:env=>env.body.value+=' korrigiert'}]){
    const s=jobMessage(opts);await s.go.onclick();assert.ok(s.popup.closed);
    assert.ok(!s.events.some(x=>x[0]==='navigate'||x[0]==='confirm'));assert.equal(s.done.hidden,true);
  }
});
test('Verzögerungsvorlage bleibt im bestehenden Auftragskontakt und sperrt entfallene Warnung',async()=>{
  const stale=jobMessage({delay:true,risk:false});await stale.go.onclick();
  assert.ok(!stale.events.some(x=>x[0]==='claim'||x[0]==='navigate'));assert.ok(stale.popup.closed);
  const s=jobMessage({delay:true});await s.go.onclick();
  const input=s.events.find(x=>x[0]==='claim')[1];
  assert.equal(input.topic,'question');assert.equal(input.purpose,'job_message');
  assert.ok(!s.events.some(x=>x[0]==='confirm'));assert.equal(s.done.hidden,false);
});
test('Rechnungsnachrichten behalten ihren vorhandenen Finanzweg',async()=>{
  const stale=jobMessage({bill:12,stale:true});await stale.go.onclick();
  assert.ok(!stale.events.some(x=>x[0]==='navigate'||x[0]==='bill'));
  const s=jobMessage({bill:12});await s.go.onclick();await s.done.onclick();
  assert.ok(s.events.some(x=>x[0]==='ah_contact_manage'));
  assert.ok(!s.events.some(x=>x[0]==='claim'||x[0]==='confirm'));
  assert.deepEqual(s.events.find(x=>x[0]==='bill'),['bill',12,'whatsapp']);
});
test('Unterbrochener Rechnungsabgleich, lokale Belege und laufende Zahlungen sperren die Übergabe',async()=>{
  for(const issue of ['noSync','local','busy']){
    const s=jobMessage({bill:12,[issue]:true});await s.go.onclick();
    assert.ok(s.popup.closed);
    assert.ok(s.done.hidden);
    assert.ok(!s.events.some(x=>x[0]==='navigate'||x[0]==='bill'));
  }
});
test('Bei STOP oder fehlendem Nachweis gibt es keine Übergabe und keinen Versandvermerk',async()=>{
  for(const stops of [null,[{state:'stop',customer:1,channel:'wa'}]]){
    const s=jobMessage({bill:12,stops});await s.go.onclick();
    assert.ok(s.popup.closed);
    assert.equal(s.done.hidden,true);
    assert.ok(!s.events.some(x=>['navigate','bill','claim','confirm'].includes(x[0])));
  }
});

test('Rechnungsentwurf verlangt den abschliessenden gemeinsamen Serverstand für genau diesen Beleg',async()=>{
  for(const last of [{actor:'other'},{garage:'other'},{customer:'2'},{channel:'mail'},{revision:8},
    {invoice:'13'},{invoiceRev:5},{invoiceRev:null},{profileRev:2},{stops:null},{stops:[null]},
    {blocked:true},{blocked:null},{dest:'41790000001'},{stops:[{state:'stop',channel:'wa',customer:'1'}]}]){
    const s=jobMessage({bill:12,last});await s.go.onclick();
    assert.equal(s.events.filter(x=>x[0]==='ah_contact_manage').length,3);
    assert.ok(s.popup.closed&&s.done.hidden);
    assert.ok(!s.events.some(x=>['navigate','bill','claim','confirm'].includes(x[0])));
  }
});
test('Sperren im Rechnungsdialog zweimal prüfen, auch ohne Änderungsmeldung',async()=>{
  for(const change of ['profile','consent','first','clean','again','retry','offline','session']){
    const s=jobMessage({bill:12}),{env}=s;
    const calls={ah_sales_read:0,ah_contact_manage:0};
    const stop={state:'stop',channel:'wa',customer:1};
    env.AH_SYNC.refreshSerial=1;
    env.ahSyncRpc=async (name,args)=>{
      if(args?.p_data?.draftCheck)return draftSnapshot(args.p_data.draftCheck);
      const n=++calls[name];
      if(name==='ah_sales_read')return {'a:1':{rev:1,data:n===2&&change==='profile'?{wa:stop}:{}}};
      // Die alte Antwort trifft erst nach dem Beginn des nächsten Abgleichs ein.
      if(change==='again'||change==='retry'&&n===2||change==='clean'&&n===1)env.AH_SYNC.refreshSerial++;
      if(change==='offline')env.AH_SYNC.error='offline';
      if(change==='session')env.AH_SYNC.epoch=2;
      return {consents:n===2&&change==='consent'||n===1&&change==='first'?[stop]:[]};
    };
    await s.go.onclick();
    const allowed=change==='clean'||change==='retry';
    assert.equal(s.events.filter(x=>x[0]==='navigate').length,allowed?1:0,change);
    assert.equal(s.done.hidden,!allowed,change);
    assert.equal(calls.ah_sales_read,['offline','session'].includes(change)?1:['retry','again'].includes(change)?3:2,change);
    assert.equal(calls.ah_contact_manage,calls.ah_sales_read);
    assert.ok(!s.events.some(x=>['bill','confirm','claim'].includes(x[0])));
  }
});

// Empfänger und Beleg wie im Versanddialog gemeinsam prüfen, auch ohne neue Revision.
function invoiceSource(){
  const db={kunden:[{id:1,email:'kunde@example.test',emailRechnung:'fibu@example.test',mobile:'079 000 09 99',mobPrefix:'+41'}],
    fahrzeuge:[{id:7,kundeId:1}],auftraege:[{id:9,kundeId:1,fahrzeugId:7}],
    rechnungen:[{id:12,auftragId:9,kundeId:1,_rev:4,bezahlt:0,snapshot:{kunde:{id:1},total:180}}]};
  const env={db,rechnungNr:()=> 'R12',ahAbholbereit:()=>false};
  vm.runInNewContext([
    section('function splitPhone(','function normalizeForWa('),
    section('function customerEmail(','function customerMailFields('),
    section('  function mobile(s) {','  const canSell = '),'const ahSales={contact};',
    section('function riContact(k){','function riContactStamp('),
    section('function ahSyncStable(','function ahSyncBusiness('),
    section('  function source(id,bill){','  async function open(id,{bill=')
  ].join('\n'),env);
  return {db,read:()=>env.source(9,12),stopped:env.riStopped};
}
test('Rechnungsentwurf bindet dieselbe Rechnung, Teilzahlungen und die Kontaktfelder',()=>{
  const {db,read}=invoiceSource(),initial=read(),original=structuredClone(db);
  assert.equal(initial.dest.mail,'fibu@example.test');
  assert.equal(initial.dest.wa,'41790000999');
  db.rechnungen[0]=Object.fromEntries(Object.entries(db.rechnungen[0]).reverse());
  assert.equal(read().sig,initial.sig);
  for(const change of [
    k=>k.emailRechnung='neu@example.test',k=>k.telefon='061 000 00 00',k=>k.telPrefix='+49',k=>k.mobPrefix='+49',
    (_,r)=>r.bezahlt=50,(_,r)=>r.snapshot.total=200
  ]){
    Object.assign(db,structuredClone(original));change(db.kunden[0],db.rechnungen[0]);
    assert.notEqual(read().sig,initial.sig);
  }
});
test('Fremde Empfänger, abweichende Aufträge und inaktive Kunden sperren Rechnungsentwürfe',()=>{
  for(const change of [db=>db.rechnungen[0].snapshot.kunde.id=2,db=>db.auftraege[0].kundeId=2,
    db=>db.rechnungen[0].auftragId=8,db=>db.kunden[0].status='inaktiv',db=>db.rechnungen[0].status='storniert']){
    const {db,read}=invoiceSource();change(db);assert.equal(read(),null);
  }
});
test('Rechnungsadresse und Mobile beachten STOP auch über ein anderes Profil',()=>{
  const {read,stopped}=invoiceSource(),{dest}=read();
  for(const [channel,other] of [['mail',' FIBU@EXAMPLE.TEST '],['wa','0041 79 000 09 99']]){
    const entry={state:'stop',dest:other};
    assert.equal(stopped(1,channel,dest[channel],{'a:2':{data:{[channel]:entry}}},[]),true);
    assert.equal(stopped(1,channel,dest[channel],{},[{...entry,channel,customer:2}]),true);
    assert.equal(stopped(1,channel,dest[channel],{},[{...entry,channel,customer:2,dest:'andere@example.test'}]),false);
  }
});
test('Während der Freigabe geänderte Rechnung ergibt weder EML noch Versandvermerk',async()=>{
  for(const stale of [false,true]){
    const {go,done,events,env}=jobMessage({bill:12});
    Object.assign(env,{ch:{value:'mail'},address:()=>env.src.dest.mail,withFile:()=>true,
      ahInvoicePdf:{create:()=> 'Beispiel-PDF'},ahInvoiceDelivery:{download:({dest})=>events.push(['eml',dest])},
      ahSyncRefresh:async()=>{if(stale)env.source=()=>({...env.src,sig:'changed'});}});
    await go.onclick();
    assert.deepEqual(events.filter(x=>x[0]==='eml'),stale?[]:[['eml','old@example.test']]);
    assert.equal(done.hidden,stale);assert.ok(!events.some(x=>x[0]==='bill'));
    await done.onclick();assert.deepEqual(events.filter(x=>x[0]==='bill'),stale?[]:[['bill',12,'email']]);
  }
});
test('Restbetrag bleibt ein Textentwurf ohne Versandvermerk für das Original',async()=>{
  const {go,done,events}=jobMessage({bill:12,kind:'balance'});
  await go.onclick();assert.ok(events.some(x=>x[0]==='navigate'));assert.equal(done.hidden,true);
  await done.onclick();assert.ok(!events.some(x=>x[0]==='bill'));
});

function tires(options={}){
  const events=[],app=appWindow(events),check={checked:true},text={value:'Reifenbefund Entwurf'},
    confirm={hidden:true},state={value:'open'},info={textContent:'',classList:{add(){}}};
  const row={dataset:{index:'0'},isConnected:true,querySelector:s=>s==='textarea'?text:s==='input'?check:
    s==='.rv-status'?state:s==='[data-action=confirm]'?confirm:null};
  let profile={log:[{topic:'bestehend'}],tireContacts:{other:{state:'ordered'}}},rev=1;
  const c={key:'r:4',safe:true,identity:'same',rev:1,k:{id:1},f:{id:7},r:{id:4},lines:[],wheels:[],profile,
    dest:'41790000999',state:'open'};
  const fresh=()=>({...c,profile,rev});
  const env={busy:false,cases:[c],active:()=>true,rlTodayReady:()=>true,window:app.window,info,AH_SYNC:{actor:'admin'},
    read:async()=>[fresh()],rvCurrent:()=>[fresh()],rvIdentity:()=>options.changedIdentity?'other':'same',
    current:()=>true,states:{open:'Offen',contacted:'Kontaktiert'},draw:msg=>events.push(['draw',msg]),
    ahContact:{handoff:async(input,review)=>{events.push(['claim',input,review]);
      if(options.denied)throw Error('Kontakt gesperrt.');return ticket();},
      confirm:async t=>{events.push(['confirm',t]);profile={...profile,log:[{topic:'zentral bestätigt'},...profile.log],note:'aktuell'};rev++;}},
    ahSyncRpc:async(name,args)=>{events.push([name,args]);assert.equal(name,'ah_sales_save');assert.equal(args.p_rev,rev);return {rev:rev+1};},
    fail:()=>events.push(['fail'])};
  vm.runInNewContext(section('function rvKeyMatches(','// Ende der Reifenauswahl'),env);
  vm.runInNewContext(section('  async function run(action,row,button){','  d.onclick=',html.indexOf('async function openReifenVerkaufsliste()')),env);
  return {env,events,row,check,text,confirm,info,...app};
}
test('Reifenbefund übergibt den Satz und ergänzt bei Bestätigung ausschliesslich den frischen Satzstatus',async()=>{
  const s=tires();await s.env.run('handoff',s.row,{});
  const input=s.events.find(x=>x[0]==='claim')[1];
  assert.equal(input.purpose,'marketing');assert.equal(input.topic,'tire_damage');assert.equal(input.setId,4);
  assert.equal(input.vehicle,7);assert.equal(input.customer,1);assert.equal(s.confirm.hidden,false);
  assert.ok(!s.events.some(x=>x[0]==='confirm'||x[0]==='ah_sales_save'));
  await s.env.run('confirm',s.row,s.confirm);
  const saved=s.events.find(x=>x[0]==='ah_sales_save')[1].p_data;
  assert.equal(saved.note,'aktuell');assert.equal(saved.log.length,2);assert.equal(saved.log[0].topic,'zentral bestätigt');
  assert.equal(saved.tireContacts.other.state,'ordered');assert.equal(saved.tireContacts['r:4'].state,'contacted');
});
test('Reifenbefund stoppt blockierte Freigaben und veränderte Identitäten ohne Textverlust',async()=>{
  for(const opts of [{denied:true},{changedIdentity:true}]){
    const s=tires(opts);await s.env.run('handoff',s.row,{});assert.ok(s.popup.closed);
    assert.ok(!s.events.some(x=>x[0]==='navigate'||x[0]==='confirm'||x[0]==='ah_sales_save'));
    assert.equal(s.text.value,'Reifenbefund Entwurf');assert.equal(s.confirm.hidden,true);
  }
});

test('Reine Saldohinweise und Bestätigungen zählen nicht als Rechnungsversand',async()=>{
  for(const kind of ['legacy','paid','balance']){
    const s=jobMessage({bill:12,kind});await s.go.onclick();await s.done.onclick();
    assert.equal(s.done.hidden,true);assert.ok(!s.events.some(x=>x[0]==='bill'));
  }
});
