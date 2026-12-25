const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const day='2026-12-25',api={isoDate:()=>day};
function fn(name){const a=html.indexOf('function '+name+'('),b=html.indexOf('\n}',a);assert.ok(a>=0&&b>a,name);return html.slice(a,b+2);}
vm.runInNewContext(['rlProfilwert','rlProfilOk','rlGueltigerTag','rlMounted','rlInspection','rlBewertung','rlReplacementDraft','rlReplacementValues'].map(fn).join('\n'),api);
const plain=x=>JSON.parse(JSON.stringify(x));
function inspected(grade='recommend',axle='front',note='Ersatz vorne dokumentiert'){
  const row={id:7,kundeId:1,fahrzeugId:2,saison:'winter',umfang:'komplett',zustand:'nok',
    pruefDatum:day,pruefAnlass:'Service',handlungsbedarf:note,ptVL:2,ptVR:2,ptHL:5,ptHR:5};
  row.montagePruefung={setId:7,day,occasion:'Service',grade,axle,note,profiles:[2,2,5,5]};return row;
}
test('Fehlende Angaben und NOK allein bleiben ohne Ersatzmenge und Achsvermutung',()=>{
  for(const row of [null,{}, {zustand:'nok'}, {zustand:'nok',handlungsbedarf:'Reifen ersetzen'}])
    assert.deepEqual(plain(api.rlReplacementDraft(row)),{ersatzbedarf:null,ersatzAchse:null});
});
test('Nur ein aktueller identischer Montagebefund mit bekanntem Grad und bekannter Achse füllt vor',()=>{
  for(const grade of ['recommend','replace'])for(const axle of ['front','rear','all'])
    assert.deepEqual(plain(api.rlReplacementDraft(inspected(grade,axle))),{ersatzbedarf:true,ersatzAchse:axle});
  for(const change of [r=>r.ptVL=4,r=>r.pruefDatum='2026-12-24',r=>r.montagePruefung.setId=8,
    r=>r.montagePruefung.grade='nok',r=>r.montagePruefung.axle=null,
    r=>{r.pruefDatum='2026-12-26';r.montagePruefung.day=r.pruefDatum;}]){
    const row=inspected();change(row);assert.equal(api.rlReplacementDraft(row).ersatzbedarf,null);
  }
});
test('Explizites Nein oder Unbekannt wird nicht aus einem alten positiven Befund zurückgesetzt',()=>{
  assert.deepEqual(plain(api.rlReplacementDraft({...inspected(),ersatzbedarf:false})),{ersatzbedarf:false,ersatzAchse:null});
  assert.deepEqual(plain(api.rlReplacementDraft({...inspected(),ersatzbedarf:null,ersatzAchse:null})),{ersatzbedarf:null,ersatzAchse:null});
  for(const note of ['Kein Ersatz notwendig','Kein Schaden','Kein Riss','Keine Schäden'])
    assert.equal(api.rlReplacementDraft(inspected('replace','all',note)).ersatzbedarf,null,note);
  assert.deepEqual(plain(api.rlReplacementValues('no','all')),{ersatzbedarf:false,ersatzAchse:null});
  assert.deepEqual(plain(api.rlReplacementValues('','')),{ersatzbedarf:null,ersatzAchse:null});
});
test('Speichern erhält unbekannte Werte und ein tatsächlich angegebenes Befunddatum',()=>{
  const start=html.indexOf('      zustand:',html.indexOf('function openRlModal(')),end=html.indexOf('      vermessungErforderlich:',start);
  function save(needValue,axisValue,date=''){
    const env={zustand:{value:'offen'},pruefDatum:{value:date},handlung:{value:'Beispielbefund'},
      need:{value:needValue},axis:{value:axisValue},rlReplacementValues:api.rlReplacementValues};
    vm.runInNewContext('globalThis.result={'+html.slice(start,end)+'};',env);return env.result;
  }
  const unknown=save('','');assert.equal(unknown.ersatzbedarf,null);assert.equal(unknown.ersatzAchse,null);assert.equal(unknown.pruefDatum,'');
  const yes=save('yes','rear',day);assert.equal(yes.ersatzbedarf,true);assert.equal(yes.ersatzAchse,'rear');assert.equal(yes.pruefDatum,day);
  assert.equal(api.rlBewertung({...yes}).state,'action');
});
test('Nach Nein oder ungeklärter Neubewertung wird kein alter positiver Montagebeleg weitergetragen',()=>{
  const from=html.indexOf('    if(r){\n      const inspection=rlInspection(r,true);',html.indexOf('function openRlModal('));
  const to=html.indexOf('    if(neu.amFahrzeug){',from);assert.ok(from>=0&&to>from);
  for(const need of ['yes','no','']){
    const r=inspected(),replacement=api.rlReplacementDraft(r),neu={...r,...api.rlReplacementValues(need,'front')};delete neu.montagePruefung;
    vm.runInNewContext(html.slice(from,to),{r,neu,replacement,rlInspection:api.rlInspection,rlSpec:()=> 'Identische Dimension'});
    assert.equal(Object.hasOwn(neu,'montagePruefung'),need==='yes');
  }
});
