const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
const start=html.indexOf('// L5-DRAFT-START'),end=html.indexOf('// L5-DRAFT-END');
assert.ok(start>0&&end>start);
const source=html.slice(html.indexOf('function esc(s){'),html.indexOf('function today(){'))+html.slice(start,end)+'\nl5Draft';
function setup(){
  let bind;
  const node=value=>({value,options:[],dataset:{},classList:{contains:n=>n==='open'},innerHTML:'',
    get childElementCount(){return Number(!!this.innerHTML);},
    replaceChildren(){this.innerHTML='';},add(o){this.options.push(o);},events:[],
    querySelector:()=>null,addEventListener(k,cb){this[k]=cb;},dispatchEvent(e){this.events.push(e.type);}});
  const fields={'a-kunde':'2','a-fahrzeug':'5','a-auftragstyp':'kunde','a-status':'offen','a-geplant':'1.00',
    'a-beschreibung':'Bremse vorne','a-notizen':'Vor Abholung anrufen.'};
  const el=id=>nodes[id]??=node(fields[id]||''),nodes={};
  const ctx={el,val:id=>el(id).value.trim(),AH_SYNC:{epoch:2,garage:'a',actor:1},_mechMode:false,
    _editAuftragId:7,_apos:[],_amat:[],ahSales:{allowed:()=>true},Event,
    db:{auftraege:[{id:7,kundeId:2,fahrzeugId:5,garageId:'a',status:'offen'}]},
    ixHub:{learnDraft:()=>cards},MutationObserver:class{constructor(cb){bind=cb;}observe(){}},
    Option:class{constructor(label,value){this.text=label;this.value=value;this.dataset={};}},setTimeout(){},clearTimeout(){}};
  const box=el('l5-draft'),notes=el('a-notizen'),plan=el('a-geplant');
  const cards=[{area:'work',draft:true,n:7,title:'<img src=x>',value:95,text:'Werkstattzeit',detail:'Gestempelt'},
    {area:'quote',draft:true,n:7,title:'Bremse vorne',option:'Sensor',text:'Zusatz',detail:'Rechnung'}];
  const ui=vm.runInNewContext(source,ctx);
  bind();ui.render();box.open=true;
  const click=i=>box.click({target:{closest:()=>({dataset:{index:i,l5Apply:cards[i].area}})}});
  return {click,ui,ctx,cards,box,plan,notes};
}

test('Übernahme ist explizit, einmalig und auf das Formular beschränkt',()=>{
  const {click,ctx,box,plan,notes}=setup(),original=structuredClone(ctx.db);
  assert.ok(!box.hidden);
  assert.match(box.innerHTML,/&lt;img/);
  assert.doesNotMatch(box.innerHTML,/<img/);
  assert.equal(plan.value,'1.00');
  assert.equal(notes.value,'Vor Abholung anrufen.');
  click(0);
  assert.equal(plan.value,'1.583333');
  assert.equal(plan.options[0].dataset.aeExtra,'');
  click(1);click(1);
  assert.equal(notes.value,'Vor Abholung anrufen.\nOption prüfen · Sensor');
  assert.deepEqual(ctx.db,original);
});
test('Veraltete Vorschläge, Rechtesperre und Wechsel der Garage verhindern eine Übernahme',()=>{
  for(const change of [s=>s.ctx.AH_SYNC.garage='b',s=>s.ctx.AH_SYNC.actor=4,s=>s.ctx.ahSales.allowed=()=>false,
    s=>s.ctx.db.auftraege[0].status='fakturiert',s=>s.ctx._mechMode=true,s=>s.ctx.el('a-fahrzeug').value='9',
    s=>s.ctx.ixHub.learnDraft=()=>null]){
    const s=setup();
    change(s);s.click(0);
    assert.equal(s.plan.value,'1.00');
    assert.ok(s.box.hidden);
  }
  const s=setup();s.cards[0].value=175;s.click(0);
  assert.equal(s.plan.value,'1.00');
});
test('Textkorrekturen sperren alte Werte. Eine korrigierte Dauer ist erneut auswählbar',()=>{
  const {ui,cards,box,plan,click}=setup();
  for(const c of cards)Object.assign(c,{state:'corrected',correction:'Rücksprache <Chef>'});
  ui.render();
  assert.match(box.innerHTML,/Rücksprache &lt;Chef&gt;/);
  assert.doesNotMatch(box.innerHTML,/data-l5-apply/);
  Object.assign(cards[0],{numeric:75,value:75});ui.render();
  assert.match(box.innerHTML,/75 Min\./);
  click(0);
  assert.equal(plan.value,'1.25');
});

test('Bewusst übernommene korrigierte Erfahrungswerte bleiben bei 20/40/50/80/100 Minuten exakt und wiederholbar',()=>{
  for(const minutes of [20,40,50,80,100]){
    const s=setup(),original=structuredClone(s.ctx.db);
    Object.assign(s.cards[0],{state:'corrected',numeric:minutes,value:minutes});s.ui.render();
    assert.equal(s.plan.value,'1.00');assert.equal(s.plan.events.length,0);
    assert.match(s.box.innerHTML,new RegExp(minutes+' Min\\. im Entwurf einplanen'));
    s.click(0);const expected=String(Math.floor(minutes/60*1e6)/1e6);
    assert.equal(s.plan.value,expected);assert.equal(Math.ceil(Number(s.plan.value)*60),minutes);
    const options=s.plan.options.length;s.click(0);
    assert.equal(s.plan.value,expected);assert.equal(s.plan.options.length,options);assert.deepEqual(s.plan.events,['change']);
    assert.match(s.box.innerHTML,/Dauer bereits eingeplant/);assert.deepEqual(s.ctx.db,original);
  }
});
test('Bereits passende Kalenderminuten bleiben auch bei manueller Stundenpräzision unverändert',()=>{
  for(const minutes of [20,40,50,80,100])for(const hours of [Math.floor(minutes/60*1e6)/1e6,minutes/60]){
    const s=setup(),value=String(hours);s.plan.value=value;
    Object.assign(s.cards[0],{state:'corrected',numeric:minutes,value:minutes});s.ui.render();
    assert.match(s.box.innerHTML,/Dauer bereits eingeplant/);s.click(0);
    assert.equal(s.plan.value,value);assert.equal(s.plan.options.length,0);assert.equal(s.plan.events.length,0);
  }
});
test('Manuelle abweichende Dauer bleibt ohne Übernahmeklick erhalten, auch nach erneutem Rendern',()=>{
  const s=setup();s.plan.value='1.67';Object.assign(s.cards[0],{state:'corrected',numeric:100,value:100});
  s.ui.render();s.ui.render();assert.equal(s.plan.value,'1.67');assert.equal(s.plan.events.length,0);
  assert.match(s.box.innerHTML,/100 Min\. im Entwurf einplanen/);
  s.click(0);assert.equal(s.plan.value,'1.666666');assert.equal(Math.ceil(Number(s.plan.value)*60),100);
});

test('L5-Klick beschriftet die genaue neue Daueroption mit denselben Minuten und erhält sie bei Wiederholung',()=>{
 for(const minutes of [20,40,50,80,100]){
  const s=setup();Object.assign(s.cards[0],{state:'corrected',numeric:minutes,value:minutes});s.ui.render();s.click(0);
  const option=s.plan.options.find(o=>o.value===s.plan.value),value=s.plan.value;
  assert.equal(option.text,minutes+' Min.');assert.equal(Number(option.value),Math.floor(minutes/60*1e6)/1e6);
  s.ui.render();s.click(0);assert.equal(s.plan.value,value);assert.equal(option.text,minutes+' Min.');assert.equal(s.plan.options.length,1);
 }
});
