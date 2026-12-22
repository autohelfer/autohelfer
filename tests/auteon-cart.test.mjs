import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCart } from '../supabase/functions/auteon/cart.mjs';

// Synthetische Daten gemäss https://dms-api.auteon.io/llms.txt
const job = 'job-1';
const cart = (id = 'line-1') => ({
  id, job_id: job, task_id: 'task-1', original_query: 'OE-999', ordered_at: null, quantity: 2,
  product: {id: 'p1', manufacturer_article_id: '000123', brand_name: 'Marke',
    name: 'Ölfilter', recommended_retail_price: '29.95'},
  offer: {currency: 'CHF', supplier: {id: 'S1', name: 'Lieferant'}, supplier_article_id: '00125',
    purchase_price: 13.5, retail_price: 23, availability_status: 'AVAILABLE', supplier_order_id: null}
});
const orders = (...supplier_orders) => ({id: job, supplier_orders});
function ordered(status = 'SUCCESS', id = 'line-1') {
  const row = cart(id);
  row.ordered_at = '2026-12-22T12:38:07.255';
  const item = {cart_item_id: row.id, task_id: row.task_id, quantity: '2.0',
    supplier_article_id: row.offer.supplier_article_id, purchase_price: '14.00',
    original_query: row.original_query, product: {...row.product}};
  const order = {supplier_id: 'S1', supplier_order_id: null, status, items: [item]};
  return {row, item, order};
}
function invalid(rows, data = orders()) {
  assert.throws(() => normalizeCart(rows, data, job), {name: 'Error', message: 'AUTEON_CART_INVALID'});
}

test('Die Auswahl im Portal bestimmt den Artikel. Nur freigegebene Felder gelangen in die Vorschau', () => {
  const row = cart();
  row.reference_name = 'Vertraulich';
  row.offer.supplier.phone = 'Vertraulich';
  const expected = [{id: 'line-1', article: '000123', description: 'Marke Ölfilter', supplier: 'Lieferant',
    supplierArticle: '00125', qty: 2, currency: 'CHF', purchase: 13.5, rrp: 29.95, availability: 'AVAILABLE',
    originalQuery: 'OE-999', state: 'open', orderNumber: ''}];
  const before = structuredClone(row);
  for (const data of [[row], {cart_items:[row]}, {data:{job_id: job, cartItems:[row]}}, {items:[row]}]) {
    assert.deepEqual(normalizeCart(data, {data:orders()}, job), expected);
  }
  assert.deepEqual(row, before);
  assert.deepEqual(normalizeCart([], orders(), job), []);
});

test('Lieferantennummer als Ersatz, kein erfundener Preis und keine Artikelnummer aus Suchtext', () => {
  const row = cart();
  delete row.product.manufacturer_article_id;
  delete row.product.name;
  delete row.product.recommended_retail_price;
  delete row.offer.purchase_price;
  row.offer.supplier = 'Lieferant';
  const [line] = normalizeCart([row], orders(), job);
  assert.equal(line.article, '00125');
  assert.equal(line.description, 'Marke');
  assert.equal(line.purchase, null);
  assert.equal(line.rrp, null);
  delete row.offer.supplier_article_id;
  invalid([row]);
});

test('Gleiche Suchtexte und Artikel bei mehreren Zeilen bleiben über cart_item_id getrennt', () => {
  const a = ordered('SUCCESS', 'a'), b = ordered('PENDING', 'b'), c = ordered('ERROR', 'c');
  c.item.purchase_price = {currency: 'CHF', amount: 0};
  a.order.supplier_order_id = '0009';
  const result = normalizeCart([a.row,b.row,c.row,cart('d')], orders(c.order,b.order,a.order), job);
  assert.deepEqual(result.map(x => [x.id,x.state,x.orderNumber,x.purchase]), [
    ['a','ordered','0009',14], ['b','pending','',14], ['c','error','',0], ['d','open','',13.5]
  ]);
});
test('Fehlende Lieferantenbestellnummer ist bei SUCCESS erlaubt, verzögerte Ansicht bleibt unbestätigt', () => {
  const {row,order} = ordered();
  assert.equal(normalizeCart([row], orders(order), job)[0].state, 'ordered');
  assert.equal(normalizeCart([row], orders(), job)[0].state, 'pending');
});
test('Zeitstempel mit und ohne Offset sowie widersprüchliche Lieferantenbestätigung', () => {
  const {row,order} = ordered('PENDING');
  for (row.ordered_at of ['2026-12-22T00:00:00+01:00', '2026-12-22T23:59:59.999999Z']) {
    assert.equal(normalizeCart([row], orders(order), job)[0].state, 'pending');
  }
  invalid([row], orders({...order,supplier_order_id:'0001'}));
  for (row.ordered_at of ['2026-02-30T12:00:00Z', '2026-12-22T24:00:00', '', null]) {
    invalid([row], orders(order));
  }
});
test('Fremde, doppelte und unvollständige Antworten blockieren den gesamten Import', () => {
  const {row,order} = ordered();
  invalid(null);
  invalid([null]);
  invalid({job_id: 'other', data: [row]});
  invalid({job: {id: 'other'}, cart_items: [row]});
  invalid({success: false, data: [row]});
  invalid([row], {...orders(order),id: 'other'});
  invalid({cart_items: [], items:[row]});
  invalid([cart()], {error: {message: 'Vertraulich'}});
  invalid([cart()], {});
  invalid([row,row], orders(order));
  invalid([row], orders(order,order));
  invalid([row], orders({...order,items: [...order.items,...order.items]}));
  invalid([row], orders({...order,status:'UNKNOWN'}));
  invalid([], orders(order));
  invalid([cart()], orders(order));
});
test('Abweichende IDs, Mengen und Bestellnummern werden nie automatisch zugeordnet', () => {
  for (const change of [
    o => o.row.cart_item_id = 'other', o => o.row.job_id = 'other', o => o.order.job_id = 'other',
    o => o.item.job_id = 'other', o => o.item.cart_item_id = 'other', o => o.item.task_id = 'other',
    o => o.item.original_query = 'other', o => o.item.cart_item_id += ' ',
    o => { o.item.order_id = 'A'; o.order.id = 'B'; },
    o => { o.item.dms_task_identifier = 'A'; o.row.dms_task_identifier = 'B'; },
    o => o.item.product.id = 'other', o => o.item.product.manufacturer_article_id = 'other',
    o => o.item.supplier_article_id = 'other', o => o.order.supplier_id = 'other',
    o => o.item.quantity = 3, o => delete o.item.quantity, o => delete o.item.cart_item_id,
    o => { o.row.offer.supplier_order_id = 'A'; o.order.supplier_order_id = 'B'; }
  ]) {
    const o = ordered();
    change(o);
    invalid([cart('valid'),o.row], orders(o.order));
  }
});
test('CHF muss ausdrücklich gesetzt sein, auch verschachtelte Widersprüche blockieren', () => {
  for (const change of [
    o => delete o.row.offer.currency, o => o.row.offer.currency = 'EUR',
    o => o.row.product.currency = 'USD', o => o.order.currency = 'USD', o => o.item.currency = 'EUR',
    o => o.item.purchase_price = {currency: 'EUR',value: 1},
    o => o.row.product.recommended_retail_price = {currency: 'EUR',amount: 1},
    o => o.row.offer.retail_price = {currency: 'EUR',amount: 1},
    o => o.row.offer.purchase_price = 'CHF 25', o => o.item.purchase_price = -1,
    o => o.item.purchase_price = {amount: 20,value: 10}
  ]) {
    const o = ordered();
    change(o);
    invalid([o.row], orders(o.order));
  }
});
test('Ungültige Pflichtfelder, manipulierte Werte oder unklare Statusangaben stoppen die Vorschau', () => {
  for (const change of [
    r => delete r.id, r => delete r.offer, r => delete r.product, r => delete r.offer.supplier,
    r => delete r.ordered_at, r => r.ordered_at = 'x', r => r.offer.supplier_order_id = '123',
    r => r.quantity = 0, r => r.quantity = Infinity, r => r.quantity = '1e6', r => r.quantity = [2],
    r => r.product.name = '=A1', r => r.product.name = '<img src=x>', r => r.original_query = 'a\nb',
    r => r.product.name = 'x'.repeat(601), r => r.offer.supplier.name = {email: 'Vertraulich'},
    r => { delete r.product.brand_name; delete r.product.name; }
  ]) {
    const row = cart();
    change(row);
    invalid([row]);
  }
});
