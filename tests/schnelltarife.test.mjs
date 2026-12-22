import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

const base=garages.own,admin=users.admin;
const empty={t16:null,t18:null,t19:null,r18:null,r19:null,wheel:null,tyre:null,oil:null,small:null};
const rates={...empty,t16:0.01,t18:150,t19:180,r18:95,r19:110,oil:65.75,small:99999};
const g={name:'Garage Test',strasse:'',plz:'',ort:'',uid:'',telefon:'',email:'',iban:'',claim:'',tagline:'',web:'',
  zahlungsbedingungen:'',zahlungsfrist:'30',stundenansatz:175,mwstPflichtig:true,mwstSatz:8.1};

test('Garagenpreise im eigenen Abschnitt der gemeinsamen Einstellungen',async t=>{
  const {db,rpc,close}=await workshopDatabase();
  t.after(close);
  for(const actor of [admin,users.other]){
    await rpc('ah_workshop_import',{p_request_id:randomUUID(),p_data:seedWorkshop()},actor);
  }
  const call=(p_rev=-1,p_change=null,p_garage=base,actor=admin)=>
    rpc('ah_garage_settings',{p_actor:actor,p_garage,p_rev,p_change},actor);

  await t.test('Keine Vorbelegung, unabhängige Speicherung, Feldhistorie und Versionsschutz',async()=>{
    assert.deepEqual((await call()).data,{});
    const first=await call(0,{p:empty});
    assert.deepEqual(first.data,{p:empty});
    assert.deepEqual(first.history[0].fields.sort(),Object.keys(empty).map(k=>'p.'+k).sort());
    const both=await call(first.rev,{p:rates,g});
    assert.deepEqual(both.data,{p:rates,g});
    assert.deepEqual(await call(both.rev,{p:rates}),both);
    await assert.rejects(call(first.rev,{p:empty}),/AH_SETTINGS_CONFLICT/);
    const oldClient=await call(both.rev,{g:{...g,stundenansatz:180}});
    assert.deepEqual(oldClient.data.p,rates);
    assert.deepEqual(oldClient.history[0].fields,['g.stundenansatz']);
    const cleared=await call(oldClient.rev,{p:{...rates,t18:null}});
    assert.deepEqual(cleared.data,{p:{...rates,t18:null},g:oldClient.data.g});
    assert.deepEqual(cleared.history[0].fields,['p.t18']);
    assert.deepEqual(await call(),cleared);
  });

  await t.test('Nur vollständige Tarife in CHF und Rappen oder null, keine weiteren Daten',async()=>{
    const before=await call();
    const {r19,...missing}=rates;
    for(const change of [
      {p:null},{p:[]},{p:{}},{p:missing},{p:{...rates,extra:42}},
      {p:rates,other:{}},{p:rates,f:{name:'Test'}},{p:rates,g:{...g,stundenansatz:0}},
      ...[0,-1,0.001,100000,95.999,'95',true,[],{},''].map(r18=>({g,p:{...rates,r18}}))
    ])await assert.rejects(call(before.rev,change),/AH_SETTINGS_INVALID/,JSON.stringify(change));
    assert.deepEqual(await call(),before);
  });

  await t.test('Nur Admins der jeweiligen Garage, getrennte Preise je Betriebsart',async()=>{
    const before=await call();
    for(const actor of [users.pascal,users.other]){
      await assert.rejects(call(-1,null,base,actor),/AH_SETTINGS_DENIED/);
      await assert.rejects(call(before.rev,{p:rates},base,actor),/AH_SETTINGS_DENIED/);
    }
    for(const fn of ['settings_valid','settings_profile_valid']){
      for(const role of ['anon','authenticated']){
        const result=await db.query("select has_function_privilege($1,$2,'EXECUTE') as allowed",
          [role,'ah_core.'+fn+'(jsonb)']);
        assert.equal(result.rows[0].allowed,false);
      }
    }
    assert.deepEqual((await call(-1,null,garages.other,users.other)).data,{});
    const live=(await db.query('select ah_core.operation_provision($1,$2) as id',[base,admin])).rows[0].id;
    await assert.rejects(call(0,{p:rates},live),/AH_OPERATION_SCOPE/);
    await rpc('ah_operation_start',{p_actor:admin,p_base:base,p_live:live,p_settings:{}});
    assert.deepEqual((await call(-1,null,live)).data,{});
    const saved=await call(0,{p:{...empty,oil:75}},live);
    assert.equal(saved.rev,1);
    assert.deepEqual((await call(-1,null,live)).data,{p:{...empty,oil:75}});
    assert.deepEqual(await call(),before);
  });
});
