import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {workshopDatabase,seedWorkshop,users} from './support/workshop-db.mjs';

const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const api={ahPartDeclined:(a,s,i)=>a.declined===s+':'+i};
runInNewContext(html.slice(html.indexOf('// AH-FIT-START'),html.indexOf('// AH-FIT-END')),api);
function mark(a,src,i,status='verbaut'){
 return {status,ref:JSON.parse(JSON.stringify(api.ahFitRef(a,src,i))),von:'Pascal Runser',actor:users.pascal,am:new Date().toISOString()};
}
const item={typ:'material',beschreibung:'Ölfilter',artNr:'123',preis:35,menge:1,bestellStatus:'verbaut'};
const seed=seedWorkshop();
const job=Object.assign(seed.auftraege[0],{material:[item],mechMaterial:[{bezeichnung:'Luftfilter',menge:1,katalogId:3}],
 positionen:[{typ:'arbeit',beschreibung:'Prüfen'},{...item,artNr:'234'}],eingetroffenAm:new Date().toISOString()});
seed.auftraege[1].status='erledigt';seed.auftraege[1].material=[item];

test('Einbaustatus bleibt unabhängig von Bestellstatus, Preis, Ablehnung und anderer Reihenfolge',()=>{
 const a=structuredClone(job);
 assert.equal(api.ahFitMissing(a),3);
 a.teileEinbau={'material:0':mark(a,'material',0),'positionen:1':mark(a,'positionen',1,'nicht_verbaut')};
 assert.equal(api.ahFitMissing(a),1);
 Object.assign(a.material[0],{preis:90,bestellStatus:'retoure'});
 assert.equal(api.ahFitState(a,'material',0),'verbaut');
 assert.equal(api.ahFitState(a,'positionen',1),'nicht_verbaut');
 a.declined='material:0';
 assert.equal(api.ahFitMissing(a),1);
 assert.equal(api.ahFitState(a,'material',0),'');
 a.positionen.reverse();assert.equal(api.ahFitMissing(a),2);
 delete a.declined;a.material[0].menge=2;
 assert.equal(api.ahFitMissing(a),3);
 assert.equal(api.ahFitState({...job,id:30,teileEinbau:a.teileEinbau},'material',0),'');
});

test('Server prüft Antwort, Zuordnung und tatsächlichen Übergang in die Abnahme',async t=>{
 const {rpc,close}=await workshopDatabase();t.after(close);
 await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()});
 const read=async()=> (await rpc('ah_workshop_snapshot',{},users.pascal)).data.auftraege;
 const save=async (before,delta,actor=users.pascal)=> (await rpc('ah_workshop_patch',{p_request_id:randomUUID(),
  p_operations:[{kind:'auftraege',id:before.id,before,after:{...before,...delta}}]},actor)).data.auftraege.find(a=>a.id===before.id);
 let [a,old]=await read();
 await save(old,{notizen:'Altauftrag bleibt abgeschlossen'},users.admin);
 await assert.rejects(save(a,{status:'fertig'}),/AH_CONFLICT_FIT/);
 const first={'material:0':mark(a,'material',0)};
 await assert.rejects(save(a,{teileEinbau:first},users.ruben),/AH_ADMIN_REQUIRED|AH_OWN_ORDER_REQUIRED/);
 await assert.rejects(save(a,{teileEinbau:{'material:0':{...first['material:0'],actor:users.admin}}}),/AH_CONFLICT_FIT/);
 await assert.rejects(save(a,{teileEinbau:{'material:0':{...first['material:0'],status:'bestellt'}}}),/AH_CONFLICT_FIT/);
 await assert.rejects(save(a,{teileEinbau:{'material:0':mark(a,'positionen',1)}}),/AH_CONFLICT_FIT/);
 await assert.rejects(save(a,{teileEinbau:{'material:1':mark(a,'material',0)}}),/AH_CONFLICT_FIT/);
 await save(a,{notizen:'Parallel im Büro ergänzt'},users.admin);
 a=await save(a,{teileEinbau:first});assert.equal(a.notizen,'Parallel im Büro ergänzt');
 assert.equal(api.ahFitMissing(a),2);
 await assert.rejects(save(a,{status:'fertig'}),/AH_CONFLICT_FIT/);
 a=await save(a,{material:[{...item,menge:2}]},users.admin);
 assert.equal(api.ahFitMissing(a),3);
 a=await save(a,{material:[item]},users.admin);
 assert.equal(api.ahFitMissing(a),3);
 const all={...first,'positionen:1':mark(a,'positionen',1),'mechMaterial:0':mark(a,'mechMaterial',0,'nicht_verbaut')};
 a=await save(a,{teileEinbau:all});
 assert.equal(api.ahFitMissing(a),0);
 a=await save(a,{status:'fertig'});
 assert.equal(a.status,'fertig');assert.deepEqual(a.material,[item]);
 assert.equal(api.ahFitState(a,'mechMaterial',0),'nicht_verbaut');
 await assert.rejects(save(a,{teileEinbau:first}),/AH_CONFLICT_FIT/);
});

test('Abgelehnte Teile sind gesperrt und verhindern den Abschluss nicht',async t=>{
 const {db,rpc,close}=await workshopDatabase();t.after(close);
 // Die Freigabelogik wird separat geprüft. Nur in dieser flüchtigen Instanz
 // simuliert das Prädikat eine abgelehnte Materialzeile.
 await db.exec(`create or replace function ah_core.ah_fit_declined(a jsonb,src text,i integer)
   returns boolean language sql stable set search_path='' as $$select src='material' and i=0$$`);
 const data=seedWorkshop();
 Object.assign(data.auftraege[0],{material:[item],eingetroffenAm:new Date().toISOString()});
 await rpc('ah_workshop_import',{p_data:data,p_request_id:randomUUID()});
 const before=(await rpc('ah_workshop_snapshot',{},users.pascal)).data.auftraege[0];
 const finish=delta=>rpc('ah_workshop_patch',{p_request_id:randomUUID(),p_operations:[
    {kind:'auftraege',id:before.id,before,after:{...before,...delta,status:'fertig'}}]},users.pascal);
 await assert.rejects(finish({teileEinbau:{'material:0':mark(before,'material',0)}}),/AH_CONFLICT_FIT_DECLINED/);
 assert.equal((await finish({})).data.auftraege[0].status,'fertig');
});

test('9 · Nachrückender Filter erbt keinen Einbauentscheid der entfernten Zeile',async t=>{
 const {rpc,close}=await workshopDatabase();t.after(close);
 const data=seedWorkshop();
 data.auftraege[0].material=[{...item,preis:15},{...item,preis:85}];
 await rpc('ah_workshop_import',{p_data:data,p_request_id:randomUUID()});
 const patch=async (before,delta,user=users.admin)=>(await rpc('ah_workshop_patch',{p_request_id:randomUUID(),
  p_operations:[{kind:'auftraege',id:1,before,after:{...before,...delta}}]},user)).data.auftraege[0];
 let a=(await rpc('ah_workshop_snapshot',{},users.admin)).data.auftraege[0];
 a=await patch(a,{teileEinbau:{'material:0':mark(a,'material',0),'material:1':mark(a,'material',1,'nicht_verbaut')}},users.pascal);
 const editor={crypto:{randomUUID}};
 runInNewContext(html.slice(html.indexOf('function aePartId('),html.indexOf('function aeDraft(')),editor);
 const p={_bmIndex:1},id=editor.aePartId(a,'material',p,0);
 assert.ok(id.id);assert.equal(editor.aePartId(a,'material',p,0).id,id.id);
 a=await patch(a,{material:[{...a.material[1],...id}]});
 assert.equal(api.ahFitMissing(a),1);
 await assert.rejects(patch(a,{status:'freigegeben'}),/AH_CONFLICT_FIT_MISSING/);
});

test('10 · Abschluss aus Offerte und Nachtrag auf abgeschlossenen Auftrag verlangen Einbauentscheid',async t=>{
 const {rpc,close}=await workshopDatabase();t.after(close);
 const data=seedWorkshop();
 Object.assign(data.auftraege[0],{status:'offerte',material:[item]});
 await rpc('ah_workshop_import',{p_data:data,p_request_id:randomUUID()});
 const patch=async (before,delta)=>(await rpc('ah_workshop_patch',{p_request_id:randomUUID(),
  p_operations:[{kind:'auftraege',id:1,before,after:{...before,...delta}}]})).data.auftraege[0];
 let a=(await rpc('ah_workshop_snapshot',{})).data.auftraege[0];
 await assert.rejects(patch(a,{status:'freigegeben'}),/AH_CONFLICT_FIT_MISSING/);
 a=await patch(a,{status:'freigegeben',material:[]});
 await assert.rejects(patch(a,{material:[item]}),/AH_CONFLICT_FIT_MISSING/);
 const ctx={...api,db:{rechnungen:[]}};
 runInNewContext(html.slice(html.indexOf('function ahCanInvoice('),html.indexOf('function ahBillSnapshot(')),ctx);
 assert.equal(ctx.ahCanInvoice(a),true);
 assert.equal(ctx.ahCanInvoice({...a,material:[item],teileEinbau:{}}),false);
});

test('10 · Notizen und Standardwerte bei freigegebenen Altaufträgen ändern die Teilezuordnung nicht',()=>{
 const a={id:25,status:'erledigt',material:[item]};
 const next={...a,notizen:'ergänzt',material:[{...item,rabatt:0,zwischensumme:35}]};
 assert.equal(api.ahFitNeedsCheck(a,next),false);
 assert.equal(api.ahFitNeedsCheck(a,{...next,status:'fakturiert'}),false);
 assert.equal(api.ahFitNeedsCheck(a,{...next,material:[{...item,menge:2}]}),true);
 assert.equal(api.ahFitNeedsCheck({...a,status:'offerte'},next),true);
});
