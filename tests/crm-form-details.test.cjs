const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
const from=html.indexOf('function ahRevealFormDetails('),to=html.indexOf('// Jeweils einen Bereich anzeigen.',from);
const code=html.slice(from,to)+'\nglobalThis.api=ahFormDetails;globalThis.reveal=ahRevealFormDetails;';
function app(){
 const nodes=new Map();
 class Field{constructor(id){this.id=id;this.value='';this.dataset={};this.checked=false;this.textContent='';this.open=false;this.handlers=new Map();this.children=[];this.validity={valid:true};}
  addEventListener(type,fn){if(!this.handlers.has(type))this.handlers.set(type,[]);this.handlers.get(type).push(fn);}
  emit(type,target=this){for(const fn of this.handlers.get(type)||[])fn({target});}
  querySelectorAll(){return this.children;}closest(){return this.detail||null;}
 }
 const el=id=>{if(!nodes.has(id))nodes.set(id,new Field(id));return nodes.get(id);};
 const ctx={el,_mechMode:false,formatDateDE:v=>v.split('-').reverse().join('.'),AH_SYNC:{epoch:1,garage:'g',actor:'a'},ahStorage:{live:false},document:{documentElement:{dataset:{m51:'standard'}}}};
 for(const [detail,ids] of [['k-extra-details',['k-geburtsdatum','k-email-rechnung','k-rabatt']],['f-extra-details',['f-stammnummer','f-typengenehmigung','f-versicherung']]]){
  const d=el(detail);d.children=ids.map(el);d.children.forEach(n=>n.detail=d);
 }
 vm.runInNewContext(code,ctx);return {ctx,el,api:ctx.api,values:()=>Object.fromEntries([...nodes].map(([k,v])=>[k,v.value]))};
}
test('Kunden- und Fahrzeugdetails starten kompakt und ändern keine vorhandenen Werte',()=>{
 const s=app();for(const [id,value] of Object.entries({'k-art':'privat','k-geburtsdatum':'1980-06-02','k-rabatt':'10','k-email-rechnung':'buchhaltung@example.test',
  'f-stammnummer':'123.456.789','f-typengenehmigung':'1MJ2 65','f-versicherung':'Beispielversicherung'}))s.el(id).value=value;
 const before=s.values();s.api.prepare('kunde',1);s.api.prepare('fahrzeug',2);
 for(const [id,value] of Object.entries(before))assert.equal(s.el(id).value,value);
 assert.equal(s.el('k-extra-details').open,false);assert.equal(s.el('f-extra-details').open,false);
 assert.match(s.el('k-extra-summary').textContent,/Geburtsdatum erfasst.*Rechnungs-E-Mail abweichend.*Standardrabatt 10 %/);
 assert.match(s.el('f-extra-summary').textContent,/123\.456\.789.*1MJ2 65.*Beispielversicherung/);
 s.el('k-art').value='firma';s.api.sync('kunde');assert.doesNotMatch(s.el('k-extra-summary').textContent,/Geburtsdatum/);assert.equal(s.el('k-geburtsdatum').value,'1980-06-02');
});
test('Bewusstes Aufklappen bleibt beim selben Datensatz, wird bei anderem Datensatz oder Kontext nicht übernommen',()=>{
 const s=app();s.api.prepare('kunde',1);const d=s.el('k-extra-details');d.open=true;d.emit('toggle');s.api.prepare('kunde',1);assert.equal(d.open,true);
 s.api.prepare('kunde',2);assert.equal(d.open,false);s.api.prepare('kunde',1);assert.equal(d.open,true);
 for(const change of [()=>s.ctx.AH_SYNC.actor='b',()=>s.ctx.AH_SYNC.garage='h',()=>s.ctx.AH_SYNC.epoch++,()=>s.ctx.document.documentElement.dataset.m51='live']){
  d.open=true;d.emit('toggle');change();s.api.prepare('kunde',1);assert.equal(d.open,false);
 }
});
test('OCR und ungültige Eingaben öffnen ihre bestehenden Felder ohne Werteverlust',()=>{
 const s=app();s.api.prepare('fahrzeug',2);s.api.ocr('fahrzeug');assert.equal(s.el('f-extra-details').open,false);
 s.el('f-stammnummer').value='987.654.321';s.api.ocr('fahrzeug');assert.equal(s.el('f-extra-details').open,true);assert.match(s.el('f-extra-summary').textContent,/987\.654\.321/);
 s.api.prepare('kunde',1);s.el('k-rabatt').value='101';s.el('k-rabatt').validity.valid=false;s.el('modal-kunde').emit('input',s.el('k-rabatt'));assert.equal(s.el('k-extra-details').open,true);assert.equal(s.el('k-rabatt').value,'101');
 s.el('k-extra-details').open=false;s.el('modal-kunde').emit('invalid',s.el('k-rabatt'));assert.equal(s.el('k-extra-details').open,true);
});

test('Nur Offerten klappen die vorhandene Planung ein; Termin, exakte Dauer und Ressourcen bleiben sichtbar zusammengefasst',()=>{
 const s=app();for(const [id,value] of Object.entries({'a-auftragstyp':'kunde','a-status':'offerte','a-datum':'2026-12-28','a-ankunft':'08:15',
 'a-abholdatum':'2026-12-29','a-abholung':'16:30','a-geplant':'0.666666','a-mechaniker':'Testmechaniker'}))s.el(id).value=value;
 s.el('a-ersatzwagen').checked=true;s.api.prepare('auftrag',3);const d=s.el('ae-quote-planning');assert.equal(d.open,false);
 assert.match(s.el('ae-quote-plan-summary').textContent,/28.12.2026.*08:15.*Abholung 29.12.2026 16:30.*40 Min.*Testmechaniker.*Ersatzwagen/);assert.equal(s.el('a-geplant').value,'0.666666');
 d.open=true;d.emit('toggle');s.api.prepare('auftrag',3);assert.equal(d.open,true);
 s.el('a-status').value='geplant';s.api.sync('auftrag');assert.equal(d.open,true);assert.equal(d.dataset.quote,'false');
 s.el('a-status').value='offerte';s.ctx._mechMode=true;s.api.sync('auftrag');assert.equal(d.open,true);assert.equal(d.dataset.quote,'false');
 s.ctx._mechMode=false;s.el('a-auftragstyp').value='intern';s.api.sync('auftrag');assert.equal(d.open,true);assert.equal(d.dataset.quote,'false');
});

test('Rechnungszusatzangaben zeigen jeden gültigen MwSt- und Zahlungsstand ohne Auswahländerung',()=>{
 const s=app();for(const rate of ['8.1','2.6','0'])for(const status of ['ausstehend','bezahlt']){
  s.el('r-mwst').value=rate;s.el('r-status').value=status;s.api.prepare('rechnung',7);
  assert.equal(s.el('r-extra-details').open,false);assert.match(s.el('r-extra-summary').textContent,new RegExp('MwSt '+rate.replace('.','\\.')+' %'));
  assert.ok(s.el('r-extra-summary').textContent.includes(status==='bezahlt'?'Bei Ausstellung bezahlt':'Ausstehend'));
  assert.equal(s.el('r-mwst').value,rate);assert.equal(s.el('r-status').value,status);
 }
 s.el('r-mwst').value='';s.api.sync('rechnung');assert.equal(s.el('r-extra-details').open,true);assert.match(s.el('r-extra-summary').textContent,/MwSt-Satz prüfen/);
});
