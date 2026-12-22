import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users,garages} from './support/workshop-db.mjs';

test('AUTEON · Fahrzeug und Auftragsreferenz im geprüften Kontext',async t=>{
  const {db,rpc,authenticated,close}=await workshopDatabase();
  t.after(close);
  const vin='TEST1234567890123',claim='ab'.repeat(32);
  const data=seedWorkshop();
  data.auftraege[0].datum='2026-12-22';
  data.fahrzeuge[0].vin=' \uFEFFteSt12\n345\u00A067\u202F890\t123 ';
  await rpc('ah_workshop_import',{p_request_id:randomUUID(),p_data:data});
  await rpc('ah_workshop_import',{p_request_id:randomUUID(),p_data:data},users.other);
  const set=async ({customer={},car={},other={},job={}}={})=>{
    const doc=structuredClone(data);
    Object.assign(doc.kunden[0],customer);
    Object.assign(doc.auftraege[0],job);
    Object.assign(doc.fahrzeuge[0],car);
    Object.assign(doc.fahrzeuge[1],other);
    await db.query('update public.ah_workshops set document=$1 where garage_id=$2',
      [JSON.stringify(doc),garages.own]);
  };
  const read=({job=1,user=users.admin,expected=null,key=claim}={})=>authenticated(user,async tx=>
    (await tx.query('select public.ah_auteon_context($1,$2,$3,$4,$5) as result',
      [user,garages.own,job,expected?key:null,expected?JSON.stringify(expected):null])).rows[0].result);

  await t.test('Nur VIN und Referenz ergänzen den Auftrag, ohne fremde Werkstätten zu berücksichtigen',async()=>{
    assert.deepEqual(await read(),{garage:garages.own,mode:'standard',job:1,kid:1,fid:1,
      version:'',material:[],vin,vinProblem:false,reference:'A-260001'});
    for(const user of [users.other,users.pascal])await assert.rejects(read({user}),{code:'42501'});
    await set({car:{kundeId:2}});
    await assert.rejects(read(),/AH_AUTEON_ORDER/);
  });

  await t.test('Fehlende VIN von ungültigen oder mehrfach vorhandenen VIN unterscheiden',async()=>{
    for(const value of [undefined,null,'','\t \u3000']){
      await set({car:{vin:value}});
      const result=await read();
      assert.equal(result.vin,'');
      assert.equal(result.vinProblem,false);
    }
    for(const value of ['I','O','Q','-','Ä','0'.repeat(17),'A'.repeat(17),
      vin.slice(1),vin+'0',123,false,[vin],{vin}]){
      await set({car:{vin:typeof value==='string'&&value.length===1?value+vin.slice(1):value}});
      const result=await read();
      assert.equal(result.vin,'');
      assert.equal(result.vinProblem,true);
    }
    for(const status of ['aktiv','inaktiv']){
      await set({other:{vin:vin.toLowerCase(),kundeId:2,status}});
      const result=await read();
      assert.equal(result.vin,'');
      assert.equal(result.vinProblem,true);
    }
    await set({other:{vin,geloescht:true}});
    assert.equal((await read()).vin,vin);
  });

  await t.test('Auftrag, Offerte, grosse Nummern und ungültige Daten',async()=>{
    for(const [id,status,datum,reference] of [
      [1614,'geplant','2026-12-22','A-261614'],[9,'offerte','2024-02-29','O-240009'],
      [98765,'in_arbeit','2007-03-04','A-0798765'],
      [Number.MAX_SAFE_INTEGER,'offen','2024-12-31','A-249007199254740991'],
    ]){
      await set({job:{id,status,datum}});
      assert.equal((await read({job:id})).reference,reference);
    }
    for(const datum of [null,undefined,'','2026-02-29','2026-13-01','2026-01-01 Privat','22.12.2026']){
      await set({job:{datum}});
      assert.equal((await read()).reference,'Autohelfer 1');
    }
  });

  await t.test('Auch ohne Zeitstempel machen Änderungen die Vorschau vor der Reservierung ungültig',async()=>{
    await set();
    const expected=await read();
    for(const change of [{car:{vin:'TEST1234567890124'}},{other:{vin}},
      {job:{datum:'2027-01-01'}},{job:{status:'offerte'}}]){
      await set(change);
      await assert.rejects(read({expected}),/AH_AUTEON_STALE/);
    }
    await set({car:{vin:''}});
    const missing=await read();
    await set({car:{vin:'unvollständig'}});
    await assert.rejects(read({expected:missing}),/AH_AUTEON_STALE/);
    await set();
    assert.equal((await read({expected})).claimed,true);
    assert.equal((await read({expected})).claimed,false);
  });

  await db.query('select ah_core.operation_provision($1,$2)',[garages.own,users.admin]);
  await t.test('Privat, Firma und Altbestände ohne Kundenart enthalten nur die eindeutige Angabe',async()=>{
    for(const [customer,name] of [
      [{firma:'Ignorieren',nachname:'Müller'},'Müller'],
      [{kundenArt:'firma',firma:'Räder & Co.',nachname:'Privat'},'Räder & Co.'],
      [{kundenArt:'firma',firma:''},''],
      [{kundenArt:'privat',nachname:undefined,firma:'Falsch'},''],
      [{kundenArt:undefined},'Meier'],
      [{kundenArt:null,firma:'Süd AG',nachname:'  '},'Süd AG'],
      [{kundenArt:'',firma:'Mehrdeutig'},''],
      [{kundenArt:undefined,firma:'Mehrdeutig'},''],
      [{kundenArt:undefined,firma:42},''],
      [{kundenArt:'unbekannt'},''],
      [{kundenArt:['firma'],firma:'Falsch'},''],
    ]){
      await set({customer:{vorname:'Auslassen',aspName:'Vertraulich',...customer}});
      assert.deepEqual((await read()).referenceParts,{customer:name,brand:'VW',model:'Golf'});
    }
  });

  await t.test('Falsche Datentypen, Leerraum und Überlänge nur im betroffenen Feld auslassen',async()=>{
    const limit='ä'.repeat(256);
    await set({customer:{nachname:limit},car:{marke:limit,modell:limit}});
    assert.deepEqual((await read()).referenceParts,{customer:limit,brand:limit,model:limit});
    for(const value of [undefined,null,false,42,['Text'],{text:'Privat'},' \u00a0\t',limit+'a']){
      await set({customer:{nachname:value},car:{modell:value,typ:'Kein Ersatz'}});
      assert.deepEqual((await read()).referenceParts,{customer:'',brand:'VW',model:''});
      await set({customer:{kundenArt:'firma',firma:value},car:{marke:value}});
      assert.deepEqual((await read()).referenceParts,{customer:'',brand:'',model:'Golf'});
    }
  });

  await t.test('Geänderte Namen oder Fahrzeugangaben ohne neue Auftragsversion sperren die Reservierung',async()=>{
    const key='fe'.repeat(32);
    await set();
    const expected=await read();
    for(const change of [{customer:{nachname:'Anders'}},{customer:{kundenArt:'firma',firma:'Süd AG'}},
      {car:{marke:'Ford'}},{car:{modell:'Kuga'}}]){
      await set(change);
      await assert.rejects(read({key,expected}),/AH_AUTEON_STALE/);
    }
    await set();
    await assert.rejects(read({key,expected:{...expected,referenceParts:undefined}}),/AH_AUTEON_STALE/);
    assert.equal((await read({key,expected})).claimed,true);
    assert.equal((await read({key,expected})).claimed,false);
  });
});
