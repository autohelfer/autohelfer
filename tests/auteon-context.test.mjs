import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

const admin=users.admin,base=garages.own,claim='ab01'.repeat(16);
const context='select public.ah_auteon_context($1::uuid,$2::text,$3::bigint,$4::text,$5::jsonb) as result';
const denied={code:'42501'};

test('AUTEON · Auftragskontext und Reservierungen',async t=>{
  const {db,rpc,authenticated,close}=await workshopDatabase();
  t.after(close);
  const read=({user=admin,actor=user,garage=base,job=1,key=null,expected=null}={})=>
    authenticated(user,async tx=>(await tx.query(context,[actor,garage,job,key,
      expected===null?null:JSON.stringify(expected)])).rows[0].result);
  const reserve=async args=>read({...args,expected:await read({...args,key:null})});
  const replace=(data,garage=base)=>db.query('update public.ah_workshops set document=$1 where garage_id=$2',
    [JSON.stringify(data),garage]);
  const reference=job=>'A-'+job.datum.slice(2,4)+String(job.id).padStart(4,'0');
  const data=seedWorkshop(),version='2026-12-21T12:00:00.000Z';
  data.fahrzeuge[0].vin='TEST1234567890123';
  Object.assign(data.auftraege[0],{updatedAt:version,mechFotos:['Geheimes Bild'],material:[
    {artNr:'00123',menge:2,preis:100,lieferant:'Intern',beschreibung:'Kundenname',hinweis:'Telefon',bestellStatus:'offen'},
    {artNr:'AB-7',menge:1},{artNr:'AB-8',bestellStatus:'bestellt'},{artNr:'AB-9',menge:'1.5'},
  ],teileLogistik:{'material:1':{ref:'Sensible Angaben',bestellStatus:'offen'},'positionen:0':{ref:'Andere Position'}}});
  await rpc('ah_workshop_import',{p_request_id:randomUUID(),p_data:data});
  await rpc('ah_workshop_import',{p_request_id:randomUUID(),p_data:seedWorkshop()},users.other);

  await t.test('Nur benötigte Artikeldaten, korrekte Reihenfolge und keine Logistikreferenz',async()=>{
    const expected={garage:base,mode:'standard',job:1,kid:1,fid:1,version,
      vin:data.fahrzeuge[0].vin,vinProblem:false,reference:reference(data.auftraege[0]),material:[
      {artNr:'00123',menge:2,bestellStatus:'offen'},{artNr:'AB-7',menge:1,bestellStatus:'check'},
      {artNr:'AB-8',bestellStatus:'bestellt'},{artNr:'AB-9',menge:'1.5'}]};
    assert.deepEqual(await read(),expected);
    const direct=await authenticated(admin,tx=>tx.query(
      'select public.ah_auteon_context($1,$2,1) as result',[admin,base]));
    assert.deepEqual(direct.rows[0].result,expected);
    assert.deepEqual(await read({job:2}),{garage:base,mode:'standard',job:2,kid:1,fid:2,version:'',material:[],
      vin:'',vinProblem:false,reference:reference(data.auftraege[1])});
    assert.equal((await db.query('select count(*)::int n from ah_core.auteon_claims')).rows[0].n,0);
  });

  await t.test('Nur angemeldete, aktive Admins der betreffenden Garage',async()=>{
    for(const args of [{user:users.pascal},{user:users.pascal,actor:admin},{user:users.other},
      {actor:null},{actor:users.other},{user:null,actor:admin},{garage:garages.other},{garage:null},{garage:''}]){
      await assert.rejects(read({...args,key:claim}),denied);
    }
    for(const active of [false,null]){
      await db.query('update public.profile set aktiv=$1 where id=$2',[active,admin]);
      await assert.rejects(read({key:claim}),denied);
    }
    await db.query('update public.profile set aktiv=true where id=$1',[admin]);
    await assert.rejects(db.transaction(async tx=>{
      await tx.exec('set local role anon');
      return tx.query(context,[admin,base,1,claim,null]);
    }),denied);
    for(const sql of ['select * from ah_core.auteon_claims','delete from ah_core.auteon_claims',
      'insert into ah_core.auteon_claims default values']){
      await assert.rejects(authenticated(admin,tx=>tx.query(sql)),denied);
    }
  });

  await t.test('Gast, intern, Abschluss, Löschung und uneindeutige Zuordnungen gesperrt',async()=>{
    await assert.rejects(read({job:99,key:claim}),/AH_AUTEON_ORDER/);
    for(const patch of [{schnellinfo:'Gast'},{typ:'intern'},{auftragstyp:'intern'},{geloescht:true},
      {abgeholtAm:version},{kundeId:99},{fahrzeugId:null},{material:{}},{teileLogistik:[]},
      // Isolate the closed-job rule from the separate workshop installation check.
      ...['fertig','freigegeben','storniert','erledigt','fakturiert','unbekannt',null].map(status=>({status,material:[]}))]){
      const changed=structuredClone(data);
      Object.assign(changed.auftraege[0],patch);
      await replace(changed);
      await assert.rejects(read({key:claim}),/AH_AUTEON_ORDER/);
    }
    for(const area of ['kunden','fahrzeuge','auftraege']){
      const changed=structuredClone(data);
      changed[area].push({...changed[area][0]});
      await replace(changed);
      await assert.rejects(read({key:claim}),/AH_AUTEON_ORDER/);
    }
    for(const area of ['kunden','fahrzeuge']){
      for(const patch of [{geloescht:true},{status:'inaktiv'},...(area==='fahrzeuge'?[{kundeId:2}]:[])]){
        const changed=structuredClone(data);
        Object.assign(changed[area][0],patch);
        await replace(changed);
        await assert.rejects(read({key:claim}),/AH_AUTEON_ORDER/);
      }
    }
    for(const status of ['offerte','offen','in_arbeit','geplant']){
      const changed=structuredClone(data);
      changed.auftraege[0].status=status;
      changed.auftraege[0].material=[{artNr:{vin:'privat'},menge:{foto:'privat'},bestellStatus:{preis:80}}];
      await replace(changed);
      assert.deepEqual((await read()).material,[{bestellStatus:'check'}]);
    }
    await replace(data);
  });

  await t.test('Veraltete oder fehlende Vorschau verbraucht keine Reservierung',async()=>{
    const expected=await read(),key='b'.repeat(64);
    await assert.rejects(authenticated(admin,tx=>tx.query(
      'select public.ah_auteon_context($1,$2,1,$3)',[admin,base,key])),/AH_AUTEON_STALE/);
    await assert.rejects(read({key,expected:null}),/AH_AUTEON_STALE/);
    for(const patch of [{garage:garages.other},{mode:'live'},{job:2},{kid:2},{fid:2},{version:''},
      {material:[]},{claimed:true},{version:undefined}]){
      await assert.rejects(read({key,expected:{...expected,...patch}}),/AH_AUTEON_STALE/);
    }
    const changed=structuredClone(data);
    changed.auftraege[0].material[0].menge=9;
    await replace(changed);
    await assert.rejects(read({key,expected}),/AH_AUTEON_STALE/);
    const fresh=await read({expected});
    assert.equal(fresh.material[0].menge,9);
    assert.equal((await read({key,expected:fresh})).claimed,true);
    await assert.rejects(read({key,expected}),/AH_AUTEON_STALE/);
    await replace(data);
  });

  await t.test('Dauerhaft einmal pro Garage, Auftrag und Vorgang, ohne Auftragsänderung',async()=>{
    const before=await rpc('ah_workshop_snapshot');
    for(const key of ['',claim.toUpperCase(),claim+'0',claim.slice(1),'g'.repeat(64),claim+'\n']){
      await assert.rejects(read({key}),/AH_AUTEON_CLAIM/);
    }
    const expected=await read();
    const answers=await Promise.all(Array.from({length:6},()=>read({key:claim,expected})));
    assert.equal(answers.filter(x=>x.claimed===true).length,1);
    assert.equal(answers.filter(x=>x.claimed===false).length,5);
    assert.equal((await reserve({key:'c'.repeat(64)})).claimed,true);
    assert.equal((await reserve({job:2,key:claim})).claimed,true);
    assert.equal((await reserve({garage:garages.other,user:users.other,key:claim})).claimed,true);
    assert.equal((await reserve({key:claim})).claimed,false);
    const after=await rpc('ah_workshop_snapshot');
    assert.equal(after.revision,before.revision);
    assert.deepEqual(after.data,before.data);
  });

  await t.test('Getrennte Bereiche, Inhaberprüfung vor und nach dem Aktivieren',async()=>{
    const expected=await read();
    assert.ok(!Object.hasOwn(expected,'referenceParts'));
    const live=(await db.query('select ah_core.operation_provision($1,$2) as live',[base,admin])).rows[0].live;
    const parts={customer:'Meier',brand:'VW',model:'Golf'};
    assert.deepEqual(await read(),{...expected,mode:'test',referenceParts:parts});
    for(const user of [users.pascal,users.other])await assert.rejects(read({user}),denied);
    await assert.rejects(read({key:'a'.repeat(64),expected}),/AH_AUTEON_STALE/);
    await assert.rejects(read({garage:live,key:claim}),denied);
    await rpc('ah_operation_start',{p_actor:admin,p_base:base,p_live:live,p_settings:{}});
    await assert.rejects(read({garage:live,key:claim}),/AH_AUTEON_ORDER/);
    const liveData=seedWorkshop();
    Object.assign(liveData.kunden[0],{kundenArt:'firma',firma:'Süd AG',nachname:'Kontakt',aspName:'Privat'});
    Object.assign(liveData.fahrzeuge[0],{marke:'Ford',modell:'Kuga'});
    await replace(liveData,live);
    assert.deepEqual(await reserve({garage:live,key:claim}),
      {garage:live,mode:'live',job:1,kid:1,fid:1,version:'',material:[],claimed:true,
        vin:'',vinProblem:false,reference:reference(liveData.auftraege[0]),
        referenceParts:{customer:'Süd AG',brand:'Ford',model:'Kuga'}});
    for(const user of [users.pascal,users.other])await assert.rejects(read({user,garage:live}),denied);
    assert.equal((await reserve({garage:live,key:claim})).claimed,false);
    assert.equal((await read()).version,version);
    assert.equal((await read()).mode,'test');
    assert.deepEqual((await read()).referenceParts,parts);
    await db.query('update public.profile set garage_id=$1 where id=$2',[base,users.other]);
    assert.equal((await reserve({user:users.other,key:claim})).claimed,false);
    assert.deepEqual((await read({user:users.other})).referenceParts,parts);
    await assert.rejects(read({user:users.other,garage:live,key:claim}),denied);
    await assert.rejects(read({garage:'live-'+randomUUID()}),denied);
    await db.query('update public.profile set aktiv=false where id=$1',[admin]);
    await assert.rejects(read({garage:live,key:claim}),denied);
  });
});
