import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {workshopDatabase,seedWorkshop,users} from './support/workshop-db.mjs';

const migration='20270101010400_workshop_lifts.sql';
const monday=new Date(Date.now()+86400000*(15-new Date().getUTCDay())).toISOString().slice(0,10);
const later=n=>new Date(Date.parse(monday)+n*86400000).toISOString().slice(0,10);
const imported=p_data=>({p_data,p_request_id:randomUUID()});
const patch=(before,fields)=>({p_request_id:randomUUID(),p_operations:[
  {kind:'auftraege',id:before.id,before,after:{...before,...fields}}
]});

test('Bühne · bestehende Garage, gleichzeitige Geräte, Wiederholung, Rücknahme und getrennte Garagen',async t=>{
  const {db,rpc,close}=await workshopDatabase({stopBefore:migration});
  t.after(close);
  const seed=seedWorkshop();
  const prior=await rpc('ah_workshop_import',imported(seed));
  await db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
  const snapshot=()=>rpc('ah_workshop_snapshot');
  const old=await snapshot();
  assert.equal(old.revision,prior.revision);
  assert.deepEqual(old.data.auftraege,prior.data.auftraege);
  const [a,b,c]=old.data.auftraege;
  const reserve=patch(a,{hebebuehne:1,datum:monday,ankunft:'11:30',geplantH:1});
  const result=await rpc('ah_workshop_patch',reserve);
  assert.equal((await rpc('ah_workshop_patch',reserve)).revision,result.revision);
  const conflict=patch(c,{hebebuehne:1,datum:monday,ankunft:'13:15'});
  await assert.rejects(rpc('ah_workshop_patch',conflict),/AH_CONFLICT_LIFT/);
  const unchanged=await snapshot();
  assert.equal(unchanged.revision,result.revision);
  assert.deepEqual(unchanged.data.auftraege,result.data.auftraege);
  await rpc('ah_workshop_patch',patch(c,{hebebuehne:1,datum:monday,ankunft:'13:30'}));
  await rpc('ah_workshop_patch',patch(b,{hebebuehne:2,datum:monday,ankunft:'11:30'}));
  const other=seedWorkshop();
  Object.assign(other.auftraege[0],{hebebuehne:1,datum:monday,ankunft:'11:30'});
  assert.ok((await rpc('ah_workshop_import',imported(other),users.other)).revision);
  const mine=(await snapshot()).data.auftraege;
  const shift=patch(mine[2],{ankunft:'13:15'});
  shift.p_operations[0].kind='move_appointment';
  await assert.rejects(rpc('ah_workshop_patch',shift),/AH_CONFLICT_LIFT/);
  assert.equal((await snapshot()).data.auftraege[2].ankunft,'13:30');
  await assert.rejects(rpc('ah_workshop_patch',patch(mine[0],{hebebuehne:3}),users.pascal),/AH_ADMIN_REQUIRED/);
  await assert.rejects(rpc('ah_workshop_patch',patch(mine[0],{hebebuehne:null}),users.pascal),/AH_ADMIN_REQUIRED/);
  const noted=await rpc('ah_workshop_patch',patch(mine[0],{mechNotizen:'Geprüft'}),users.pascal);
  assert.equal(noted.data.auftraege.find(a=>a.id===mine[0].id).hebebuehne,1);
  await assert.rejects(rpc('ah_workshop_patch',patch(mine[0],{hebebuehne:0})),/AH_CONFLICT_LIFT/);
  await rpc('ah_workshop_patch',patch(mine[0],{hebebuehne:null}));
  await rpc('ah_workshop_patch',patch(mine[1],{hebebuehne:1,geplantH:.5}));
});

test('Bühne · nur tatsächliche Einsatztage und Zeiten belegt, kein Arbeitstag dazwischen',async t=>{
  const {rpc,close}=await workshopDatabase();
  t.after(close);
  const seed=seedWorkshop();
  Object.assign(seed.auftraege[0],{datum:monday,abholDatum:later(2),hebebuehne:3,geplantH:2,
    einsatzplan:[{tag:monday,beginn:'09:00',minuten:60},{tag:later(2),beginn:'14:30',minuten:60}]});
  const {data}=await rpc('ah_workshop_import',imported(seed));
  const [a,b,c,d]=data.auftraege;
  const same={hebebuehne:3,geplantH:.5,ankunft:'14:45'};
  await rpc('ah_workshop_patch',patch(b,{...same,datum:later(1)}));
  await rpc('ah_workshop_patch',patch(c,{...same,datum:later(2),ankunft:'14:00'}));
  await assert.rejects(rpc('ah_workshop_patch',patch(d,{...same,datum:later(2)})),/AH_CONFLICT_LIFT/);
  await rpc('ah_workshop_patch',patch(a,{status:'storniert'}));
  await rpc('ah_workshop_patch',patch(d,{...same,datum:later(2)}));
});

test('Bühne · zwei offene Kundenlinks mit zwei Mechanikern, Mittag und exaktem Anschluss',async t=>{
  const {db,rpc,close}=await workshopDatabase();
  t.after(close);
  const seed=seedWorkshop();
  for(const [i,a] of seed.auftraege.slice(0,2).entries())Object.assign(a,{hebebuehne:1,ankunft:i?'13:00':'08:00'});
  const {revision}=await rpc('ah_workshop_import',imported(seed));
  const at=monday+' 11:00',overlap=monday+' 13:00',next=monday+' 14:00';
  async function offer(p_job,mechanic,times){
    const token=randomBytes(32).toString('hex');
    const p_data={token,revision,company:'Test',hours:2,mechanic,slots:times.map(at=>({at,capacity:6}))};
    assert.ok((await rpc('ah_book_manage',{p_action:'create',p_job,p_data})).valid);
    return (choice=null)=>db.transaction(async tx=>{
      await tx.exec('set local role anon');
      return (await tx.query('select public.ah_book_customer($1,$2) as r',[token,choice])).rows[0].r;
    });
  }
  const first=await offer(1,'Pascal Runser',[at]);
  const second=await offer(2,'Ammar Demir',[at,overlap,next]);
  assert.deepEqual((await second()).slots,[at,overlap,next]);
  assert.equal((await first(at)).chosen,at);
  const response=await second(overlap);
  assert.equal(response.chosen,null);
  assert.deepEqual(response.slots,[next]);
  assert.doesNotMatch(JSON.stringify(response),/hebebuehne|Runser/i);
  assert.equal((await second(next)).chosen,next);
});
