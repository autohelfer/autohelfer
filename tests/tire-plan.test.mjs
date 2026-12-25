import {test,before,beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

let w,today,when;
const plan=(extra={})=>({version:1,source:'stock',setId:1,season:'winter',kind:'komplett',balance:false,...extra});
const brought=(extra={})=>plan({source:'brought',setId:null,season:null,...extra});
const wheel=(id=1,extra={})=>({id,kundeId:1,fahrzeugId:1,status:'eingelagert',saison:'winter',umfang:'komplett',
  einlagerungsNr:'100'+id,regal:'A'+id,datumEin:today,zustand:'ok',pruefDatum:today,...extra});
const snap=(user=users.admin)=>w.rpc('ah_workshop_snapshot',{},user);
const stock=async()=> (await w.rpc('ah_shared')).areas.tires;
const put=async rows=>w.rpc('ah_shared',{p_area:'tires',p_rev:(await stock())?.rev||0,p_value:{rows,next:2001,max:70}});
async function patch(kind,id,fields,user=users.admin){
  const before=(await snap()).data[kind].find(x=>x.id===id),after={...before,...fields};
  return w.rpc('ah_workshop_patch',{p_operations:[{kind,id,before,after}],p_request_id:randomUUID()},user);
}
const job=(fields,user)=>patch('auftraege',1,fields,user);
const settings=(p_rev,p_change,p_garage=garages.own,user=users.admin)=>
  w.rpc('ah_garage_settings',{p_actor:user,p_garage,p_rev,p_change},user);
const contact=(p_action,p_data={},extra={})=>w.rpc('ah_contact_manage',{
  p_action,p_data,...(!['daily','read','state'].includes(p_action)?{p_request:randomUUID()}:{}),...extra});
const prep=(a,r)=>JSON.stringify([a.id,a.datum,a.kundeId,a.fahrzeugId,r.id,r.einlagerungsNr,r.kundeId,r.fahrzeugId,
  r.saison,r.umfang,r.regal||r.regalManuell||'',r.datumEin||'']);
const preview=(user=users.pascal)=>w.rpc('ah_workshop_tire_change',{p_order_id:1},user);
const finish=(p_data,user=users.pascal,request=randomUUID())=>w.rpc('ah_workshop_tire_change',{p_order_id:1,p_data,p_request_id:request},user);
async function link(hours=1,at=when+' 08:00'){
  const s=await snap(),token=randomBytes(32).toString('hex');
  const result=await w.rpc('ah_book_manage',{p_action:'create',p_job:1,p_data:{token,revision:s.revision,
    company:'Lokale Testgarage',mechanic:'Pascal Runser',hours,slots:[{at,capacity:8.5}]}});
  assert.equal(result.valid,true);return token;
}
const customer=(token,at=null)=>w.db.transaction(async tx=>{
  await tx.exec('set local role anon');return (await tx.query('select public.ah_book_customer($1,$2) as result',[token,at])).rows[0].result;
});
before(async()=>{
  w=await workshopDatabase();
  today=(await w.db.query("select (clock_timestamp() at time zone 'Europe/Zurich')::date::text as day")).rows[0].day;
  let offset=3;while([0,6].includes(new Date(Date.parse(today+'T12:00Z')+offset*86400000).getUTCDay()))offset++;
  when=new Date(Date.parse(today+'T12:00Z')+offset*86400000).toISOString().slice(0,10);
  await w.rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()});
  await w.rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()},users.other);
  await w.db.query("select set_config('request.jwt.claim.sub',$1,false)",[users.admin]);
});
beforeEach(async()=>{
  await w.db.exec('truncate ah_contacts.campaign_targets,ah_contacts.requests,ah_contacts.events,ah_contacts.proposals,ah_contacts.dues,ah_contacts.consents,ah_contacts.settings,ah_contacts.days;delete from public.ah_sales;delete from ah_core.resources;delete from ah_core.garage_settings_history;delete from ah_core.garage_settings;');
  const seed=seedWorkshop();seed.kunden[0].email='muster@example.test';
  for(const a of seed.auftraege)Object.assign(a,{datum:when,status:'storniert'});
  Object.assign(seed.auftraege[0],{status:'geplant',beschreibung:'Radwechsel'});
  await w.db.query('update public.ah_workshops set document=$1::jsonb,revision=revision+1 where garage_id=$2',[JSON.stringify(seed),garages.own]);
});
after(async()=>w.close());

test('Zeiten sind gemeinsame ganze Minuten; nur fehlendes d verwendet gekennzeichnete Altstandards',async()=>{
  const read=async()=> (await w.db.query('select ah_core.tire_durations($1) as d',[garages.own])).rows[0].d;
  assert.deepEqual(await read(),{values:{wheel:30,tyre:45,stock:15,balance:15},legacy:true});
  const d={wheel:20,tyre:40,stock:0,balance:10},a=await settings(0,{d});
  assert.deepEqual(await read(),{values:d,legacy:false});
  assert.deepEqual(a.history[0].fields.sort(),['d.balance','d.stock','d.tyre','d.wheel']);
  assert.equal((await settings(a.rev,{d})).rev,a.rev);
  for(const bad of [null,[],{}, {...d,other:1},{...d,balance:null},{...d,wheel:0},{...d,tyre:241},
    {...d,wheel:'20'},{...d,balance:-1},{...d,stock:0.5}]){
    await assert.rejects(settings(a.rev,{d:bad}),/AH_SETTINGS_INVALID/);
  }
  await assert.rejects(settings(0,{d}),/AH_SETTINGS_CONFLICT/);
  await assert.rejects(settings(a.rev,{d},garages.own,users.pascal),/AH_SETTINGS_DENIED/);
  await assert.rejects(settings(0,{d},garages.other),/AH_SETTINGS_DENIED/);
  await w.db.query("update ah_core.garage_settings set data=jsonb_set(data,'{d}','null') where garage=$1",[garages.own]);
  await assert.rejects(read(),/AH_TIRE_DURATIONS_INVALID/);
});
test('Zwei Sätze benötigen einen konkreten Plan; Speichern und Wiederholung bewegen keine Räder',async()=>{
  await put([wheel(),wheel(2)]);const before=await stock();
  const current=await snap(),old=current.data.auftraege[0],after={...old,reifenPlan:plan({setId:2})},request=randomUUID();
  const args={p_request_id:request,p_operations:[{kind:'auftraege',id:1,before:old,after}]};
  const first=await w.rpc('ah_workshop_patch',args);assert.deepEqual(first.data.auftraege[0].reifenPlan,plan({setId:2}));
  assert.equal((await w.rpc('ah_workshop_patch',args)).revision,first.revision);assert.deepEqual(await stock(),before);
  assert.equal(first.data.auftraege[0].quickService,undefined);
});
test('Vorhandene ungültige Pläne werden nicht zu Textheuristik oder unbekannter Auswahl',async()=>{
  await put([wheel()]);
  const missing=plan();delete missing.balance;
  for(const p of [null,[],1,{},missing,plan({version:2}),plan({setId:null}),plan({setId:'1'}),plan({setId:-1}),
    plan({setId:'falsch'}),plan({source:'auto'}),plan({season:null}),plan({kind:'auto'}),plan({balance:1}),plan({extra:1}),brought({setId:1})]){
    await assert.rejects(job({reifenPlan:p}),/AH_TIRE_PLAN_INVALID/,JSON.stringify(p));
  }
  assert.equal(Object.hasOwn((await snap()).data.auftraege[0],'reifenPlan'),false);
  await job({reifenPlan:brought()});
  assert.deepEqual((await snap()).data.auftraege[0].reifenPlan,brought());
});
test('Aktueller Satz, Halter, Fahrzeug, VIN, Saison und Ausführung werden serverseitig geprüft',async()=>{
  for(const row of [wheel(2),wheel(1,{kundeId:999}),wheel(1,{fahrzeugId:2}),wheel(1,{status:'ausgegeben'}),
    wheel(1,{geloescht:true}),wheel(1,{saison:'sommer'}),wheel(1,{umfang:'reifen'}),wheel(1,{vin:'TESTVIN-ANDERS'})]){
    await put([row]);await assert.rejects(job({reifenPlan:plan()}),/AH_TIRE_PLAN_INVALID/);
  }
  await put([wheel()]);await patch('fahrzeuge',1,{vin:'SYNTHETISCHE-VIN'});
  await patch('fahrzeuge',2,{vin:'SYNTHETISCHE-VIN'});
  await assert.rejects(job({reifenPlan:plan()}),/AH_TIRE_PLAN_INVALID/);
  await patch('fahrzeuge',2,{vin:''});await patch('fahrzeuge',1,{besitzHistory:[{kundeId:999,von:today}]});
  await assert.rejects(job({reifenPlan:plan()}),/AH_TIRE_PLAN_INVALID/);
});
test('Zweites Gerät ändert Halter oder Bestand vor Speicherung; fremde Rollen ändern keinen Plan',async()=>{
  await put([wheel()]);const before=(await snap()).data.auftraege[0];
  await patch('fahrzeuge',1,{kundeId:999});
  const save=()=>w.rpc('ah_workshop_patch',{p_request_id:randomUUID(),p_operations:[{kind:'auftraege',id:1,before,after:{...before,reifenPlan:plan()}}]});
  await assert.rejects(save(),/AH_TIRE_PLAN_INVALID/);
  await patch('fahrzeuge',1,{kundeId:1});await put([wheel(1,{umfang:'reifen'})]);
  await assert.rejects(save(),/AH_TIRE_PLAN_INVALID/);
  await put([wheel()]);await assert.rejects(job({reifenPlan:plan()},users.pascal),/AH_ADMIN_REQUIRED/);
  await job({reifenPlan:plan()});await assert.rejects(job({reifenPlan:brought()},users.pascal),/AH_ADMIN_REQUIRED/);
});
test('Explizit mitgebrachter Gastsatz bleibt ein Terminplan bis zur sicheren Zuordnung',async()=>{
  await job({kundeId:null,fahrzeugId:null,schnellinfo:'Lokaler Gast, Radwechsel',reifenPlan:brought()});
  await assert.rejects(preview(users.admin),/AH_TIRE_CHECK|AH_TIRE_REVIEW/);
  await assert.rejects(job({reifenPlan:plan()}),/AH_TIRE_PLAN_INVALID/);
});
async function preparedTwo(){
  const rows=[wheel(),wheel(2)];await put(rows);
  await job({status:'in_arbeit',datum:today,beschreibung:'Service und Radwechsel',reifenPlan:plan({setId:2})});
  const a=(await snap()).data.auftraege[0];for(const r of rows)r.bereitstellung=prep(a,r);
  await put(rows);return rows;
}
test('Digitaler Wechsel verwendet genau den gewählten vorbereiteten Satz und bleibt wiederholbar',async()=>{
  await preparedTwo();const view=await preview();
  assert.equal(view.prepared.id,2);assert.equal(view.canStore,true);
  const before=await stock();
  await assert.rejects(finish({revision:view.revision,stockRev:view.stockRev,setId:1,mounted:'winter',store:'none'}),/AH_TIRE_REVIEW/);
  assert.deepEqual(await stock(),before);
  const data={revision:view.revision,stockRev:view.stockRev,setId:2,mounted:'winter',store:'none'},request=randomUUID();
  const first=await finish(data,users.pascal,request),rows=(await stock()).value.rows;
  assert.equal(rows.find(r=>r.id===1).status,'eingelagert');assert.equal(rows.find(r=>r.id===2).status,'ausgegeben');
  assert.equal(rows.find(r=>r.id===2).einlagerungsNr,'1002');
  assert.equal(first.data.auftraege[0].reifenwechsel.setId,2);
  const after=await stock();assert.equal((await finish(data,users.pascal,request)).revision,first.revision);
  assert.deepEqual(await stock(),after);
});
test('Geänderter Lagerstand und eine alte Bereitstellung verhindern die tatsächliche Bewegung',async()=>{
  const rows=await preparedTwo(),view=await preview();
  await put(rows.map(r=>r.id===2?{...r,bemerkung:'Auf Gerät B geprüft'}:r));
  const data={revision:view.revision,stockRev:view.stockRev,setId:2,mounted:'winter',store:'none'};
  await assert.rejects(finish(data),/AH_CONFLICT/);
  await put(rows.map(r=>r.id===2?{...r,regal:'B9'}:r));
  const fresh=await preview();assert.equal(fresh.prepared,null);assert.equal(fresh.canStore,false);
  await assert.rejects(finish({...data,revision:fresh.revision,stockRev:fresh.stockRev}),/AH_TIRE_REVIEW/);
  assert.equal((await stock()).value.rows.find(r=>r.id===2).status,'eingelagert');
});
test('Mitgebrachter Satz umgeht den Schutz gegen Ersteinlagerung bei bestehendem Bestand nicht',async()=>{
  await put([wheel(),wheel(2)]);await job({status:'in_arbeit',datum:today,reifenPlan:brought({season:'winter'})});
  const view=await preview();assert.equal(view.prepared,null);assert.equal(view.canStore,false);
  const before=await stock();
  await assert.rejects(finish({revision:view.revision,stockRev:view.stockRev,setId:null,mounted:'winter',store:'sommer',
    returnId:'new',umfang:'komplett',profiles:['5','5','5','5'],replace:false,slot:'Z1'}),/AH_TIRE_REVIEW/);
  assert.deepEqual(await stock(),before);
  const result=await finish({revision:view.revision,stockRev:view.stockRev,setId:null,mounted:'winter',store:'none'});
  assert.equal(result.data.auftraege[0].status,'fertig');assert.deepEqual(await stock(),before);
});
test('Montiermaschine nutzt den typisierten Umfang; reine Kompletträder brauchen sie nicht',async()=>{
  const needs=async a=>(await w.db.query('select ah_approvals.needs_tire_machine($1::jsonb) as value',[JSON.stringify(a)])).rows[0].value;
  assert.equal(await needs({status:'geplant',beschreibung:'Service',reifenPlan:brought({kind:'reifen'})}),true);
  assert.equal(await needs({status:'geplant',beschreibung:'Reifenwechsel',reifenPlan:brought()}),false);
  assert.equal(await needs({status:'geplant',beschreibung:'Radwechsel',reifenPlan:brought(),positionen:[{typ:'arbeit',beschreibung:'Pneus vorne montieren'}]}),true);
  assert.equal(await needs({status:'geplant',beschreibung:'Reifenwechsel',reifenPlan:null}),null);
  assert.equal(await needs({status:'geplant',beschreibung:'Reifenwechsel'}),true);
});
test('20, 40 und 50 Minuten bleiben mit sechs abgerundeten Stundenstellen exakt in Kapazität und Raster',async()=>{
  const doc=(await snap()).data;
  for(const minutes of [20,40,50]){
    const h=Math.floor(minutes/60*1e6)/1e6,a={...doc.auftraege[0],reifenPlan:brought({kind:'reifen'}),geplantH:h};
    const value=(await w.db.query('select ah_approvals.available($1::jsonb,$2::jsonb,$3,$4::numeric,$5::jsonb) as value',[
      JSON.stringify(doc),JSON.stringify(a),'Pascal Runser',h,JSON.stringify({at:when+' 08:00',capacity:1})
    ])).rows[0].value;
    assert.equal(value,true,String(minutes));assert.equal(Math.ceil(h*60),minutes);
    await job({reifenPlan:brought({kind:'reifen'}),geplantH:h});
    assert.deepEqual((await customer(await link(h))).slots,[when+' 08:00']);
  }
  const other={...doc.auftraege[1],mechanikerName:'Ammar Demir',status:'geplant',datum:when,ankunft:'08:00',geplantH:0.666666,reifenPlan:brought({kind:'reifen'})};
  const a={...doc.auftraege[0],reifenPlan:brought({kind:'reifen'})};
  const check=async at=>(await w.db.query('select ah_approvals.available($1::jsonb,$2::jsonb,$3,$4::numeric,$5::jsonb) as value',[
    JSON.stringify({...doc,auftraege:[a,other]}),JSON.stringify(a),'Pascal Runser',0.333333,JSON.stringify({at:when+' '+at,capacity:1})
  ])).rows[0].value;
  assert.equal(await check('08:40'),true);assert.equal(await check('08:39'),false);
});
test('Bestehender Kundenlink bleibt ohne Plan gültig; neuer Plan entwertet ihn und bewegt beim Buchen nichts',async()=>{
  const oldToken=await link();assert.deepEqual((await customer(oldToken)).slots,[when+' 08:00']);
  await put([wheel()]);await job({reifenPlan:plan()});assert.equal(await customer(oldToken),null);
  const token=await link(),before=await stock();
  assert.equal((await customer(token,when+' 08:00')).chosen,when+' 08:00');assert.deepEqual(await stock(),before);
  assert.equal((await snap()).data.auftraege[0].reifenPlan.setId,1);
});
test('Kundenlink prüft Bestand und Halter unmittelbar vor Buchung erneut',async()=>{
  await put([wheel()]);await job({reifenPlan:plan()});const token=await link(),revision=(await snap()).revision;
  await put([wheel(1,{umfang:'reifen'})]);const changed=await stock();
  assert.equal(await customer(token,when+' 08:00'),null);assert.equal((await snap()).revision,revision);assert.deepEqual(await stock(),changed);
  await put([wheel()]);await patch('fahrzeuge',1,{kundeId:999});
  assert.equal(await customer(token,when+' 08:00'),null);
});
test('Privathelfer sind nicht direkt aufrufbar und Test-/Echtplanungen bleiben getrennt',async()=>{
  for(const sql of ["select ah_core.tire_plan_shape('{}')","select ah_core.tire_durations($1)",
    "select ah_core.tire_plan_current($1,'{}','{}')","select ah_core.planned_tire_set('{}')",
    "select ah_core.tire_damage_proof('{}')","select ah_core.tire_damage_basis($1,'{}')"]){
    await assert.rejects(w.authenticated(users.admin,tx=>tx.query(sql,sql.includes('$1')?[garages.other]:[])),/permission denied/);
  }
  const live=(await w.db.query('select ah_core.operation_provision($1,$2) as g',[garages.own,users.admin])).rows[0].g;
  await w.rpc('ah_operation_start',{p_actor:users.admin,p_base:garages.own,p_live:live,p_settings:{}});
  const liveCall=(p_rpc,p_args)=>w.rpc('ah_operation_rpc',{p_actor:users.admin,p_garage:live,p_rpc,p_args});
  await liveCall('ah_workshop_reserve_ids',{p_request_id:randomUUID()});
  await put([wheel()]);const seed=seedWorkshop();
  const ops=[['kunden',seed.kunden[0]],['fahrzeuge',seed.fahrzeuge[0]],['auftraege',{...seed.auftraege[0],reifenPlan:plan()}]]
    .map(([kind,after])=>({kind,id:after.id,before:null,after}));
  await assert.rejects(liveCall('ah_workshop_patch',{p_operations:ops,p_request_id:randomUUID()}),/AH_TIRE_PLAN_INVALID/);
  assert.equal(Object.hasOwn((await snap()).data.auftraege[0],'reifenPlan'),false);
});
async function marketing(){
  await contact('consent',{customer:1,purpose:'marketing',channel:'mail',state:'ok',dest:'muster@example.test',source:'Im lokalen Test geprüft',attested:true},{p_rev:0});
  await put([wheel(1,{zustand:'nok',handlungsbedarf:'Ersatz vorne notwendig',ersatzbedarf:true,ersatzAchse:'front',breite:'225',quer:'45',rad:'R18'})]);
}
const damage=()=>contact('draft',{purpose:'marketing',customer:1,vehicle:1,topic:'tire_damage',setId:1,channel:'mail',
  text:'Grüezi, bitte den dokumentierten Reifenbefund prüfen.',subject:'Lokale Reifenofferte',language:'de'},{p_rev:0});
async function approvedDamage(){
  const d=(await damage()).proposal;assert.equal(d.status,'draft');
  const r=await contact('approve',{reviewed:true},{p_id:d.id,p_rev:d.rev});assert.equal(r.ok,true);return r.proposal;
}
async function sales(decisions){
  const p=(await w.rpc('ah_sales_read'))['a:1'];
  return w.rpc('ah_sales_save',{p_key:'a:1',p_rev:p?.rev||0,p_data:{...p?.data,tireContacts:decisions}});
}
const caseKey=(tag='radsatz',sid=1)=>JSON.stringify(tag==='radsatz'?[tag,1,1,sid]:tag==='lager'?[tag,1,1,sid,'1001','winter',today]:[tag,1,1,sid,'1001',today]);
test('Kundenentscheid zwischen Freigabe und Übergabe bindet kanonische und genaue alte Satzreferenzen',async()=>{
  await marketing();
  for(const tag of ['radsatz','lager','montiert']){
    const row=await approvedDamage();await sales({[caseKey(tag)]:{state:'declined',at:today,reason:'Im lokalen Test abgelehnt'}});
    const current=(await contact('read')).proposals.find(p=>p.id===row.id);
    assert.equal(current.status,'invalidated');
    const result=await contact('claim',{}, {p_id:current.id,p_rev:current.rev});assert.equal(result.handoff,undefined);
    await sales({});
  }
  await sales({[caseKey('radsatz',2)]:{state:'declined'}});
  assert.equal((await damage()).proposal.status,'draft','Ein anderer Satz sperrt diesen Befund nicht');
  for(const state of ['ordered','unknown',null]){
    await sales({[caseKey()]:{state}});assert.equal((await damage()).proposal.status,'review');
  }
  await sales({[caseKey()]:{state:'open'},[caseKey('lager')]:{state:'followup'}});
  assert.equal((await damage()).proposal.status,'review','Widersprüchliche Altstände werden nicht ausgewählt');
  await sales({[caseKey()]:{state:'sent',at:new Date().toISOString()}});
  assert.equal((await damage()).proposal.status,'review','Ein bekannter neuer Reifenkontakt wahrt den Zweckabstand');
  await sales({[caseKey()]:{state:'sent',at:new Date(Date.parse(today+'T12:00Z')-40*86400000).toISOString()}});
  assert.equal((await damage()).proposal.status,'draft');
});
test('Offerte bleibt zulässig, ihre Änderung entwertet Freigaben und umgewandelter Auftrag sperrt Ansprache',async()=>{
  await marketing();await patch('auftraege',2,{status:'offerte',kundeId:1,fahrzeugId:1,reifenOfferte:caseKey(),positionen:[{typ:'arbeit',beschreibung:'Reifenmontage',menge:1,preis:80}]});
  let row=await approvedDamage();
  await patch('auftraege',2,{positionen:[{typ:'arbeit',beschreibung:'Reifenmontage',menge:1,preis:90}]});
  let current=(await contact('read')).proposals.find(p=>p.id===row.id);assert.equal(current.status,'invalidated');
  assert.equal((await contact('claim',{}, {p_id:current.id,p_rev:current.rev})).handoff,undefined);
  row=await approvedDamage();await patch('auftraege',2,{status:'geplant'});
  current=(await contact('read')).proposals.find(p=>p.id===row.id);assert.equal(current.status,'invalidated');assert.match(current.reason,/Auftrag\/Einbau/);
  assert.equal((await contact('claim',{}, {p_id:current.id,p_rev:current.rev})).handoff,undefined);
});
test('Gebuchter Wechsel ohne Reifenofferte unterdrückt die Einladung, lässt den Befund intern offen',async()=>{
  await marketing();const row=await approvedDamage();
  await job({beschreibung:'Radwechsel',reifenPlan:plan(),quickService:{kind:'rad',setId:2}});
  const current=(await contact('read')).proposals.find(p=>p.id===row.id);assert.equal(current.status,'approved');
  await contact('consent',{customer:1,purpose:'appointment_invite',channel:'mail',state:'ok',dest:'muster@example.test',source:'Im lokalen Test geprüft',attested:true},{p_rev:0});
  await contact('due',{customer:1,vehicle:1,topic:'wheels',setId:1,state:'date',due:today,source:'manual',attested:true},{p_rev:0});
  const daily=await contact('daily');assert.equal(daily.proposals.find(p=>p.purpose==='appointment_invite').status,'suppressed');
  assert.equal(daily.proposals.find(p=>p.id===row.id).status,'approved');
});
test('Initialimport und weitere Dokument-Schreibwege können das Planschema nicht umgehen',async()=>{
  const actor=randomUUID(),garage=randomUUID();
  await w.db.query("insert into public.profile(id,garage_id,rolle,vorname,nachname) values($1,$2,'admin','Import','Test')",[actor,garage]);
  const seed=seedWorkshop();seed.auftraege[0].reifenPlan=null;
  await assert.rejects(w.rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()},actor),/AH_TIRE_PLAN_INVALID/);
  seed.auftraege[0].reifenPlan=brought();
  assert.deepEqual((await w.rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()},actor)).data.auftraege[0].reifenPlan,brought());
  await assert.rejects(w.db.query("update public.ah_workshops set document=jsonb_set(document,'{auftraege,0,reifenPlan}','null') where garage_id=$1",[garages.own]),/AH_TIRE_PLAN_INVALID/);
});
test('Upgrade erhält alte Dokumente, Einstellungen und bereits erstellte Kundenlinks exakt',async()=>{
  const prior=new PGlite();
  try{
    const helper=await readFile(new URL('./support/workshop-db.mjs',import.meta.url),'utf8');
    await prior.exec(helper.match(/await db\.exec\(\x60([\s\S]*?)\x60\);/)[1]);
    await prior.query("insert into public.profile(id,garage_id,rolle,vorname,nachname) values($1,$2,'admin','Upgrade','Test')",[users.admin,garages.own]);
    const folder=new URL('../supabase/migrations/',import.meta.url),file='20261225221811_crm_tire_plan.sql';
    for(const f of (await readdir(folder)).filter(f=>f.endsWith('.sql')&&f<file).sort())await prior.exec(await readFile(new URL(f,folder),'utf8'));
    const run=(sql,args=[])=>prior.transaction(async tx=>{
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[users.admin]);await tx.exec('set local role authenticated');
      return (await tx.query(sql,args)).rows[0].result;
    });
    const seed=seedWorkshop();for(const a of seed.auftraege)Object.assign(a,{datum:when,status:'storniert'});
    Object.assign(seed.auftraege[0],{status:'geplant'});
    const snapshot=await run('select public.ah_workshop_import($1::jsonb,$2::uuid) as result',[JSON.stringify(seed),randomUUID()]);
    const p={t16:null,t18:null,t19:null,r18:null,r19:null,wheel:null,tyre:null,oil:null,small:null};
    await run('select public.ah_garage_settings($1,$2,0,$3::jsonb) as result',[garages.own,users.admin,JSON.stringify({p})]);
    const token=randomBytes(32).toString('hex');
    await run("select public.ah_book_manage('create',1,$1::jsonb) as result",[JSON.stringify({token,revision:snapshot.revision,
      company:'Lokaler Upgradetest',mechanic:'Pascal Runser',hours:1,slots:[{at:when+' 08:00',capacity:8.5}]})]);
    const before=(await prior.query('select document,revision from public.ah_workshops where garage_id=$1',[garages.own])).rows[0];
    const basis=(await prior.query('select basis from ah_approvals.bookings')).rows[0].basis;assert.equal(basis.length,14);
    await prior.exec(await readFile(new URL(file,folder),'utf8'));
    assert.deepEqual((await prior.query('select document,revision from public.ah_workshops where garage_id=$1',[garages.own])).rows[0],before);
    assert.deepEqual((await prior.query('select ah_approvals.plan($1::jsonb) as p',[JSON.stringify(seed.auftraege[0])])).rows[0].p,basis);
    const updated=await run('select public.ah_garage_settings($1,$2,1,$3::jsonb) as result',[garages.own,users.admin,JSON.stringify({d:{wheel:20,tyre:40,stock:0,balance:10}})]);
    assert.deepEqual(updated.data.p,p);assert.equal(updated.data.d.wheel,20);
    const view=(await prior.query('select public.ah_book_customer($1,null) as result',[token])).rows[0].result;
    assert.deepEqual(view.slots,[when+' 08:00']);assert.equal(view.chosen,null);
  }finally{await prior.close();}
});
test('Neue positive Minutenwerte werden nicht durch das alte Viertelstundenminimum ersetzt',async()=>{
  await job({reifenPlan:brought()});
  const token=await link(0.016666);
  assert.deepEqual((await customer(token)).slots,[when+' 08:00']);
  const a=(await snap()).data.auftraege[0];
  const legacy=(await w.db.query('select ah_approvals.plan($1::jsonb) as p',[JSON.stringify({...a,reifenPlan:undefined})])).rows[0].p;
  const presentNull=(await w.db.query('select ah_approvals.plan($1::jsonb) as p',[JSON.stringify({...a,reifenPlan:null})])).rows[0].p;
  assert.equal(legacy.length,14);assert.deepEqual(presentNull,legacy.concat(null));
});
test('Beschädigter vorhandener Plan wird beim Kundenlink und bei Einladungen zur Prüfung gehalten',async()=>{
  try{
    await w.db.exec('alter table public.ah_workshops disable trigger ah_guard_tire_plan');
    await w.db.query("update public.ah_workshops set document=jsonb_set(document,'{auftraege,0,reifenPlan}','null') where garage_id=$1",[garages.own]);
  }finally{await w.db.exec('alter table public.ah_workshops enable trigger ah_guard_tire_plan');}
  await assert.rejects(link(),/AH_TIRE_PLAN_INVALID/);
  await contact('consent',{customer:1,purpose:'appointment_invite',channel:'mail',state:'ok',dest:'muster@example.test',source:'Lokal geprüft',attested:true},{p_rev:0});
  await contact('due',{customer:1,vehicle:1,topic:'wheels',state:'date',due:today,source:'manual',attested:true},{p_rev:0});
  assert.equal((await contact('daily')).proposals[0].status,'review');
});
test('Verneinte Befunde und explizit fehlender Ersatzbedarf erzeugen auch mit nok keine Verkaufsfreigabe',async()=>{
  await marketing();const base=(await stock()).value.rows[0];
  for(const handlungsbedarf of ['Kein Ersatz notwendig','Kein Ersatzbedarf','Kein Schaden festgestellt','Kein Riss','Keine Beschädigungen festgestellt','Reifen müssen nicht ersetzt werden']){
    await put([{...base,handlungsbedarf}]);const row=(await damage()).proposal;
    assert.equal(row.status,'review',handlungsbedarf);
    const result=await contact('approve',{reviewed:true},{p_id:row.id,p_rev:row.rev});assert.equal(result.ok,false);
  }
  await put([{...base,ersatzbedarf:false}]);assert.equal((await damage()).proposal.status,'review');
  await put([base]);const row=await approvedDamage();
  await put([{...base,handlungsbedarf:'Kein Riss'}]);
  const changed=(await contact('read')).proposals.find(p=>p.id===row.id);assert.equal(changed.status,'invalidated');
  assert.equal((await contact('claim',{}, {p_id:changed.id,p_rev:changed.rev})).handoff,undefined);
});
test('Achse und Dimensionen bleiben unbekannt, bis bestätigte Werte vorliegen; Notizen ersetzen keine Achswahl',async()=>{
  await marketing();const base=(await stock()).value.rows[0];
  for(const fields of [
    {ersatzAchse:null},{ersatzAchse:'unknown'},{ersatzAchse:'all'},
    {breite:'Breite'},{quer:'??'},{rad:'unbekannt'},
    {ersatzbedarf:null,handlungsbedarf:'Unsinniger Text'},
    {ersatzbedarf:null,handlungsbedarf:'Motor ersetzen'},
    {ersatzbedarf:null,handlungsbedarf:'Ersatz vorne notwendig',ersatzAchse:null},
    {ersatzAchse:'rear',breiteH:'245',querH:'40',radH:'R19',groesseSyncHinten:true},
    {ersatzAchse:'front',groesseSyncHinten:false}
  ]){
    await put([{...base,...fields}]);assert.equal((await damage()).proposal.status,'review',JSON.stringify(fields));
  }
  const legacy={...base};delete legacy.ersatzbedarf;
  await put([legacy]);assert.equal((await damage()).proposal.status,'draft','Klarer positiver Altbefund braucht weiterhin die bewusst gespeicherte Achse');
  await put([{...base,ersatzAchse:'all',groesseSyncHinten:true}]);assert.equal((await damage()).proposal.status,'draft');
  await put([{...base,ersatzAchse:'all',groesseSyncHinten:false,breiteH:'245',querH:'40',radH:'R19'}]);
  assert.equal((await damage()).proposal.status,'draft','Mischbereifung braucht beide bestätigten Dimensionen');
});
test('Gültige Montagekontrolle führt Grad und Achse; widersprechende Aussagen bleiben gesperrt',async()=>{
  await marketing();const base=(await stock()).value.rows[0],note='Ersatz hinten empfohlen';
  const checked={...base,zustand:'offen',handlungsbedarf:note,pruefAnlass:'Service',
    ptVL:'5',ptVR:'5',ptHL:'3',ptHR:'3',breiteH:'245',querH:'40',radH:'R19',groesseSyncHinten:false,
    montagePruefung:{setId:1,day:today,at:new Date().toISOString(),occasion:'Service',note,grade:'recommend',axle:'rear',profiles:['5','5','3','3']}};
  delete checked.ersatzbedarf;delete checked.ersatzAchse;
  await put([checked]);assert.equal((await damage()).proposal.status,'draft');
  await put([{...checked,ersatzAchse:'front'}]);assert.equal((await damage()).proposal.status,'review','Widersprechende explizite Achse überschreibt keine Kontrolle');
  await put([{...checked,ersatzbedarf:null}]);assert.equal((await damage()).proposal.status,'review','Bewusst ungeklärter Ersatzbedarf wird nicht wiederbelebt');
  await put([{...checked,ersatzbedarf:false}]);assert.equal((await damage()).proposal.status,'review');
  await put([{...checked,ersatzAchse:null,montagePruefung:{...checked.montagePruefung,profiles:['5','5','4','4']}}]);
  assert.equal((await damage()).proposal.status,'review','Ungültige Kontrollbasis gibt keine Achse vor');
  const ok={...checked,zustand:'nok',ersatzbedarf:true,handlungsbedarf:'',ptHL:'5',ptHR:'5',
    montagePruefung:{...checked.montagePruefung,note:'',grade:'ok',axle:'all',profiles:['5','5','5','5']}};
  await put([ok]);assert.equal((await damage()).proposal.status,'review','Ein gültiger negativer Kontrollentscheid wird nicht aus nok umgedeutet');
});
test('Neuerer kanonischer Offen-Stand übergeht keine widersprechende alte Ablehnung; History bleibt historisch',async()=>{
  await marketing();
  const old={state:'declined',at:new Date(Date.now()-86400000).toISOString()},fresh={state:'open',at:new Date().toISOString()};
  await sales({[caseKey()]:fresh,[caseKey('lager')]:old});assert.equal((await damage()).proposal.status,'review');
  await sales({[caseKey()]:{...fresh,history:[{key:caseKey('lager'),...old}]}});
  assert.equal((await damage()).proposal.status,'draft','Nur nach bewusster Zusammenführung gilt der äussere kanonische Entscheid');
});
