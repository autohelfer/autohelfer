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

test('Kein Arbeitsbeginn und verstrichene Abholung, aber keine Vermutung aus einer geänderten Notiz',()=>{
  const a={...job,abholung:'11:30',updatedAt:'2026-12-28T11:32:10Z'};
  assert.equal(ctx.aoStalled(a,day,'11:30'),'');
  assert.match(ctx.aoStalled(a,day,'11:31'),/Arbeitsbeginn offen/);
  assert.match(ctx.aoStalled({...a,status:'in_arbeit'},day,'12:00'),/Stand prüfen/);
  assert.equal(ctx.aoStalled({...a,abholDatum:'2026-12-29'},day,'16:00'),'');
  assert.equal(ctx.aoStalled({...a,abgeholtAm:day},day,'16:00'),'');
  assert.equal(ctx.aoStalled({...a,status:'storniert'},day,'16:00'),'');
  assert.equal(ctx.aoStalled({...a,datum:null},day,'16:00'),'');
});

test('Doppeltermin nach Fahrzeug und Zeitraum prüfen, niemals nach dem Kunden allein',()=>{
  const read=name=>{const i=html.indexOf('function '+name+'(');return html.slice(i,html.indexOf('\n}',i)+2);};
  vm.runInNewContext(['planOverlap','timeToMin','rlArrival','wpPositiveHours'].map(read).join('\n'),ctx);
  ctx.formatDateDE=v=>v;
  const a={...job,ankunft:'11:30',fahrzeugId:2,kundeId:1};
  const many={...a,id:7,datum:'2026-12-27',abholDatum:'2026-12-29',abholung:'15:00'};
  assert.ok(ctx.planOverlap(many,[a]).overlap);
  assert.ok(ctx.planOverlap(a,[many]).overlap);
  assert.equal(ctx.planOverlap({...a,datum:many.abholDatum,ankunft:'15:00'},[many]),null);
  const hit=p=>ctx.planOverlap({...a,id:2,ankunft:'13:00',...p},[a]);
  assert.ok(hit({}).overlap);
  assert.equal(hit({fahrzeugId:3}),null);
  assert.equal(hit({ankunft:'13:30'}),null);
  assert.equal(hit({id:1}),null);
  assert.equal(hit({ankunft:''}).overlap,false);
  assert.equal(hit({status:'offerte'}),null);
  assert.ok(hit({auftragstyp:'intern',fahrzeugId:null,internFahrzeugId:2}).overlap);
  assert.equal(ctx.planOverlap({...a,id:2},[{...a,status:'storniert'}]),null);
});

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
