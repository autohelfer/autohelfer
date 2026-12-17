'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');

const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
const app={
  _st:{fahrzeugId:3,ersatzwagenFzId:2},ahToday:{plate:f=>f.kennzeichen},
  esc:s=>String(s).replaceAll('<','&lt;'),icn:()=>''
};
for(const name of ['ewGearCode','ewGearLabel','ewGearChoice','stCarPicker']){
  const start=html.indexOf('function '+name+'(');
  assert.ok(start>=0,name);
  vm.runInNewContext(html.slice(start,html.indexOf('\n}',start)+2),app);
}

test('Getriebe aus dem Wagenbuch auch bei älteren Schreibweisen erkennen',()=>{
  for(const value of ['automat','Automat',' Automatik ','AUTOMATIC']){
    assert.equal(app.ewGearLabel(value),'Automat');
    assert.match(app.ewGearChoice(value),/value="automat" checked/);
  }
  for(const value of ['manuell','Manuell','Handschaltung','Schaltgetriebe']){
    assert.equal(app.ewGearLabel(value),'Manuell');
    assert.match(app.ewGearChoice(value),/value="manuell" checked/);
  }
});

test('Keine Vermutung oder Vorauswahl bei fehlenden und uneindeutigen Angaben',()=>{
  for(const value of [undefined,null,'','Halbautomatik','kein Automat','<img>']){
    assert.equal(app.ewGearLabel(value),'Getriebe unbekannt');
    const picker=app.ewGearChoice(value);
    assert.match(picker,/value="" checked/);
    assert.equal(picker.match(/ checked/g).length,1);
    assert.doesNotMatch(picker,/<img>/);
  }
});

test('Schnelltermin zeigt das Getriebe pro Ersatzwagen vor der Auswahl',()=>{
  const fleet=['Manuell','Automatik',''].map((getriebe,i)=>({
    id:i+1,kennzeichen:'BL '+(10+i),bezeichnung:'Musterwagen',getriebe
  }));
  for(const period of [' — frei am 17.12.2026','']){
    const cards=app.stCarPicker(fleet,period);
    assert.match(cards,/data-st-ew-fz="1" aria-pressed="false"[^]*?BL 10[^]*?>Manuell</);
    assert.match(cards,/data-st-ew-fz="2" aria-pressed="true"[^]*?BL 11[^]*?>Automat</);
    assert.match(cards,/data-st-ew-fz="3" aria-pressed="false"[^]*?BL 12[^]*?>Getriebe unbekannt</);
    assert.equal(cards.match(/class="st-vgear"/g).length,3);
  }
  const customer=app.stCarPicker([{id:3,kennzeichen:'BL 30',marke:'VW',modell:'Golf',erstzulassung:'2020-03-05'}]);
  assert.match(customer,/data-st-fz="3" aria-pressed="true"/);
  assert.match(customer,/VW Golf · 2020/);
  assert.doesNotMatch(customer,/st-vgear|Getriebe/);
});
