const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
const extract=k=>html.split('// L5-'+k+'-START')[1].split('// L5-'+k+'-END')[0];
const api=vm.runInNewContext(extract('HISTORY')+'\n'+extract('FEEDBACK')+'\nl5Feedback',{TextEncoder});
const ctx={garage:'bl',admin:true,today:'2026-12-20'};
const card={id:'work:golf',area:'work',value:240,n:6};
const data=api.change(ctx,card,'corrected','Probefahrt einplanen','255');
const saved={...ctx,record:{rev:1,data}};

test('Bestätigen, ablehnen, korrigieren und zurücksetzen verändern keine Messwerte',()=>{
  const confirmed=api.change(ctx,card,'confirmed');
  assert.equal(confirmed.entries[0].state,'confirmed');
  const dismissed=api.change({...ctx,record:{rev:1,data:confirmed}},card,'dismissed');
  assert.equal(dismissed.entries.length,1);
  assert.equal(dismissed.entries[0].state,'dismissed');
  const entries=api.read(saved);
  const [a,b,c]=api.apply([card,{...card,id:'work:anderes'},{...card,area:'quote'}],entries,[],ctx.today);
  assert.equal(a.value,255);
  assert.equal(a.correction,'Probefahrt einplanen');
  assert.equal(b.value,240);
  assert.equal(c.state,'open');
  assert.equal(card.value,240);
  assert.equal(api.change(saved,card,'undo').entries.length,0);
  assert.equal(data.entries.length,1);
  assert.equal(data.entries[0].on,ctx.today);
});

test('Bei fremden oder beschädigten Lerndaten wird weder angezeigt noch geschrieben',()=>{
  for(const patch of [{admin:false},{admin:1},{garage:'so'},{today:'2025-02-29'},{today:'2026-12-19'},
    {record:{rev:1,garage_id:'andere',data}},{record:{rev:0,data}},{record:{rev:1,data:{...data,entries:[...data.entries,...data.entries]}}},
    {record:{rev:2,data:{...data,version:2}}},{record:{rev:2,data:{...data,extra:'Fremdfeld'}}}]){
    assert.equal(api.read({...saved,...patch}),null);
    assert.equal(api.change({...saved,...patch},card,'confirmed'),null);
  }
  assert.equal(api.apply([card],null,[],ctx.today).length,0);
  assert.equal(api.apply([{...card,n:4}],[],[],ctx.today).length,0);
  assert.equal(api.change(saved,{...card,n:4},'corrected','prüfen'),null);
});

test('Rückmeldungen verlangen gültige Eingaben und lassen sich nicht als Mengen oder Preise einschleusen',()=>{
  for(const v of ['0','1441','-5','2.5','1.00','200e2','10x',' 5','00','Infinity']){
    assert.equal(api.change(saved,card,'corrected','Abweichung',v),null);
  }
  assert.equal(api.change(saved,card,'corrected','  '),null);
  assert.equal(api.change(saved,card,'corrected','n'.repeat(201)),null);
  assert.equal(api.change(saved,card,'confirmed','Text'),null);
  assert.equal(api.change(saved,{...card,area:'quote'},'corrected','Option prüfen','70'),null);
  assert.equal(api.change(saved,card,'delete'),null);
  const max=Array.from({length:200},(_,i)=>({...data.entries[0],id:'gruppe'+i,correction:'🛞'.repeat(99)}));
  assert.equal(api.change({...ctx,record:{rev:1,data:{...data,entries:max}}},card,'confirmed'),null);
});

test('Fragen zum Lernen lassen Termin-, Diktier- und bisherige Geschäftsfragen unverändert',()=>{
  for(const [phrase,expected] of [
    ['Was hast Du gelernt?','all'],['Was haben wir dazugelernt?','all'],['Zeig mir die Erkenntnisse zur Werkstatt','work'],
    ['Was hast du über Offerten gelernt?','quote'],['Was haben wir aus dem Verkauf gelernt?','sales'],
    ['Erkenntnisse zur Terminplanung','plan'],['Wie zuverlässig sind unsere Prognosen?','history'],
    ['Was haben wir für Prioritäten?',''],['Was haben wir für Offerten?',''],['Guten Morgen Autohelfer',''],
    ['Notiz Was hast du gelernt?',''],['Werkstattauslastung',''],['Freier Termin für zwei Stunden','']
  ])assert.equal(api.intent(phrase),expected,phrase);
});
