const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const html=readFileSync(require('node:path').join(__dirname,'..','index.html'),'utf8');
const start=html.indexOf('function aoNeeds('),end=html.indexOf('function renderAuftraege(',start);
const ctx={ahPendingQuestions:a=>a.questions||[],werkstattZeitHinweis:a=>a.timeWarning||'',
  mechIstArbeitsauftrag:a=>!['offerte','fertig','storniert','fakturiert'].includes(a.status)};
vm.runInNewContext(html.slice(start,end),ctx);
const day='2026-12-28';
const job={id:1,beschreibung:'Service',status:'geplant',datum:day,geplantH:1,mechanikerName:'Demo Werkstatt'};
const needs=(a,m=null,closed=false,missing=false)=>ctx.aoNeeds(a,m,closed,missing,day);

test('Drei Probleme an demselben Auftrag erzeugen einen einzigen Fall mit Handlungsbedarf',()=>{
  const a={...job,schnellinfo:'Gast',questions:[{text:'Freigabe offen'}]};
  const items=[a,{...job,id:2}];
  const count=items.filter(x=>needs(x,x.id===1?{now:true,label:'Bestellen'}:null).length).length;
  assert.equal(count,1);
  assert.equal(needs(a,{now:true,label:'Bestellen'}).length,3);
});
test('Eine rechtzeitig erwartete Lieferung ist allein noch kein Handlungsbedarf',()=>{
  assert.equal(needs(job,{waiting:true,label:'Lieferung offen'}).length,0);
  assert.equal(needs(job,{waiting:true,review:true,label:'Lieferung prüfen'}).length,1);
});
test('Geschlossene und gelöschte Aufträge tauchen nicht als offene Arbeit auf',()=>{
  assert.equal(needs({...job,questions:[1]},null,true).length,0);
  assert.equal(needs({...job,geloescht:true,questions:[1]}).length,0);
});
test('Fehlende Pflichtplanung wird am fälligen Tag sichtbar, Abnahme bleibt sichtbar',()=>{
  assert.equal(needs({...job,mechanikerName:'',geplantH:0}).length,1);
  assert.equal(needs({...job,mechanikerName:'',geplantH:0,datum:'2026-12-29'}).length,0);
  assert.equal(needs({...job,status:'fertig'}).length,1);
});
