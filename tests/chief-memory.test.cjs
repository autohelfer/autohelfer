const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const {randomUUID}=require('node:crypto');
const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
function section(start,end){
  const a=html.indexOf(start),b=html.indexOf(end,a);
  assert.ok(a>=0&&b>a,start);
  return html.slice(a,b);
}
const sandbox={TextEncoder,crypto:{randomUUID}};
const {read,render,bind}=vm.runInNewContext([
  section('function esc(s){','function today()'),
  section('// G4-MEMORY-START','// G4-MEMORY-END'),
  'g4Memory'
].join('\n'),sandbox);
const ctx={admin:true,today:'2026-12-20',garage:'fuoco-a'};
const record=entries=>({rev:3,data:{version:1,garageId:ctx.garage,entries}});
function entry(patch={}){
  return {id:randomUUID(),type:'goal',area:'sales',text:'Standzeiten im Verkauf reduzieren.',
    due:'2027-01-31',done:false,confirmedOn:'2026-12-19',...patch};
}

test('Gedächtnis bleibt bei Garagenwechsel, Rollenfehlern und unbekannter Datenversion geschlossen',()=>{
  const r=record([entry()]);
  assert.equal(read(ctx).length,0);
  assert.deepEqual(structuredClone(read({...ctx,record:r})),r.data.entries);
  for(const key of [{garage:''},{garage:'fuoco-b'},{admin:false},{admin:1},{today:'2026-02-29'}])
    assert.equal(read({...ctx,record:r,...key}),null);
  for(const patch of [{rev:0},{rev:'1'},{garage_id:'fuoco-b'},{data:null},{data:{...r.data,version:2}},
    {data:{...r.data,entries:{}}},{data:{...r.data,garageId:'fuoco-b'}},{data:{...r.data,wa:{state:'ok'}}}])
    assert.equal(read({...ctx,record:{...r,...patch}}),null);
  assert.equal(read({...ctx,admin:false}),null);
  const copy=read({...ctx,record:r});
  copy[0].done=true;
  assert.equal(r.data.entries[0].done,false);
});

test('Ungültige Einträge sperren den gesamten Stand vor einer Änderung oder Teilüberschreibung',()=>{
  const valid=entry();
  for(const patch of [{done:'false'},{due:null},{due:'2027-02-29'},{text:' '},{text:'x'.repeat(401)},
    {text:'Hallo\0'},{area:'__proto__'},{type:'constructor'},{type:['goal']},{id:valid.id},{id:'new'},
    {garageId:'fuoco-b'},{confirmedOn:''},{confirmedOn:'2026-12-21'},{confirmedOn:'2026-12-00'}]){
    const entries=[valid,entry(patch)];
    assert.equal(read({...ctx,record:record(entries)}),null);
    assert.doesNotMatch(render({entries,today:ctx.today}),/Standzeiten|data-g4-mem=/);
  }
  assert.equal(read({...ctx,record:record([entry({due:'2028-02-29'})])}).length,1);
});

test('Texte bleiben auch beim Bearbeiten Text. Fristen und erledigte Einträge sind eindeutig',()=>{
  const a=entry({type:'priority',area:'finance',text:'</textarea><script>fail()</script>',due:ctx.today});
  const entries=[a,entry({type:'decision',area:'workshop',due:'2026-01-02'}),entry({done:true,due:'2026-01-03'})];
  const list=render({entries,today:ctx.today});
  assert.match(list,/Priorität · Finanzen/);
  assert.match(list,/Entscheid · Werkstatt/);
  assert.match(list,/Heute fällig/);
  assert.match(list,/Überfällig seit 02\.01\.2026/);
  assert.doesNotMatch(list,/Überfällig seit 03\.01\.2026/);
  assert.match(list,/Erledigt · 1/);
  for(const output of [list,render({entries,today:ctx.today,edit:a.id})]){
    assert.match(output,/&lt;script&gt;/);
    assert.doesNotMatch(output,/<script>|checked/);
  }
  assert.doesNotMatch(render({entries,today:ctx.today,edit:entries[2].id}),/<form/);
});

function ui(entries,edit=null,extra={}){
  const writes=[],edits=[],alert={scrollIntoView(){}};
  const fields={type:{value:'goal'},area:{value:'future'},due:{value:''},text:{value:'  Terminquote verbessern  '},confirmed:{checked:false}};
  const form={elements:fields};
  const box={isConnected:true,contains:()=>true,querySelector:selector=>selector==='#g4-memory-form'?form:alert};
  bind({querySelector:()=>box},{...ctx,entries,edit,onEdit:id=>edits.push(id),onSave:data=>writes.push(structuredClone(data)),...extra});
  const click=(g4Mem,id)=>box.onclick({target:{closest:()=>({dataset:{g4Mem,id}})}});
  return {form,fields,box,writes,edits,alert,click,submit:()=>form.onsubmit({preventDefault(){}})};
}

test('Speichern braucht eine ausdrückliche Bestätigung für die zuletzt erfassten Angaben',()=>{
  const a=entry(),x=ui([a],'new');
  x.submit();
  x.fields.confirmed.checked=true;
  x.form.onchange({target:x.fields.area});
  assert.equal(x.fields.confirmed.checked,false);
  x.submit();
  x.fields.confirmed.checked=true;
  x.fields.due.value='2027-02-29';
  x.submit();
  assert.equal(x.writes.length,0);
  x.fields.due.value='2027-02-28';
  x.form.oninput({target:x.fields.due});
  x.fields.confirmed.checked=true;
  x.submit();
  const [saved]=x.writes;
  assert.equal(saved.garageId,ctx.garage);
  const [b,previous]=read({...ctx,record:{rev:1,data:saved}});
  assert.deepEqual(structuredClone(previous),a);
  assert.equal(b.confirmedOn,ctx.today);
  assert.equal(b.text,'Terminquote verbessern');
  assert.equal(b.done,false);
  assert.notEqual(b.id,a.id);
  const y=ui([a],a.id);
  y.fields.confirmed.checked=true;
  y.submit();
  assert.equal(y.writes[0].entries[0].id,a.id);
  assert.equal(y.writes[0].entries[0].area,'future');
  assert.equal(a.area,'sales');
});

test('Abbrechen, veraltete Ansicht und fehlende Berechtigung lassen alle Einträge unverändert',()=>{
  const a=entry(),u=ui([a],a.id);
  u.click('cancel');
  assert.deepEqual(u.edits,[null]);
  u.fields.confirmed.checked=true;
  u.box.isConnected=false;
  u.submit();
  u.click('done',a.id);
  assert.equal(u.writes.length,0);
  for(const extra of [{admin:false},{garage:''},{today:null}])
    assert.equal(ui([a],null,extra).box.onclick,undefined);
});

test('Erledigen, Reaktivieren und Löschen benötigen Bestätigung und ändern nur die gewählte ID',()=>{
  const a=entry(),b=entry(),u=ui([a,b]);
  sandbox.confirm=()=>false;
  u.click('done',a.id);u.click('delete',b.id);
  u.click('new');u.click('edit',a.id);
  assert.deepEqual(u.edits,['new',a.id]);
  assert.equal(u.writes.length,0);
  sandbox.confirm=()=>true;
  u.click('done',randomUUID());
  assert.equal(u.writes.length,0);
  u.click('done',a.id);
  assert.deepEqual(u.writes[0].entries,[{...a,done:true},b]);
  const v=ui(u.writes[0].entries);
  v.click('done',a.id);
  assert.deepEqual(v.writes[0].entries,[a,b]);
  v.click('delete',a.id);
  assert.deepEqual(v.writes[1].entries,[b]);
  assert.equal(a.done,false);
});

test('Mehrbyte-Zeichen werden bei der Grössenprüfung des gemeinsamen Adminspeichers mitgezählt',()=>{
  const x=ui(Array.from({length:75},()=>entry({text:'漢'.repeat(400)})),'new');
  x.fields.confirmed.checked=true;
  x.submit();
  assert.equal(x.writes.length,0);
  assert.match(x.alert.textContent,/Gedächtnis voll/);
});
