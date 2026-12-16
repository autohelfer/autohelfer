const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
const start=html.indexOf('function ahdPreferences('),end=html.indexOf('function ahdIcon(',start);
assert.ok(start>0&&end>start);
const api={};
vm.runInNewContext(html.slice(start,end),api);
const {ahdPreferences,ahdReorder}=api;
const keys=['orders','calls','work','week','waiting','cash','bday','list','approvals'];
const hidden=keys.slice(4);

test('Alte Anordnung und ausgeblendete Kacheln bleiben beim Upgrade erhalten',()=>{
  const old={order:['week','calls','orders','work','cash','waiting','bday'],off:['work','waiting','bday']};
  const p=ahdPreferences(old,keys,hidden);
  assert.deepEqual([...p.order],[...old.order,'list','approvals']);
  assert.deepEqual([...p.off].sort(),[...old.off,'list','approvals'].sort());
  assert.ok(Object.values(p.sizes).every(size=>size==='medium'));
});

test('Eine neue Anmeldung hat die Standardansicht ohne persönliche Einstellungen',()=>{
  const p=ahdPreferences(null,keys,hidden);
  assert.deepEqual([...p.order],keys);
  assert.deepEqual([...p.off],hidden);
  const other=ahdPreferences({order:['week','orders'],off:['orders'],sizes:{week:'full'}},keys,hidden);
  assert.equal(other.sizes.week,'full');
  assert.equal(p.sizes.week,'medium');
  assert.ok(!p.off.has('orders'));
});

test('Unbekannte Schlüssel, Duplikate und ungültige Grössen werden verworfen',()=>{
  const p=ahdPreferences({
    order:['cash','cash','xyz','calls','list'],off:['xyz','calls'],
    sizes:{cash:'full',list:'small',unknown:'small',orders:'200vh',work:'constructor'}
  },keys,hidden);
  assert.equal(p.order.length,keys.length);
  assert.deepEqual([...p.order].sort(),keys.slice().sort());
  assert.equal(p.off.has('xyz'),false);
  assert.equal(p.sizes.cash,'full');
  assert.equal(p.sizes.list,'small');
  assert.equal(p.sizes.orders,'medium');
  assert.equal(p.sizes.work,'medium');
  assert.equal(Object.hasOwn(p.sizes,'unknown'),false);
});

test('Verschieben in beide Richtungen lässt ausgeblendete Bereiche an ihrem Platz',()=>{
  const shown=['orders','work','week'];
  const initial=['orders','calls','work','cash','week'];
  const moved=ahdReorder(initial,shown,'week','orders');
  assert.deepEqual([...moved],['week','calls','orders','cash','work']);
  const restored=ahdReorder(moved,['week','orders','work'],'week','work');
  assert.deepEqual([...restored],initial);
  for(const target of ['calls','cash','xyz',undefined,'orders'])
    assert.equal(ahdReorder(initial,shown,'orders',target),initial);
  assert.equal(ahdReorder(initial,shown,'cash','week'),initial);
});
