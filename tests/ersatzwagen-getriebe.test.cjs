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

// Die tatsächlichen Rückgabe-Handler mit kleinem Test-DOM und isoliertem Speicher ausführen.
function returnDialog(loan,extra={}){
 const elements={},messages=[],saved=[];
 const el=k=>elements[k]??={value:'',validity:{valid:true},classList:{add(){},remove(){}},
   focus(){},addEventListener(type,fn){this[type]=fn}};
 const ctx={el,document:{getElementById:el},ahShared:{rev:()=>4},today:()=>'2026-12-24',
   db:{kunden:[]},formatDateDE:String,esc:String,ahSyncEqual:(a,b)=>JSON.stringify(a)===JSON.stringify(b),
   ahResourceImage:s=>s,showToast:text=>messages.push(text),renderErsatzwagen(){},
   loadErsatzwagen:()=>({fahrzeuge:[],ausgaben:[structuredClone(loan)]}),
   saveErsatzwagen:data=>{saved.push(data.ausgaben[0]);return true},...extra};
 const start=html.indexOf('function openEwRueckgabeModal(');
 vm.runInNewContext(html.slice(start,html.indexOf('\n}',start)+2),ctx);
 ctx.openEwRueckgabeModal(loan.id);
 const submit=(day,km)=>{
   el('ewr-datum').value=day;
   Object.assign(el('ewr-km'),{value:String(km),valueAsNumber:Number(km)});
   return el('btn-ewr-save').click();
 };
 return {el,messages,saved,submit};
}
test('33 · Rückgabe schützt Datum, Kilometerstand und bestehende Ausgabe',async()=>{
 const {saved,submit,messages}=returnDialog({id:1,von:'2026-12-24',kmAusgabe:45000,zurueck:false});
 await submit('2026-12-23',45000);
 for(const km of [44000,-1,0,45000.5])await submit('2026-12-24',km);
 assert.equal(messages.length,5);
 assert.equal(saved.length,0);
 await submit('2026-12-24',45000);
 assert.equal(saved[0].kmRueckgabe,45000);
 assert.equal(saved[0].datumRueckgabe,'2026-12-24');
 assert.equal(saved[0].zurueck,true);
 const draft=returnDialog({id:2,von:'2026-12-24',kmAusgabe:0});
 await draft.submit('2026-12-24',0);
 assert.equal(draft.saved[0].kmRueckgabe,0);
});

test('34 · Gelöschte Rückgabefotos fehlen auch nach dem Speichern und die Reihenfolge bleibt erhalten',async()=>{
 let resolve;
 const draft=returnDialog({id:1,von:'2026-12-24',fotosRueckgabe:['alt','frueher']},
   {fotoKomprimieren:()=>new Promise(ok=>{resolve=ok})});
 const preview=draft.el('ewr-fotos-preview'),input=draft.el('ewr-foto-input');
 const remove=fi=>preview.click({target:{closest:()=>({dataset:{fi}})}});
 assert.match(preview.innerHTML,/src="alt"/);
 input.files=[{}];
 const uploading=input.change();
 await draft.submit('2026-12-24','');
 assert.equal(draft.saved.length,0);
 resolve('neu');
 await uploading;
 assert.match(preview.innerHTML,/src="neu"/);
 remove('0');
 assert.doesNotMatch(preview.innerHTML,/src="alt"/);
 assert.match(preview.innerHTML,/data-fi="1"/);
 remove('1');
 assert.doesNotMatch(preview.innerHTML,/src="neu"/);
 await draft.submit('2026-12-24','');
 assert.deepEqual(Array.from(draft.saved[0].fotosRueckgabe),['frueher']);
});
