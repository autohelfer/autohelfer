import {test,before,beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';
let w,today;
const date=n=>new Date(Date.parse(today+'T12:00Z')+86400000*n).toISOString().slice(0,10);
const rule=(field,op,value)=>({field,op,...(op==='is_unknown'?{}:{value})});
const group=(extra={})=>({version:1,name:'Lokale Zielgruppe',purpose:'marketing',topic:'campaign',rules:{all:[],any:[],exclude:[]},sort:{field:'customer.name',dir:'asc'},...extra});
const rpc=(action,data={},extra={},user=users.admin)=>w.rpc('ah_campaign_manage',{p_action:action,p_data:data,...(!['list','evaluate'].includes(action)?{p_request:randomUUID()}:{}),...extra},user);
const save=async(data=group(),id=randomUUID(),rev=0)=>(await rpc('save',data,{p_id:id,p_rev:rev})).group;
const evaluate=g=>rpc('evaluate',{channel:'mail'},{p_id:g.id,p_rev:g.rev});
const contact=(action,q,data={})=>w.rpc('ah_contact_manage',{p_action:action,p_id:q.id,p_rev:q.rev,p_data:data,p_request:randomUUID()});
const current=async q=>(await w.rpc('ah_contact_manage',{p_action:'read'})).proposals.find(x=>x.id===q.id);
async function draft(g,rows){return rpc('draft',{channel:'mail',targets:rows.map(r=>({customer:r.customer,vehicleIds:r.vehicleIds,cases:r.cases,reviewBasis:r.reviewBasis,text:'Bonjour '+r.name+', votre garage vous contacte.',subject:'Contrôle de votre véhicule',language:r.language}))},{p_id:g.id,p_rev:g.rev});}
async function patch(kind,id,fields){const a=(await w.rpc('ah_workshop_snapshot')).data[kind].find(x=>x.id===id);return w.rpc('ah_workshop_patch',{p_request_id:randomUUID(),p_operations:[{kind,id,before:a,after:{...a,...fields}}]});}
async function sales(key,fields){const before=(await w.rpc('ah_sales_read',{p_key:key}))[key];return w.rpc('ah_sales_save',{p_key:key,p_rev:before?.rev||0,p_data:{...before?.data,...fields}});}
before(async()=>{w=await workshopDatabase();today=(await w.db.query("select (clock_timestamp() at time zone 'Europe/Zurich')::date::text as d")).rows[0].d;await w.rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()});await w.db.query("select set_config('request.jwt.claim.sub',$1,false)",[users.admin]);});
beforeEach(async()=>{
 await w.db.exec('truncate ah_contacts.campaign_targets,ah_contacts.requests,ah_contacts.events,ah_contacts.proposals,ah_contacts.dues,ah_contacts.consents,ah_contacts.days cascade;truncate ah_vehicles.requests,ah_vehicles.events,ah_vehicles.redemptions,ah_vehicles.documents,ah_vehicles.promises,ah_vehicles.notes,ah_vehicles.periods,ah_vehicles.numbers,ah_vehicles.heads cascade;delete from ah_billing.bills;delete from ah_billing.costs;delete from public.ah_sales;delete from ah_core.resources;');
 const seed=seedWorkshop();seed.kunden[0]={...seed.kunden[0],email:'synth@example.test',mobile:'+41791234567',ort:'Muttenz',plz:'4132',geburtsdatum:'1980-'+today.slice(5)};
 for(const a of seed.auftraege)Object.assign(a,{status:'storniert',datum:date(-1)});
 seed.fahrzeuge[0]={...seed.fahrzeuge[0],marke:'VW',modell:'Golf',km:'120000',erstzulassung:'2015-03-02'};seed.fahrzeuge[1]={...seed.fahrzeuge[1],marke:'Audi',modell:'A3',km:'50000'};
 await w.db.query('update public.ah_workshops set document=$1::jsonb,revision=revision+1 where garage_id=$2',[JSON.stringify(seed),garages.own]);
 await sales('a:1',{messageLang:'fr',tone:'sie',mail:{state:'ok',dest:'synth@example.test',source:'Lokale Einwilligung',at:today},wa:{state:'ok',dest:'41791234567',source:'Lokale Einwilligung',at:today}});
});
after(async()=>w.close());
test('Gespeicherte Regeln sind privat, CAS-geschützt und wiederholbar, noch keine Freigabe',async()=>{
 const id=randomUUID(),key=randomUUID(),data=group(),args={p_id:id,p_rev:0,p_request:key};const a=await rpc('save',data,args);assert.equal((await rpc('save',data,args)).replayed,true);
 assert.equal((await rpc('list')).groups.length,1);assert.equal(a.group.rev,1);assert.equal((await w.rpc('ah_contact_manage',{p_action:'read'})).proposals.length,0);
 await assert.rejects(rpc('save',group({name:'Anderer Text'}),args),/AH_CAMPAIGN_REQUEST_REUSED/);
 await assert.rejects(rpc('save',data,{p_id:id,p_rev:0}),/AH_CAMPAIGN_CONFLICT/);
 await assert.rejects(rpc('list',{}, {},users.pascal),/AH_ADMIN_REQUIRED/);
 await assert.rejects(w.authenticated(users.admin,tx=>tx.query('select * from ah_contacts.campaign_targets')),/permission denied/);
});
test('AND/OR/Ausschluss gilt am gleichen Fahrzeug; pro Person bleibt die ganze Fahrzeugmenge',async()=>{
 let g=await save(group({rules:{all:[rule('vehicle.brand','eq','VW'),rule('vehicle.km','lte',60000)],any:[],exclude:[]}}));assert.equal((await evaluate(g)).stats.persons,0);
 g=await save(group({rules:{all:[],any:[rule('vehicle.brand','eq','VW'),rule('vehicle.brand','eq','Audi')],exclude:[]}}));let e=await evaluate(g);
 assert.equal(e.stats.persons,1);assert.equal(e.stats.vehicles,2);assert.equal(e.stats.eligibleContacts,1);assert.deepEqual(e.rows[0].vehicleIds,[1,2]);assert.equal(e.rows[0].language,'fr');
 const d=await draft(g,e.rows);assert.equal(d.proposals.length,1);assert.equal(d.proposals[0].status,'draft');assert.equal(d.proposals[0].handoff,undefined);
});
test('Unbekannte Werte werden auch durch ne und Ausschlüsse nicht zu einem sicheren Treffer',async()=>{
 const g=await save(group({rules:{all:[rule('vehicle.brand','eq','Audi'),rule('vehicle.ageYears','ne',1)],any:[],exclude:[]}}));const e=await evaluate(g);assert.equal(e.stats.persons,0);assert.ok(e.stats.unknownFacts>0);assert.ok(e.excluded.length>0);
 const explicit=await save(group({rules:{all:[rule('vehicle.ageYears','is_unknown')],any:[],exclude:[]}}));assert.equal((await evaluate(explicit)).stats.persons,1);
});
test('Gruppe und Fahrzeugmenge werden unmittelbar vor approve/claim erneut geprüft',async()=>{
 const g=await save(group({rules:{all:[],any:[rule('vehicle.brand','eq','VW'),rule('vehicle.brand','eq','Audi')],exclude:[rule('vehicle.bookedService','eq',true)]}}));const e=await evaluate(g);let q=(await draft(g,e.rows)).proposals[0];q=(await contact('approve',q,{reviewed:true})).proposal;
 await patch('auftraege',2,{status:'geplant',datum:date(40),beschreibung:'Service und Radwechsel',fahrzeugId:2});
 await assert.rejects(contact('claim',q),/AH_CONTACT_CONFLICT/);const result=await contact('claim',await current(q));assert.equal(result.ok,false);assert.equal(result.handoff,undefined);assert.equal((await evaluate(g)).rows[0].vehicleIds.length,1);
});
test('Ein Widerruf oder neue Nummer stoppt den gesamten persönlichen Entwurf',async()=>{
 const g=await save(),e=await evaluate(g);let q=(await draft(g,e.rows)).proposals[0];q=(await contact('approve',q,{reviewed:true})).proposal;
 await sales('a:1',{mail:{state:'stop',dest:'SYNTH@EXAMPLE.TEST'}});assert.equal((await contact('claim',await current(q))).handoff,undefined);
});
test('Regeländerung und fehlendes privates Mapping erlauben keinen Marketing-Fallback',async()=>{
 const g=await save(),e=await evaluate(g);let q=(await draft(g,e.rows)).proposals[0];q=(await contact('approve',q,{reviewed:true})).proposal;
 await save(group({name:'Neue geprüfte Gruppe'}),g.id,g.rev);assert.equal((await contact('claim',await current(q))).handoff,undefined);
 await w.db.query('delete from ah_contacts.campaign_targets where proposal=$1',[q.id]);const updated=await current(q);assert.equal((await contact('approve',updated,{reviewed:true})).handoff,undefined);
});
test('Strikte Version-/Operator-/Feldprüfung verhindert freie Abfragen und private Textquellen',async()=>{
 for(const change of [{version:2},{rules:{all:[rule('vehicle.purchaseCHF','gte',0)],any:[],exclude:[]}},{rules:{all:[rule('vehicle.km','contains','1')],any:[],exclude:[]}},{rules:{all:[rule('customer.city','is_unknown','x')],any:[],exclude:[]},sort:{field:'vehicle.notes',dir:'asc'}}])await assert.rejects(save(group(change)),/AH_CAMPAIGN_RULES/);
 const g=await save(),e=await evaluate(g);assert.doesNotMatch(JSON.stringify(e),/purchaseCHF|saleCHF|privateVehicleNotes|warranty.*note/);
});
test('Lokale Beispielgruppe Winterräder bindet Bedingungen an denselben Satz und stoppt Kombibuchung',async()=>{
 const wheels=[{id:1,einlagerungsNr:'1001',regal:'A1',kundeId:1,fahrzeugId:1,status:'eingelagert',saison:'winter',umfang:'komplett',ersatzbedarf:false},{id:2,einlagerungsNr:'1002',regal:'A2',kundeId:1,fahrzeugId:1,status:'eingelagert',saison:'sommer',umfang:'komplett',ersatzbedarf:true}];
 await w.rpc('ah_shared',{p_area:'tires',p_rev:0,p_value:{rows:wheels,next:2001,max:70}});
 const wrong=await save(group({rules:{all:[rule('set.season','eq','winter'),rule('set.replacementNeed','eq',true)],any:[],exclude:[]}}));assert.equal((await evaluate(wrong)).stats.persons,0);
 const g=await save(group({name:'Eingelagerte Winterräder ohne Wechseltermin',purpose:'appointment_invite',topic:'wheels',rules:{all:[rule('set.stored','eq',true),rule('set.season','eq','winter')],any:[],exclude:[rule('vehicle.bookedWheels','eq',true)]}}));
 await w.rpc('ah_contact_manage',{p_action:'due',p_rev:0,p_request:randomUUID(),p_data:{customer:1,vehicle:1,topic:'wheels',setId:1,state:'date',due:today,source:'manual',attested:true}});
 await w.rpc('ah_contact_manage',{p_action:'consent',p_rev:0,p_request:randomUUID(),p_data:{customer:1,purpose:'appointment_invite',channel:'mail',state:'ok',dest:'synth@example.test',source:'Lokaler Zwecknachweis',attested:true}});
 let e=await evaluate(g);assert.equal(e.stats.persons,1);assert.equal(e.stats.vehicles,1);assert.equal(e.stats.eligibleContacts,1);assert.equal(e.rows[0].cases[0].setId,1);
 let q=(await draft(g,e.rows)).proposals[0];q=(await contact('approve',q,{reviewed:true})).proposal;
 await patch('auftraege',2,{status:'geplant',datum:date(70),beschreibung:'Radwechsel',fahrzeugId:2});assert.equal((await contact('claim',await current(q))).ok,true);
});
test('Lokale Beispielgruppe: aktuelle Quality1-Garantie läuft in 60 Tagen aus; A-B-A übernimmt sie nicht',async()=>{
 const ac=await w.rpc('ah_vehicle_history',{p_action:'acquire',p_vehicle:1,p_rev:(await w.rpc('ah_vehicle_history',{p_action:'read',p_vehicle:1})).rev,p_request:randomUUID(),p_data:{date:date(-80),purchaseCHF:10000,reviewed:true}});
 await w.rpc('ah_vehicle_history',{p_action:'sell',p_vehicle:1,p_id:ac.period,p_rev:ac.state.rev,p_request:randomUUID(),p_data:{date:date(-60),buyer:1,saleCHF:12000,warranty:{type:'quality1',from:date(-60),until:date(60)},reviewed:true}});
 const g=await save(group({name:'Garantieablauf bis 60 Tage',topic:'warranty_expiry',rules:{all:[rule('vehicle.soldByUs','eq',true),rule('vehicle.warrantyUntil','within_days',60)],any:[],exclude:[]}}));
 let e=await evaluate(g);assert.equal(e.stats.persons,1);assert.deepEqual(e.rows[0].vehicleIds,[1]);assert.doesNotMatch(JSON.stringify(e),/purchaseCHF|saleCHF/);
 await patch('fahrzeuge',1,{kundeId:2});await patch('fahrzeuge',1,{kundeId:1});assert.equal((await evaluate(g)).stats.persons,0);
});
test('Lokale Beispielgruppe: zwölf Monate kein Besuch und kein künftiger Termin pro Person',async()=>{
 await patch('auftraege',1,{status:'freigegeben',datum:date(-400)});
 const g=await save(group({name:'Seit zwölf Monaten nicht besucht',topic:'reactivation',rules:{all:[rule('customer.lastVisit','older_months',12)],any:[],exclude:[rule('customer.bookedWork','eq',true)]}}));
 assert.equal((await evaluate(g)).stats.eligibleContacts,1);
 await patch('auftraege',2,{status:'geplant',datum:date(200),beschreibung:'Andere Arbeit'});assert.equal((await evaluate(g)).stats.persons,0);
});
test('Geburtstag nutzt nur die Person, Quelle und bewusste Admin-Freigabe; kein zufälliges Fahrzeug',async()=>{
 const input={source:{kind:'birthday',day:today,dob:'1980-'+today.slice(5)},customer:1,vehicle:null,channel:'mail',text:'Bonjour Sandra, joyeux anniversaire.',subject:'Anniversaire',language:'fr'};
 const key=randomUUID();const first=await rpc('draft_single',input,{p_request:key});let q=first.proposals[0];assert.equal(q.vehicle,undefined);assert.equal(q.status,'draft');assert.equal((await rpc('draft_single',input,{p_request:key})).replayed,true);
 q=(await contact('approve',q,{reviewed:true})).proposal;const claimed=await contact('claim',q);assert.equal(claimed.handoff.dest,'synth@example.test');assert.equal(claimed.handoff.text,input.text);
 const repeat=await contact('claim',claimed.proposal);assert.equal(repeat.handoff,undefined);
 await contact('confirm',claimed.proposal,{sent:true,claim:claimed.proposal.claim});assert.equal((await w.rpc('ah_sales_read',{p_key:'a:1'}))['a:1'].data.log.length,1);
});
test('Radar-Angebot ist an aktuellen Quellstand und Verfügbarkeit gebunden',async()=>{
 await sales('a:1',{wish:true,model:'VW Golf',budget:20000});const source=await sales('a:radar.stock.synthetic',{kind:'stock',garageId:garages.own,status:'active',marke:'VW',modell:'Golf',price:15000,deal:{purchase:1234567}});
 const input={source:{kind:'offer',key:'a:radar.stock.synthetic',rev:source.rev},customer:1,vehicle:null,channel:'mail',text:'Bonjour Sandra, notre VW Golf est disponible.',subject:'Offre',language:'fr'};
 let q=(await rpc('draft_single',input)).proposals[0];q=(await contact('approve',q,{reviewed:true})).proposal;
 await sales('a:radar.stock.synthetic',{status:'sold'});assert.equal((await contact('claim',await current(q))).handoff,undefined);
 assert.doesNotMatch(JSON.stringify((await current(q)).reviewBasis),/"purchase"|"deal"/);
});
test('Textkorrektur bleibt im bestehenden Kontaktentwurf und erhält die Kampagnenbindung',async()=>{
 const g=await save(),e=await evaluate(g);let q=(await draft(g,e.rows)).proposals[0];
 const clean=Object.fromEntries(['purpose','customer','vehicle','topic','job','setId','dueId','due','channel','text','subject','language'].filter(k=>q[k]!=null).map(k=>[k,q[k]]));
 q=(await contact('draft',q,{...clean,text:'Bonjour Sandra, texte corrigé.'})).proposal;assert.ok(q.campaign);assert.equal(q.status,'draft');q=(await contact('approve',q,{reviewed:true})).proposal;assert.equal((await contact('claim',q)).handoff.text,'Bonjour Sandra, texte corrigé.');
});
