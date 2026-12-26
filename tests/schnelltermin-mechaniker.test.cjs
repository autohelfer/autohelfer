const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const code = ['stSave','stService','stDefaults','stTireIntent','tmMounting','stTireCalc','rlMountParts','stKurzinfo','stCustomerCars','stTeamRefresh','wpPositiveHours','stZeitNorm'].map(name=>{
  const start=html.indexOf((name==='stSave'?'async ':'')+'function '+name+'(');
  const end=html.indexOf('\n}',start);
  assert.ok(start>=0&&end>start,name);
  return html.slice(start,end+2);
}).join('\n');

const day='2026-12-17', person='Luca Vogt';
function app(form={}){
  const noop=()=>{}, open=new Set(['schnelltermin-overlay']);
  const c={
    tmShow:noop,stSlotPaint:noop,planWarning:noop,planConfirm:()=>true,stReviewSchedule:async()=>true,
    _st:{step:1,kundeId:1,fahrzeugId:2,datum:day,ankunft:'10:00',abholung:'',
      dauer:'4.00',beschreibung:'Service',mechanikerName:person,...form},
    db:{kunden:[{id:1,nachname:'Muster'}],fahrzeuge:[{id:2,kundeId:1}],auftraege:[]},
    AH_SYNC:{phase:'ready',epoch:1,outbox:[]},
    ahSettings:{tireTimes:()=>({wheel:30,tyre:45,stock:15,balance:15,source:'legacy',valid:true})},
    nextId:()=>42,showPage:noop,calJumpToDate:noop,formatDateDE:d=>d,stRender:noop,showToast:noop,
    fields:{},
    el:id=>c.fields[id]??=({removeAttribute:noop,classList:{contains:k=>k==='open'&&open.has(id)}}),
    stClose:()=>open.delete('schnelltermin-overlay'),
    loadErsatzwagen:()=>({fahrzeuge:[{id:7}],ausgaben:[]}),ewVergeben:()=>false,
    ahSyncUsesCloud:()=>true,open,moves:[],writes:[],synced:false,
    saveDb(){c.writes.push('auftrag');return true;},
    async ahSyncFlush(){c.synced=true;},
    ahShared:{ready:true,async put(area,fleet,order,version){
      c.writes.push(area);
      assert.equal(fleet.ausgaben[0].auftragId,order.id);
      assert.equal(fleet.ausgaben[0].fahrzeugId,7);
      assert.equal(version,3);
      c.db.auftraege.push(order);
      return true;
    }},
    acPlan:{admin:()=>true,allow:()=>true,paint:()=>({}),async redistribute(job){
      assert.equal(c.synced,true);
      c.moves.push([job.id,job.mechanikerName,job.datum]);
    }}
  };
  vm.runInNewContext(code,c);
  return c;
}

test('Ampel erhält Datum, Dauer, Ankunft, Abholung und Wartekundenstatus aus Gastnotiz oder Terminformular',()=>{
  const c=app({step:0});
  c.el('st-suche').value='Muster Petra 0790000000 BMW X5 Radwechsel wartet';
  c.el('st-ankunft').value='830';
  let plan;
  c.acPlan.paint=(board,note,form,name)=>{
    plan={...form,name};
    return {full:true,canMove:form.wartekunde};
  };
  c.stTeamRefresh();
  assert.deepEqual(plan,{datum:day,geplantH:0.5,wartekunde:true,ankunft:'08:30',abholDatum:day,abholung:'',name:person});
  assert.equal(c.el('st-save-move').hidden,false);
  c.ahSettings.tireTimes=()=>({wheel:20,tyre:40,stock:10,balance:10,source:'settings',valid:true});
  c.stTeamRefresh();assert.equal(plan.geplantH,0.333333);assert.equal(Math.ceil(plan.geplantH*60),20);
  Object.assign(c._st,{step:1,datum:'2026-12-18',abholDatum:'2026-12-21',wartekunde:false});
  c.el('st-duration').value='2.5';
  c.el('st-abholung').value='1645';
  c.stTeamRefresh();
  assert.deepEqual(plan,{datum:'2026-12-18',geplantH:2.5,wartekunde:false,ankunft:'08:30',abholDatum:'2026-12-21',abholung:'16:45',name:person});
  assert.equal(c.el('st-save-move').hidden,true);
  assert.equal(c.el('st-save').textContent,'Trotzdem speichern');
});

test('Schnelltermin speichert die Zuteilung direkt oder lässt sie offen',async()=>{
  for(const who of [person,'']){
    const c=app({mechanikerName:who});
    await c.stSave();
    assert.deepEqual(c.writes,['auftrag']);
    assert.equal(c.db.auftraege.length,1);
    const job=c.db.auftraege[0];
    assert.equal(job.mechanikerName||'',who);
    assert.equal(job.geplantH,4);
    assert.equal(job.status,'geplant');
    assert.deepEqual(c.moves,[]);
  }
});

test('Gasttermin behält die Kurznotiz und öffnet die Umteilung für diesen Auftrag',async()=>{
  const text='Muster Petra 0790000000 BMW X5 Radwechsel';
  const c=app({gast:true,kundeId:null,fahrzeugId:null,beschreibung:text,dauer:'0.50'});
  await c.stSave(true);
  const job=c.db.auftraege[0];
  assert.equal(job.schnellinfo,text);
  assert.equal(job.beschreibung,'Radwechsel');
  assert.equal(job.mechanikerName,person);
  assert.equal(job.kundeId,null);
  assert.deepEqual(c.moves,[[42,person,day]]);
});

test('Ersatzwagen und Mechaniker werden zusammen genau einmal reserviert',async()=>{
  const c=app({ersatzwagen:true,ersatzwagenFzId:7,ewVersion:3});
  await c.stSave(true);
  assert.deepEqual(c.writes,['cars']);
  assert.equal(c.db.auftraege.length,1);
  assert.equal(c.db.auftraege[0].mechanikerName,person);
  assert.deepEqual(c.moves,[[42,person,day]]);
});

test('Ungültige oder nicht berechtigte Zuteilung verhindert auch die Wagenreservation',async()=>{
  for(const guard of ['allow','admin']){
    const c=app({ersatzwagen:true,ersatzwagenFzId:7,ewVersion:3});
    c.acPlan[guard]=()=>false;
    await c.stSave(true);
    assert.deepEqual(c.writes,[]);
    assert.deepEqual(c.moves,[]);
    assert.ok(c.open.has('schnelltermin-overlay'));
  }
});

test('Fehlgeschlagene Speicherung öffnet keine Umteilung und lässt das Formular offen',async()=>{
  for(const car of [false,true]){
    const c=app({ersatzwagen:car,ersatzwagenFzId:car?7:null,ewVersion:3});
    c.saveDb=()=>false;
    c.ahShared.put=async()=>false;
    await c.stSave(true);
    assert.equal(c.db.auftraege.length,0);
    assert.deepEqual(c.moves,[]);
    assert.ok(c.open.has('schnelltermin-overlay'));
  }
});

test('Kein Umteilen nach fehlgeschlagenem Abgleich oder bei neu geöffnetem Formular',async()=>{
  for(const change of [
    c=>{c.AH_SYNC.error=true;},c=>{c.AH_SYNC.storageError=true;},c=>c.AH_SYNC.outbox.push({}),
    c=>{c.AH_SYNC.conflict=true;},c=>{c.AH_SYNC.epoch++;},c=>{c._st={};},
    c=>c.open.add('schnelltermin-overlay'),c=>c.open.add('modal-auftrag')
  ]){
    const c=app();
    c.ahSyncFlush=async()=>{c.synced=true;change(c);};
    await c.stSave(true);
    assert.deepEqual(c.writes,['auftrag']);
    assert.deepEqual(c.moves,[],String(change));
  }
});

test('R44 · Deaktivierung zwischen Öffnen und Speichern sperrt den Schnelltermin',async()=>{
 for(const attrs of [{status:'inaktiv'},{geloescht:true}]){
   const c=app();Object.assign(c.db.kunden[0],attrs);
   await c.stSave();
   assert.equal(c.db.auftraege.length,0);assert.deepEqual(c.writes,[]);
 }
});
