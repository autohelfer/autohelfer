const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const text=fs.readFileSync(require.resolve('../lib/contact-review-ui.js'),'utf8');
const start=text.indexOf('function reviewRows('),end=text.indexOf('function render(',start),env={};
assert.ok(start>=0&&end>start);vm.runInNewContext(text.slice(start,end),env);
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const rows=[{id:a,text:'Geprüfte Nachricht A'},{id:b,text:'Andere Nachricht B'}];
test('Eine konkrete Kampagnenauswahl zeigt ausschliesslich diese Vorschläge',()=>{
  const selected=env.reviewRows(rows,{ids:[b,b]});assert.equal(selected.length,1);assert.equal(selected[0],rows[1]);
  assert.equal(env.reviewRows(rows,{ids:[a.toUpperCase()]})[0],rows[0]);
});
test('Eine leere oder fehlerhafte Auswahl fällt niemals auf alle Empfänger zurück',()=>{
  for(const ids of [[],null,undefined,'all',['*'],['not-a-uuid'],[{}]])assert.equal(env.reviewRows(rows,{ids}).length,0);
  assert.equal(env.reviewRows(rows,{ids:['33333333-3333-4333-8333-333333333333']}).length,0);
});
test('Der bestehende Einstieg ohne Kampagnenauswahl behält seine ursprünglichen Vorschläge',()=>{
  assert.equal(env.reviewRows(rows),rows);assert.equal(env.reviewRows(rows,{importLegacy:true}),rows);
  assert.equal(rows.length,2);assert.equal(rows[0].text,'Geprüfte Nachricht A');
});
