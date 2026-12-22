import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

test('Frei wählbare Materialpositionen im Kundenlink',async t=>{
  const {db,rpc,close}=await workshopDatabase();
  t.after(close);
  const data=seedWorkshop(),a=data.auftraege[0],b=data.auftraege[1];
  const item=(beschreibung,preis,extras={})=>({beschreibung,preis,menge:1,rabatt:0,...extras});
  a.positionen=[item('Arbeit',25),item('  ',0),item('Licht',4.99,{typ:'material'})];
  a.material=[item('',0),item('Filter',1.03,{lieferant:'VERTRAULICH'}),item('Licht',4.99,{einkauf:3})];
  a.diverses=[item('Entsorgung',0.05,{typ:'material'})];
  b.material=[item('Reifen',3.25,{menge:2,rabatt:5})];
  const basis=job=>Object.fromEntries(['kundeId','fahrzeugId','beschreibung','positionen','material','diverses'].map(k=>[k,job[k]]));
  const lines=[{label:'Arbeit',price:25},{label:'Licht',price:4.99},{label:'Filter',price:1.03},
    {label:'Licht',price:4.99},{label:'Entsorgung',price:0.05}].map(x=>({...x,qty:1,amount:x.price,discount:0}));
  const preview={company:'Garage',vat:8.1,lines,net:36.06,tax:2.90,total:38.95};
  const make=(optionalLines=[1,3])=>({basis:basis(a),company:'Garage',vat:8.1,token:randomBytes(32).toString('hex'),preview,optionalLines});
  const manage=(p_action,p_data={},p_job=1,user=users.admin)=>rpc('ah_approval_manage',{p_action,p_job,p_data},user);
  const guest=(token,choice='read')=>db.transaction(async tx=>{
    await tx.exec('set local role anon');
    return (await tx.query('select public.ah_approval_customer($1,$2) as r',[token,choice])).rows[0].r;
  });
  for(const user of [users.admin,users.other])await rpc('ah_workshop_import',{p_data:data,p_request_id:randomUUID()},user);
  const p=make();
  await t.test('Nur explizite Materialpositionen, keine Leerzeilen, keine fremden Daten',async()=>{
    for(const invalid of [null,'1',[0],[4],[1,1],[1,6],[3,1],[1.5],['3']])
      await assert.rejects(manage('create',make(invalid)),/AH_APPROVAL_OPTIONAL/);
    await assert.rejects(manage('create',p,1,users.ruben),/AH_ADMIN_REQUIRED/);
    const [created]=await manage('create',p);
    assert.deepEqual(created.optionalLines,[1,3]);
    assert.deepEqual(created.declinedLines,[]);
    assert.deepEqual(await manage('read',{},1,users.other),[]);
    const view=await guest(p.token);
    assert.deepEqual(view.offer,preview);
    assert.deepEqual(view.optionalLines,[1,3]);
    assert.doesNotMatch(JSON.stringify(view),/VERTRAULICH|lieferant|einkauf|digest|Meier/);
  });
  await t.test('Manipulierte Antworten treffen keine Entscheidung',async()=>{
    for(const bad of ['[0]','[2]','[1,3,4]','[1,1]','[3,1]','[15]','[-1]','[1.0]','[]','["1"]','[null]','[999999999999]','[1]x','[1]\n'])
      assert.equal(await guest(p.token,'approved:'+bad),null,bad);
    assert.equal((await guest(p.token)).choice,null);
    assert.equal((await manage('overview'))[0].state,'open');
  });
  await t.test('Auswahl, Rundung, Bestätigung und Archiv stimmen dauerhaft überein',async()=>{
    const yes=await guest(p.token,'approved:[1,3]');
    assert.equal(yes.choice,'approved');
    assert.deepEqual(yes.declinedLines,[1,3]);
    assert.deepEqual(yes.originalOffer,preview);
    assert.deepEqual(yes.offer,{...preview,lines:[lines[0],lines[2],lines[4]],net:26.08,tax:2.10,total:28.20});
    for(const repeat of ['approved','approved:[1]','declined','read'])assert.deepEqual(await guest(p.token,repeat),yes);
    const [r]=await manage('read');
    assert.equal(r.same,true);
    assert.deepEqual(r.offer,yes.offer);
    assert.deepEqual(r.originalOffer,preview);
    assert.deepEqual(await manage('overview'),[{state:'approved',job:1,total:28.2,answered:r.answered,declinedLines:[1,3]}]);
    const [saved]=(await rpc('ah_garage_archive')).approvals;
    assert.deepEqual(saved.declined_lines,[1,3]);assert.deepEqual(saved.offer,preview);
    assert.deepEqual(saved.accepted_offer,yes.offer);assert.ok(!('digest' in saved));
    assert.doesNotMatch(JSON.stringify(yes),/VERTRAULICH|lieferant|einkauf|digest|Meier/);
    await db.query("update public.ah_workshops set document=jsonb_set(document,'{auftraege,0,material,2,preis}','7') where garage_id=$1",[garages.own]);
    assert.equal(await guest(p.token),null);
    const [old]=await manage('read');
    assert.equal(old.same,false);assert.equal(old.state,'changed');assert.equal(old.offer.total,28.20);
    assert.equal((await manage('overview'))[0].state,'changed');
  });
  await t.test('Nur Material, leere Auswahl, vollständige Absage und Neuanfrage',async()=>{
    const v={...make([0]),basis:basis(b),vat:2.6,preview:{company:'Garage',vat:2.6,net:6.18,tax:0.15,total:6.35,
      lines:[{label:'Reifen',price:3.25,qty:2,discount:5,amount:6.18}]}};
    await manage('create',v,2);
    assert.equal(await guest(v.token,'approved:[0]'),null);
    assert.equal((await guest(v.token,'declined')).choice,'declined');
    const second={...v,token:make().token,optionalLines:[]};
    await manage('create',second,2);
    assert.equal(await guest(v.token,'approved'),null);
    assert.equal(await guest(second.token,'approved:[0]'),null);
    assert.equal((await guest(second.token,'approved')).choice,'approved');
    const local={...second,token:make().token,onsite:true};
    const [onsite]=await manage('create',local,2);
    assert.equal(onsite.onsite,true);
    assert.ok(Date.parse(onsite.expires)-Date.parse(onsite.created)<31*60000);
    assert.equal((await guest(local.token)).onsite,true);
    for(const bad of ['approved','signed:approved|0,0,0;150,50,1','signed:approved|0,0,0;151,50,1;152,250,1',
         'signed:approved|0,0,0;1,1,1;1,1,1','signed:approved|<svg>','signed:approved|0,0,0;2,4,1;3,10,0']){
      assert.equal(await guest(local.token,bad),null,bad);
    }
    const result=await guest(local.token,'signed:approved|5,6,0;50,14,1;73,89,1');
    assert.equal(result.choice,'approved');
    assert.ok(!('signature' in result));
    assert.deepEqual(await guest(local.token,'signed:approved|5,6,0;50,14,1;73,110,1'),result);
    assert.deepEqual((await manage('read',{},2))[0].signature,[[5,6,0],[50,14,1],[73,89,1]]);
    assert.deepEqual(await manage('read',{},2,users.other),[]);
  });
});
