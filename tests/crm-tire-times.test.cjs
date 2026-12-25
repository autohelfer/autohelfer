const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
function setup(data={}){
  const ctx={AH_SYNC:{phase:'ready',actor:'admin',garage:'garage',epoch:1},
    CURRENT_PROFILE:{id:'admin',rolle:'admin',garage_id:'garage'},CURRENT_USER:{id:'admin'},
    ahStorage:{garage:'garage',live:false},m51:{live:()=>false},el:()=>null,
    ahSyncRpc:async()=>({garage:'garage',rev:1,data,history:[]})};
  const a=html.indexOf('const ahSettings=(()=>{'),b=html.indexOf('\nfunction resetGarageSettings()',a);
  vm.runInNewContext(html.slice(a,b)+'\nglobalThis.api=ahSettings;',ctx);return ctx;
}
test('Fehlende zentrale Minuten bleiben ausdrücklich bisherige Standardzeiten',async()=>{
  const c=setup();assert.equal(c.api.tireTimes().valid,false);await c.api.refresh();
  assert.equal(JSON.stringify(c.api.tireTimes()),JSON.stringify({wheel:30,tyre:45,stock:15,balance:15,source:'legacy',valid:true}));
  c.AH_SYNC.epoch++;assert.equal(c.api.tireTimes().valid,false);
});
test('Vorhandene ungültige Werte erhalten keinen stillen Standardersatz',async()=>{
  for(const d of [null,{}, {wheel:0,tyre:40,stock:10,balance:10},{wheel:20,tyre:241,stock:10,balance:10},
    {wheel:20,tyre:40,stock:-1,balance:10},{wheel:20,tyre:40,stock:1.5,balance:10}]){
    const c=setup({d});await c.api.refresh();const result=c.api.tireTimes();
    assert.equal(result.source,'settings');assert.equal(result.valid,false);assert.notEqual(result.wheel,30);
  }
});
test('Ganze Minuten und null Zuschläge sind gültig; Rollenwechsel sperrt den Leser',async()=>{
  const c=setup({d:{wheel:20,tyre:40,stock:0,balance:0}});await c.api.refresh();
  assert.equal(c.api.tireTimes().valid,true);assert.equal(c.api.tireTimes().wheel,20);
  c.CURRENT_PROFILE.rolle='mechaniker';assert.equal(c.api.tireTimes().valid,false);
});

test('Lager-Altwerte bestätigen keine unbekannte Hinterachse beim Öffnen oder Speichern',()=>{
  const start=html.indexOf('function rlRearSync('),end=html.indexOf('\nfunction openRlModal(',start),ctx={};
  vm.runInNewContext(html.slice(start,end),ctx);
  assert.equal(ctx.rlRearSync(null),true,'Neuer Satz hat eine sichtbare bewusste Standardauswahl');
  for(const row of [{},{groesseSyncHinten:null},{groesseSyncHinten:'true'}])assert.equal(ctx.rlRearSync(row),null);
  assert.equal(ctx.rlRearSync({groesseSyncHinten:false}),false);
  const a=html.indexOf('      hersteller:',html.indexOf('function openRlModal(')),b=html.indexOf('      ptVL:',a);
  const fields=html.slice(a,b);
  const values={'rl-hersteller':'Beispiel','rl-breite':'205','rl-quer':'55','rl-rad':'R16',
    'rl-hersteller-h':'','rl-breite-h':'','rl-quer-h':'','rl-rad-h':''};
  function saved(control){const env={sync:ctx.rlRearSync({},control),el:id=>({value:values[id]})};
    vm.runInNewContext('globalThis.saved={'+fields+'};',env);return env.saved;}
  const unknown=saved({checked:false,indeterminate:true});
  assert.equal(Object.hasOwn(unknown,'groesseSyncHinten'),false);
  assert.equal(Object.hasOwn(unknown,'herstellerSyncHinten'),false);
  assert.equal(unknown.breiteH,'');assert.equal(unknown.radH,'');assert.equal(unknown.herstellerH,'');
  const same=saved({checked:true,indeterminate:false});
  assert.equal(same.groesseSyncHinten,true);assert.equal(same.breiteH,'205');assert.equal(same.radH,'R16');
  values['rl-breite-h']='225';values['rl-quer-h']='45';values['rl-rad-h']='R18';
  const knownRear=saved({checked:false,indeterminate:true});
  assert.equal(knownRear.breiteH,'225');assert.equal(knownRear.radH,'R18');
  assert.equal(Object.hasOwn(knownRear,'groesseSyncHinten'),false);
});
