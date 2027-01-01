import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import vm from 'node:vm';
import {workshopDatabase,seedWorkshop} from './support/workshop-db.mjs';

const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
function functions(...names){
  return names.map(name=>{
    const start=html.search(new RegExp('^(?:async )?function '+name+'\\(','m'));
    assert.ok(start>=0,name);
    return html.slice(start,html.indexOf('\n}',start)+2);
  }).join('\n');
}

test('Versandtag in Zürich berücksichtigt alte UTC-Minuten, Sommerzeit und Jahreswechsel',()=>{
  const ctx={};
  vm.runInNewContext(functions('riSentDay'),ctx);
  for(const [at,day] of [
    ['2026-12-31T23:30','2027-01-01'],
    ['2026-12-31T22:59:59.999Z','2026-12-31'],
    ['2026-07-14T22:00:00Z','2026-07-15'],
    ['2026-07-14T22:00:00+02:00','2026-07-14'],
    ['2026-10-25','2026-10-25'],['ungültig',''],[null,'']
  ])assert.equal(ctx.riSentDay(at),day,at);
});

test('Nummern vor dem ersten Kalenderstand reservieren und nach Abmeldung keine alten Blöcke übernehmen',async t=>{
  const fixture=await workshopDatabase();
  t.after(()=>fixture.close());
  const {rpc}=fixture;
  const state={epoch:1,blocks:{}};
  const ctx={AH_SYNC:state,ahSyncRpc:rpc,ahSyncUuid:randomUUID};
  vm.runInNewContext(functions('ahSyncReserve','ahSyncInitialSnapshot'),ctx);
  assert.equal(await ctx.ahSyncInitialSnapshot(),null);
  await rpc('ah_workshop_import',{p_data:seedWorkshop(),p_request_id:randomUUID()});
  const current=await ctx.ahSyncInitialSnapshot();
  assert.equal(current.revision,(await rpc('ah_workshop_snapshot')).revision);
  assert.equal(state.blocks.a.next,5);
  state.blocks={};
  ctx.ahSyncRpc=async()=>{state.epoch++;return {a:{next:999,end:1014}};};
  assert.equal(await ctx.ahSyncInitialSnapshot(),null);
  assert.deepEqual(state.blocks,{});
});

test('Normales Speichern und Zeitaufteilung behalten beim Einreihen die bekannte Auftragsrevision',()=>{
  const state={phase:'ready',revision:17,outbox:[]};
  const normal={kind:'auftraege',id:1,after:{id:1}};
  const queue=[];
  const ctx={
    AH_SYNC:state,db:{},ahSyncCapture:()=>({}),ahSyncDiff:()=>[normal],
    ahSyncUuid:randomUUID,ahSyncOutboxKey:()=>'test',ahSyncCopy:structuredClone,
    ahSyncPersist:fn=>fn(),ahSyncWrite:(_,fn)=>queue.push(...fn([])),
    ahSyncMergeRequests:(old,next)=>[...old,...next],ahSyncApply(){},ahSyncFlush:async()=>{},
    document:{dispatchEvent(){}},Event
  };
  vm.runInNewContext(functions('ahSyncSaveLocal','ahSyncEnqueue'),ctx);
  ctx.ahSyncSaveLocal();
  state.revision=23;
  const split={kind:'auftraege',id:2,after:{id:2,zeitAufteilung:{}}};
  ctx.ahSyncEnqueue([split,{...normal,planRevision:0},{kind:'kunden',id:3,after:{id:3}},{kind:'auftraege',id:4,after:null}]);
  state.revision=31;
  assert.deepEqual(queue.flatMap(r=>r.operations.map(op=>op.planRevision)),[17,23,0,undefined,undefined]);
  assert.equal('planRevision' in split.after,false);
  assert.equal(state.outbox.length,2);
});
