import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';
test('Kundenfreigaben bleiben an das Angebot und die Garage gebunden',async t=>{
  const {db,rpc,close}=await workshopDatabase();
  t.after(close);
  const seed=seedWorkshop(),a=seed.auftraege[0];
  Object.assign(a,{notizen:'intern',positionen:[{beschreibung:'Service',menge:1,preis:175,rabatt:10,intern:'Einkauf 18'}]});
  for(const id of [users.admin,users.other])await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()},id);
  const manage=(p_action,p_data={},user=users.admin)=>rpc('ah_approval_manage',{p_action,p_job:1,p_data},user);
  const guest=fn=>db.transaction(async tx=>{await tx.exec('set local role anon');return fn(tx);});
  const customer=(key,choice='read')=>guest(async tx=>(await tx.query('select public.ah_approval_customer($1,$2) as r',[key,choice])).rows[0].r);
  const key=()=>randomBytes(32).toString('hex');
  const data=()=>({company:'Testgarage',token:key(),vat:8.1,
    basis:Object.fromEntries(['kundeId','fahrzeugId','beschreibung','positionen','material','diverses'].map(k=>[k,a[k]])),
    preview:{company:'Testgarage',lines:[{label:'Service',qty:1,price:175,discount:10,amount:157.5}],net:157.5,vat:8.1,tax:12.75,total:170.25}});
  const first=data();
  await t.test('Gäste und Mechaniker können weder einen Link erstellen noch die Tabelle lesen',async()=>{
    await assert.rejects(guest(tx=>tx.query("select public.ah_approval_manage('read',1)")),/permission denied/);
    await assert.rejects(guest(tx=>tx.query('select * from ah_approvals.requests')),/permission denied/);
    await assert.rejects(manage('create',first,users.pascal),/AH_ADMIN_REQUIRED/);
    await assert.rejects(manage('create',{...data(),preview:{}}),/AH_APPROVAL_PREVIEW/);
    await assert.rejects(manage('create',{...data(),basis:{}}),/AH_APPROVAL_CHANGED/);
    assert.equal(await customer(key()),null);
  });
  await t.test('Kein Name, interne Daten, Hash oder Link in der falschen Ansicht',async()=>{
    const [r]=await manage('create',first);
    assert.equal(r.state,'open');
    assert.ok(!JSON.stringify(r).includes(first.token));
    assert.deepEqual(await manage('read',{},users.other),[]);
    assert.deepEqual(await manage('overview',{},users.other),[]);
    assert.deepEqual(await manage('overview'),[{job:1,total:170.25,state:'open',answered:null,declinedLines:[]}]);
    await assert.rejects(manage('overview',{},users.pascal),/AH_ADMIN_REQUIRED/);
    await assert.rejects(manage('revoke',{id:r.id},users.other),/AH_APPROVAL_CHANGED/);
    const result=await customer(first.token);
    assert.deepEqual(result.offer,first.preview);
    assert.doesNotMatch(JSON.stringify(result),/intern|Meier|Einkauf|BL123|garage_id/);
    assert.equal(result.choice,null);
  });
  await t.test('Genau eine Entscheidung, keine Freigabe durch blosses Öffnen',async()=>{
    assert.equal((await manage('read'))[0].state,'open');
    const both=await Promise.all([customer(first.token,'declined'),customer(first.token,'approved')]);
    assert.equal(both[0].choice,both[1].choice);
    assert.equal((await manage('read'))[0].state,both[0].choice);
    assert.ok(both[0].answered);
    assert.equal((await rpc('ah_workshop_snapshot')).data.auftraege[0].status,'geplant');
  });
  await t.test('Ersatz, Widerruf und Ablauf deaktivieren alte Links',async()=>{
    const next=data();
    const [r]=await manage('create',next);
    assert.equal(await customer(first.token),null);
    await manage('revoke',{id:r.id});
    assert.equal(await customer(next.token,'approved'),null);
    const stale=data();
    const [s]=await manage('create',stale);
    await db.query("update ah_approvals.requests set expires=now()-interval '1 second' where id=$1",[s.id]);
    assert.equal(await customer(stale.token),null);
    assert.equal((await manage('read'))[0].state,'expired');
  });
  await t.test('Veränderter Auftrag sperrt ausstehenden Link, frühere Entscheide bleiben nachvollziehbar',async()=>{
    const next=data();
    await manage('create',next);
    await db.query(`update public.ah_workshops set document=jsonb_set(document,'{auftraege,0,positionen,0,preis}','185') where garage_id=$1`,[garages.own]);
    assert.equal(await customer(next.token,'approved'),null);
    const rows=await manage('read');
    assert.equal(rows[0].state,'changed');
    assert.equal(rows.at(-1).same,false);
    assert.equal(rows.at(-1).offer.total,170.25);
  });
});
