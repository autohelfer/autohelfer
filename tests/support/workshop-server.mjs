// Lokaler Integrationstest: echte PostgreSQL-Funktionen, simulierte Auth-/Realtime-Transportschicht.
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {workshopDatabase,seedWorkshop,users,garages} from './workshop-db.mjs';

const database=await workshopDatabase();
const events=new Set();
const profiles={
  [users.admin]:{id:users.admin,garage_id:garages.own,rolle:'admin',aktiv:true,vorname:'Test',nachname:'Leitung'},
  [users.pascal]:{id:users.pascal,garage_id:garages.own,rolle:'mechaniker',vorname:'Pascal',nachname:'Runser'},
  [users.ruben]:{id:users.ruben,garage_id:garages.own,rolle:'mechaniker',vorname:'Ruben',nachname:'Costa'},
  [users.other]:{id:users.other,garage_id:garages.other,rolle:'admin',vorname:'Andere',nachname:'Garage'},
};
if(process.env.AH_TEST_FINANCE==='1'){
  users.finLead=crypto.randomUUID();
  profiles[users.finLead]={id:users.finLead,garage_id:garages.own,rolle:'admin',aktiv:true,vorname:'Test',nachname:'Freigabe'};
  await database.db.query("insert into public.profile(id,garage_id,rolle,aktiv,vorname,nachname) values($1,$2,'admin',true,'Test','Freigabe')",[users.finLead,garages.own]);
}
if(process.env.AH_TEST_PILOT){
  users.pilot='55555555-5555-4555-8555-555555555555';
  profiles[users.pilot]={id:users.pilot,rolle:'admin',aktiv:true,garage_id:null};
  await database.db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'garage@example.test',now())",[users.pilot]);
  await database.db.query("insert into public.profile(id,rolle) values($1,'admin')",[users.pilot]);
}
if(process.env.AH_TEST_PILOT||process.env.AH_TEST_MODES){
  await database.rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:'66666666-6666-4666-8666-666666666666'});
  await database.db.query('insert into ah_billing.books(garage,legacy) values($1,true)',[garages.own]);
}
if(process.env.AH_TEST_FINANCE_LIVE==='1'&&users.finLead&&process.env.AH_TEST_MODES){
  users.finClerk=crypto.randomUUID();
  profiles[users.finClerk]={id:users.finClerk,garage_id:garages.own,rolle:'admin',aktiv:true,vorname:'Test',nachname:'Kundendienst'};
  await database.db.query("insert into public.profile(id,garage_id,rolle,aktiv,vorname,nachname) values($1,$2,'admin',true,'Test','Kundendienst')",[users.finClerk,garages.own]);
  const live=(await database.db.query('select ah_core.operation_provision($1,$2) as g',[garages.own,users.admin])).rows[0].g;
  await database.rpc('ah_operation_start',{p_actor:users.admin,p_base:garages.own,p_live:live,p_settings:{}});
  await database.db.query('insert into ah_billing.finance_access values ($1,$2,true,false),($1,$3,false,true)',[live,users.finClerk,users.finLead]);
  await database.db.query('insert into ah_billing.books(garage,revision,last_id) values($1,1,1) on conflict(garage) do update set revision=1,last_id=1',[live]);
  await database.db.query('insert into ah_billing.bills(garage,id,rev,body) values($1,1,1,$2)',[live,
    {id:1,datum:'2025-12-30',bezahlt:40,bezahltAm:'2025-12-31',zahlungsart:'Bar',status:'ausstehend',total:108.1,kundeId:1,auftragId:1}]);
}else if(process.env.AH_TEST_MODES){
  await database.db.query('select ah_core.operation_provision($1::text,$2::uuid)',[garages.own,users.admin]);
}
const sdk=`
const testProfiles=${JSON.stringify(profiles)};
window.supabase={createClient:()=>({
  auth:{onAuthStateChange:fn=>{window.testAuthEvent=fn;},getSession:async()=>({data:{session:sessionStorage.getItem('test-user')?{user:{id:sessionStorage.getItem('test-user')}}:null}}),
    signUp:async options=>{window.testSignup=options.email;return {data:{session:null}};},signOut:async()=>{}},
  from:table=>({select(){return this;},eq(){return this;},single:async()=>({data:table==='profile'?testProfiles[sessionStorage.getItem('test-user')]:{id:testProfiles[sessionStorage.getItem('test-user')].garage_id,name:'Testgarage'},error:null})}),
  rpc:async(name,args={})=>{const response=await fetch('/__test/rpc',{method:'POST',headers:{'content-type':'application/json','x-test-user':sessionStorage.getItem('test-user')},body:JSON.stringify({name,args})});const result=await response.json();
    if(name==='ah_pilot_accept'&&result.data)testProfiles[sessionStorage.getItem('test-user')].garage_id=result.data.garage;
    return result;},
  channel:()=>{const channel={callbacks:{},eventSource:null,on(event,filter,callback){this.callbacks[filter.table]=callback;return this;},subscribe(callback){this.eventSource=new EventSource('/__test/events');this.eventSource.onmessage=e=>{const msg=JSON.parse(e.data);this.callbacks[msg.table||'ah_workshop_revisions']?.(msg);};setTimeout(()=>callback?.('SUBSCRIBED'),0);return this;}};return channel;},
  removeChannel:async channel=>channel.eventSource?.close()
})};`;

const server=http.createServer(async(request,response)=>{
  try {
    const url=new URL(request.url,'http://localhost');
    if(url.pathname==='/__test/events') {
      response.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache','connection':'keep-alive'});
      response.write(': ready\n\n');events.add(response);request.on('close',()=>events.delete(response));return;
    }
    if(url.pathname==='/__test/sdk.js') {response.writeHead(200,{'content-type':'text/javascript'});response.end(sdk);return;}
    if(url.pathname==='/__test/seed') {response.writeHead(200,{'content-type':'application/json'});response.end(JSON.stringify({data:seedWorkshop(),users}));return;}
    if(url.pathname==='/__test/rpc') {
      const user=request.headers['x-test-user'];
      let body='';for await(const part of request)body+=part;
      const {name,args}=JSON.parse(body);
      if(process.env.AH_TEST_PILOT&&name==='ah_pilot_check'){
        const data=await database.db.transaction(async tx=>{
          await tx.exec('set local role anon');
          return (await tx.query('select public.ah_pilot_check($1) as ok',[args.p_proof])).rows[0].ok;
        });
        response.writeHead(200,{'content-type':'application/json'});response.end(JSON.stringify({data,error:null}));return;
      }
      if(!profiles[user]) {response.writeHead(401,{'content-type':'application/json'});response.end(JSON.stringify({error:{message:'Login required',code:'42501'}}));return;}
      try {
        const data=await database.rpc(name,args,user);
        if(users.finLead&&name==='ah_workshop_import'&&user===users.admin)
          await database.db.query('insert into ah_billing.finance_access(garage,actor,may_approve) values($1,$2,true) on conflict do nothing',[garages.own,users.finLead]);
        response.writeHead(200,{'content-type':'application/json'});response.end(JSON.stringify({data,error:null}));
        // Beim Lesen des Modus und beim Abruf des Echtbetriebs keine weitere Synchronisation auslösen.
        const op=name==='ah_operation_rpc'?args.p_rpc:name;
        const input=name==='ah_operation_rpc'?args.p_args||{}:args;
        if(op==='ah_garage_settings'){
          if(input.p_change){
            const msg={table:'ah_settings_signals',new:{actor:user,live:input.p_garage.startsWith('live-')}};
            for(const target of events)target.write('data: '+JSON.stringify(msg)+'\n\n');
          }
        }else if(!(op==='ah_finance_review'&&input.p_action!=='approve')&&!(op==='ah_registration'&&input.p_action!=='save')&&!(op==='ah_contact_manage'&&['state','read','daily'].includes(input.p_action))&&!(op==='ah_campaign_manage'&&['list','evaluate'].includes(input.p_action))&&!(op==='ah_vehicle_history'&&['read','hint'].includes(input.p_action))&&!(op==='ah_shared'&&!input.p_area)&&!(['ah_workshop_tire_change','ah_vehicle_intake'].includes(op)&&!input.p_data)&&
           !['ah_operation_state','ah_operation_start','ah_dashboard_layout','ah_sales_read','ah_workshop_snapshot','ah_workshop_command_status','ah_invoice_state','ah_approval_manage','ah_approval_customer','ah_cost_sheet','ah_margin_targets','ah_quote_followups','ah_supplier_returns','ah_callbacks','ah_callbacks_v2','ah_subscriptions','ah_garage_archive','ah_book_manage'].includes(op))
          for(const target of events)target.write('data: {}\n\n');
      } catch(error) {response.writeHead(200,{'content-type':'application/json'});response.end(JSON.stringify({data:null,error:{message:error.message,code:error.code}}));}
      return;
    }
    if(['/lib/assist-local.js','/lib/voice-draft.js','/lib/voice-draft-ui.js','/lib/contact-review-ui.js','/lib/contact-review.css',
        '/lib/registration-ui.js','/lib/registration-match.js','/lib/registration-ocr.js','/lib/registration.css',
        '/lib/supplier-returns.js','/lib/supplier-returns.css','/lib/finanzen.js','/lib/finanzen.css',
        '/lib/quote-followup-core.js','/lib/quote-followup.js','/lib/quote-followup.css','/lib/quote-planning.js',
        '/lib/margin-check.js','/lib/margin-check.css',
        '/lib/gap-slots.js','/lib/gap-matches.js','/lib/gap-actions.js','/lib/gap-ui.js','/lib/gap-ui.css',
        '/lib/tire-read.js','/lib/tire-scan.js','/lib/tire-scan.css','/lib/tire-worker.js',
        '/lib/vehicle-history-ui.js','/lib/vehicle-history.css','/lib/vehicle-billing-ui.js','/lib/vehicle-billing.css',
        '/lib/campaign-ui.js','/lib/campaign-ui.css','/lib/marketing-review-ui.js','/lib/marketing-review.css',
        '/lib/mobile-forms-ui.js','/lib/mobile-forms.css'].includes(url.pathname)){response.writeHead(200,{'content-type':url.pathname.endsWith('.css')?'text/css':'text/javascript'});response.end(await readFile(new URL('../..'+url.pathname,import.meta.url)));return;}
    if(/^\/lib\/registration\/[a-z0-9_.-]+\.(?:js|mjs|wasm|gz)$/.test(url.pathname)){
      response.writeHead(200,{'content-type':url.pathname.endsWith('.wasm')?'application/wasm':url.pathname.endsWith('.gz')?'application/gzip':'text/javascript'});
      response.end(await readFile(new URL('../..'+url.pathname,import.meta.url)));return;
    }
    if(/^\/lib\/tyre\/(?:ort\.wasm\.min\.js|ort-wasm-simd-threaded\.(?:mjs|wasm)|en_PP-OCRv(?:3_det_infer|4_rec)\.onnx)$/.test(url.pathname)){
      response.writeHead(200,{'content-type':url.pathname.endsWith('.wasm')?'application/wasm':url.pathname.endsWith('.onnx')?'application/octet-stream':'text/javascript'});
      response.end(await readFile(new URL('../..'+url.pathname,import.meta.url)));return;
    }
    if(url.pathname==='/pilot.html') {response.writeHead(200,{'content-type':'text/html'});response.end(await readFile(new URL('../../pilot.html',import.meta.url)));return;}
    if(url.pathname==='/termin.html') {response.writeHead(200,{'content-type':'text/html'});response.end(await readFile(new URL('../../termin.html',import.meta.url)));return;}
    if(url.pathname==='/freigabe.html') {response.writeHead(200,{'content-type':'text/html'});response.end(await readFile(new URL('../../freigabe.html',import.meta.url)));return;}
    if(url.pathname==='/'||url.pathname==='/index.html') {response.writeHead(200,{'content-type':'text/html'});response.end(await readFile(process.env.AH_TEST_INDEX_PATH||new URL('../../index.html',import.meta.url)));return;}
    response.writeHead(404);response.end();
  } catch(error) {response.writeHead(500);response.end(JSON.stringify({error:String(error)}));}
});
server.listen(0,'127.0.0.1',()=>console.log(JSON.stringify({port:server.address().port})));
process.on('SIGTERM',()=>{for(const response of events)response.end();server.close();void database.close().finally(()=>process.exit());});
