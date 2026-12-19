import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {workshopDatabase,seedWorkshop,users} from './support/workshop-db.mjs';

// Synthetische Rasterbilder mit einem Strich (JPEG) und einer Zickzacklinie (PNG).
const jpeg='data:image/jpeg;base64,'+
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQ'+
  'CgwSExIQEw8QEBD/wAALCAAMABgBAREA/8QAGAAAAgMAAAAAAAAAAAAAAAAAAAYBBAf/xAAjEAABBAICAgIDAAAAAAAAAAABAgMFEQQG'+
  'ABIHMRMhIkFR/9oACAEBAAA/ANOXp29a6VPaRvTuYzalCM2QKzG7JBpGUkjIR+/tZdq/XIV5PfgLR5F1GS19CLuQYBz44gEAKL7Q7Nj7'+
  'u3W2wP7xwipeJncJuShJPEkMR2+j+K8l1tVe6UkkHlvhxfY0DT8PYk7XHwbODKfn8j+GpWOMjsCD8yGyEve7HcKo0RR5/9k=';
const png='data:image/png;base64,'+
  'iVBORw0KGgoAAAANSUhEUgAAAFAAAAAoAQAAAABBG0CsAAAAlklEQVQY063QMQ7DIAwF0E8ZGDkCR8nRiJSDha3X6A3KmMGK+21QurZS'+
  'kBAPZIMN9Br4kc9JWXSb7FXDZBuLzaDnpEQVVGePemBxtqQdxYlMZqPw5DXYGdeQjI3ZK4IRDF/BPcQPwCh0RD4G5sEyhIyDBxmMc1Sr'+
  'YbBYZXgYsxea7ObkXSTr9O295av5s3z/Yf/rz27nB2bpNDXq9jg8AAAAAElFTkSuQmCC';
const mark={x:250,y:650,text:'Kratzer'};
const photo={side:'front',src:jpeg,marks:[mark]};

test('Digitale Fahrzeugannahme',async t=>{
  const {db,rpc,authenticated,close}=await workshopDatabase();
  t.after(close);
  const seed=seedWorkshop(),arrival=seed.auftraege[0].datum+'T07:30:00Z';
  seed.kunden.push({...seed.kunden[0],id:2,nachname:'Neuer Halter'});
  Object.assign(seed.auftraege[0],{notizen:'Vorhandene Notiz',mechNotizen:'Werkstattbericht',kundeUnterschrift:'Altbestand'});
  seed.auftraege[1].eingetroffenAm=arrival;
  seed.fahrzeuge[0].vin='WVWTEST1111111111';
  for(const user of [users.admin,users.other])await rpc('ah_workshop_import',{p_data:seed,p_request_id:randomUUID()},user);
  const view=(p_job=1,user=users.admin)=>rpc('ah_vehicle_intake',{p_job},user);
  const save=(p_data,p_job=1,p_request=randomUUID(),user=users.admin)=>rpc('ah_vehicle_intake',{p_data,p_job,p_request},user);
  const snapshot=(user=users.admin)=>rpc('ah_workshop_snapshot',{},user);
  const state=async(user=users.admin)=>{
    const {data,revision}=await snapshot(user);
    return {data,revision};
  };
  const patch=async(id,fields,kind='auftraege')=>{
    const before=(await snapshot()).data[kind].find(r=>r.id===id);
    return rpc('ah_workshop_patch',{p_request_id:randomUUID(),p_operations:[{kind,id,before,after:{...before,...fields}}]});
  };
  const count=async()=>Number((await db.query('select count(*) as n from ah_core.vehicle_intake')).rows[0].n);
  const first=await view();
  assert.ok(first.basis);
  assert.match(first.basis.terms,/Kostendach.*Rücksprache/);
  assert.equal(first.protocol,null);
  const data={basis:first.basis,km:'86000',wishes:'Wischer ersetzen',limitCents:125000,
    condition:'damage',notes:'Stossfänger vorne',photos:[photo],signature:png};

  await t.test('Nur die Leitung der jeweiligen Garage hat über die Funktion Zugriff',async()=>{
    const before=await state();
    for(const user of [users.pascal,users.ruben,null]){
      await assert.rejects(view(1,user));
      await assert.rejects(save(data,1,randomUUID(),user));
    }
    for(const user of Object.values(users)){
      await assert.rejects(authenticated(user,tx=>tx.query('select * from ah_core.vehicle_intake')),/permission denied/);
      await assert.rejects(authenticated(user,tx=>tx.query('delete from ah_core.vehicle_intake')),/permission denied/);
    }
    for(const sql of ['select public.ah_vehicle_intake(1)','select * from ah_core.vehicle_intake']){
      await assert.rejects(db.transaction(async tx=>{await tx.exec('set local role anon');return tx.query(sql);}),/permission denied/);
    }
    await assert.rejects(save(data,99));
    assert.deepEqual(await state(),before);
    assert.equal(await count(),0);
  });

  await t.test('Ungültige Annahmen ändern weder Kilometerstand, Ankunft noch Protokoll',async()=>{
    const before=await state();
    const bad=[
      {basis:null},{basis:{...first.basis,terms:'Geändert'}},{km:'-200'},{km:'100.25'},{km:'abc'},{km:'10000000'},{km:86000},
      {limitCents:-1},{limitCents:100000000},{limitCents:1.5},{limitCents:undefined},{limitCents:'100'},
      {wishes:'x'.repeat(2001)},{notes:'x'.repeat(1501)},{signature:null},{signature:jpeg},{unexpected:true},
      {condition:'unknown'},{notes:'',photos:[]},{notes:'   ',photos:[{...photo,marks:[]}]},
      {condition:'clear'},{condition:'unchecked'},{photos:[photo,photo]},
      {photos:Array(5).fill({...photo,side:'detail'})},{photos:[{...photo,marks:Array(13).fill(mark)}]},
      {photos:[{...photo,side:'unknown'}]},{photos:[{...photo,src:'https://example.invalid/car.jpg'}]},
      {signature:'data:image/svg+xml;base64,PHN2Zy8+'}
    ];
    for(const coord of [{text:'x'.repeat(181)},{x:-1},{x:1001},{y:1001},{y:0.25},{x:null}]){
      bad.push({photos:[{...photo,marks:[{...mark,...coord}]}]});
    }
    await assert.rejects(save(data,1,null));
    for(const [i,fields] of bad.entries())await assert.rejects(save({...data,...fields}),'Variante '+i);
    assert.deepEqual(await state(),before);
    assert.equal(await count(),0);
    assert.equal((await view()).protocol,null);
  });

  await t.test('Abgeholt, abgeschlossen, intern und gelöscht sperren die Annahme',async()=>{
    for(const fields of [{abgeholtAm:arrival},{schnellinfo:'Gast'},{geloescht:true},{auftragstyp:'intern'},{typ:'intern'},
      ...['offerte','storniert','fertig','freigegeben','erledigt','fakturiert'].map(status=>({status}))]){
      const {basis}=await view(3);
      await patch(3,fields);
      const before=await state();
      await assert.rejects(save({...data,basis},3),JSON.stringify(fields));
      assert.deepEqual(await state(),before);
      await patch(3,{abgeholtAm:undefined,schnellinfo:undefined,geloescht:undefined,auftragstyp:undefined,typ:undefined,status:'geplant'});
    }
    assert.equal(await count(),0);
  });

  await t.test('Änderungen am Auftrag, an der Fahrzeugzuordnung oder am Halter machen die Vorschau ungültig',async()=>{
    for(const [kind,fields] of [['auftraege',{kmEingang:'95900'}],['auftraege',{fahrzeugId:3}],['fahrzeuge',{kundeId:2}]]){
      const {basis}=await view(4);
      await patch(4,fields,kind);
      const before=await state();
      await assert.rejects(save({...data,basis},4),JSON.stringify(fields));
      assert.deepEqual(await state(),before);
      await patch(4,kind==='fahrzeuge'?{kundeId:1}:{kmEingang:undefined,fahrzeugId:4},kind);
    }
    assert.equal(await count(),0);
  });

  await t.test('Speichern ist atomar und idempotent. Sensible Angaben bleiben im privaten Protokoll',async()=>{
    const before=await state(),other=await state(users.other),request=randomUUID();
    const input={...data,basis:(await view()).basis};
    const [saved,retry]=await Promise.all([save(input,1,request),save(input,1,request)]);
    assert.ok(Date.parse(saved.at));
    assert.equal(saved.snapshot.revision,before.revision+1);
    assert.equal(retry.at,saved.at);
    assert.deepEqual(retry.snapshot.data,saved.snapshot.data);
    assert.equal(retry.snapshot.revision,saved.snapshot.revision);
    const [job,...others]=saved.snapshot.data.auftraege;
    assert.deepEqual(others,before.data.auftraege.slice(1));
    assert.equal(job.kmEingang,input.km);
    assert.equal(job.eingetroffenAm,saved.at);
    for(const key of ['notizen','mechNotizen','kundeUnterschrift','status','positionen','material','checkliste','mechFotos']){
      assert.deepEqual(job[key],before.data.auftraege[0][key],key);
    }
    assert.deepEqual(job.fahrzeugannahme,{job:1,kid:1,fid:1,at:saved.at,wishes:input.wishes,
      notes:input.notes,condition:input.condition,count:1,hasLimit:true});
    const {protocol}=await view();
    assert.ok(protocol.by);
    assert.deepEqual(protocol,{...input,at:saved.at,by:protocol.by});
    assert.doesNotMatch(JSON.stringify(await state(users.pascal)),/data:image|limitCents|125000|Kratzer/);
    await assert.rejects(view(1,users.pascal));
    const after=await state();
    await assert.rejects(save({...input,wishes:'Neue Vorgabe'},1,request));
    await assert.rejects(save(input));
    await assert.rejects(save({...input,basis:(await view(2)).basis},2,request));
    assert.equal(await count(),1);
    assert.deepEqual(await state(),after);
    assert.deepEqual(await state(users.other),other);
    assert.equal((await view(1,users.other)).protocol,null);
  });

  await t.test('Nach Abschluss bleibt das Original lesbar, bei neuer Fahrzeugzuordnung sind private Daten gesperrt',async()=>{
    const original=(await view()).protocol;
    await patch(1,{status:'fertig'});
    assert.deepEqual((await view()).protocol,original);
    await patch(1,{fahrzeugId:2});
    await assert.rejects(view());
    await patch(1,{fahrzeugId:1});
    await patch(1,{vin:'WVWTEST2222222222'},'fahrzeuge');
    await assert.rejects(view());
    await patch(1,{vin:seed.fahrzeuge[0].vin},'fahrzeuge');
    assert.deepEqual((await view()).protocol,original);
  });

  await t.test('Zweite Garage speichert zur gleichen Auftragsnummer ein unabhängiges Protokoll',async()=>{
    const before=await state(),{basis}=await view(1,users.other);
    const extra={...data,basis,wishes:'Batterie prüfen',condition:'clear',notes:'',photos:[],limitCents:null};
    await save(extra,1,randomUUID(),users.other);
    assert.equal((await view(1,users.other)).protocol.wishes,extra.wishes);
    assert.equal((await view()).protocol.wishes,data.wishes);
    assert.deepEqual(await state(),before);
    assert.equal(await count(),2);
  });

  await t.test('Bereits bestätigte Ankunft bleibt erhalten. Null Franken ist ein gültiges Limit',async()=>{
    const {basis}=await view(2);
    const input={...data,basis,condition:'unchecked',notes:'',photos:[],limitCents:0};
    const result=await save(input,2);
    assert.equal(result.snapshot.data.auftraege[1].eingetroffenAm,arrival);
    assert.equal((await view(2)).protocol.limitCents,0);
    assert.equal(result.snapshot.data.auftraege[1].fahrzeugannahme.hasLimit,true);
  });

  await t.test('Acht Bilder, zwölf Markierungen und Grenzkoordinaten bleiben lesbar',async()=>{
    const {basis}=await view(3);
    const photos=['left','front','right','rear','detail','detail','detail','detail'].map(side=>({...photo,side,marks:[]}));
    photos[0].marks=Array.from({length:12},(_,i)=>({...mark,x:i?1000:0,y:i?0:1000}));
    const input={...data,basis,photos,limitCents:99999999,notes:''};
    const result=await save(input,3);
    assert.equal(result.snapshot.data.auftraege[2].fahrzeugannahme.count,8);
    assert.deepEqual((await view(3)).protocol.photos,photos);
  });
});
