'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const html=require('node:fs').readFileSync(require.resolve('../index.html'),'utf8');
function section(first,last){
  const from=html.indexOf(first),to=html.indexOf(last,from);
  assert.ok(from>=0&&to>from,first);
  return html.slice(from,to);
}
function editor(){
  const fields={'a-auftragstyp':'kunde','a-kunde':'1','a-status':'offen'};
  const db={kunden:[{id:1,rabatt:'15'},{id:2,rabatt:0},{id:3},{id:4,rabatt:'150'}],auftraege:[]};
  const app={fields,db,val:key=>fields[key],_editAuftragId:null,renderApos(){},updateAposSubtotal(){},
    showToast(msg){app.warning=msg;}};
  vm.runInNewContext(section('function customerDiscount(','function customerFields(')+
    section('let _apos=[],','function removeApos(')+'\nthis.rows=_apos;',app);
  app.select=id=>{fields['a-kunde']=String(id);app.aeRefreshDiscount();};
  return app;
}
test('Standardrabatt akzeptiert leere Felder, Dezimalwerte und beide Grenzen',()=>{
  const e=editor();
  for(const input of [null,undefined,'',0,'0'])assert.equal(e.customerDiscount(input),0);
  assert.equal(e.customerDiscount('7.5'),7.5);
  assert.equal(e.customerDiscount('100'),100);
  for(const bad of [-1,101,NaN,Infinity,'150','15 Prozent',false,{}])assert.equal(e.customerDiscount(bad),null);
});
test('Kundenwechsel setzt den automatischen Rabatt zurück, einschliesslich leerer Auswahl',()=>{
  const e=editor();
  e.addApos();e.addApos();
  for(const [id,expected] of [[1,15],['',0],[2,0],[1,15],[3,0],[4,0],[1,15]]){
    e.select(id);
    assert.deepEqual(Array.from(e.rows,p=>p.rabatt),[expected,expected]);
  }
  assert.match(e.warning,/Standardrabatt/);
});
test('Vereinbarte Preise, ausdrücklich null Prozent und gespeicherte Zeilen bleiben geschützt',()=>{
  const e=editor();
  e.addApos({_bmIndex:0,rabatt:15});
  e.addApos({_bmIndex:1});
  e.addApos({rabatt:0});
  e.addApos({rabatt:12});
  e.addApos();e.rows.at(-1).rabatt=8;
  for(const id of [2,1,4]){
    e.select(id);
    assert.deepEqual(Array.from(e.rows,p=>p.rabatt),[15,0,0,12,8]);
  }
});
test('Interne Arbeit und Offerte erhalten keinen automatischen Kundenrabatt',()=>{
  const e=editor();
  e.addApos();
  e.fields['a-auftragstyp']='intern';e.select(1);
  assert.equal(e.rows[0].rabatt,0);
  e.fields['a-auftragstyp']='kunde';e.fields['a-status']='offerte';e.addApos();
  e.select(1);
  assert.deepEqual(Array.from(e.rows,p=>p.rabatt),[0,0]);
  e._editAuftragId=5;e.db.auftraege.push({id:5,status:'offerte'});
  e.fields['a-status']='offen';e.addApos();e.select(1);
  assert.deepEqual(Array.from(e.rows,p=>p.rabatt),[0,0,0]);
});
