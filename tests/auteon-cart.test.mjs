import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCart } from '../supabase/functions/auteon/cart.mjs';

// Synthetische Daten für die AUTEON DMS API v1.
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
  const item = {cart_item_id: row.id, task_id: row.task_id, quantity: '2.0', currency: 'CHF',
    supplier_article_id: row.offer.supplier_article_id, purchase_price: '14.00',
    original_query: row.original_query, product: {...row.product}};
  const order = {supplier_id: 'S1', supplier_order_id: null, status, items: [item]};
  return {row, item, order};
}
function invalid(rows, data = orders(), code) {
  assert.throws(() => normalizeCart(rows, data, job), {
    name: 'Error', message: 'AUTEON_CART_INVALID', ...(code ? {code} : {})
  });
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

test('DMS v1 – CartItem[] und JobOrders mit separaten IDs, Lieferanten und bestätigtem Stückpreis', () => {
  const jobId = 'a9f1247c-d823-435f-ae55-2d051a879c61';
  const dmsId = 'testauftrag-7';
  const supplier = {handle: 'TEST_7', name: 'Testwerk', description: 'Test', type: 'WHOLESALER'};
  const product = {manufacturer_article_id: 'AB 070', brand_name: 'Testmarke', name: 'Filter',
    tecdoc_data_supplier_number: 111, recommended_retail_price: null};
  const row = {
    id: '8165eca0-8c18-4e41-94ef-f12970a56da6', job_id: jobId,
    task_id: 'feecc984-2503-46a0-92ea-9fa44f3d85d2', dms_task_identifier: null,
    original_query: 'OE071', quantity: 3, product,
    created_at: '2026-12-22T08:01:13.731099+00:00', ordered_at: '2026-12-22T08:02:00.015401+00:00',
    offer: {availability_status: 'NEXT_BUSINESSDAY', availability_text: 'Ab Zentrallager',
      supplier_article_id: '0007', supplier_order_id: '000045', retail_price: 30,
      purchase_price: 17, currency: 'CHF', supplier}
  };
  const item = {id: '4ac5605d-7450-4939-8a8b-f3965c5c3405', cart_item_id: row.id,
    task_id: null, dms_task_identifier: null, original_query: null, quantity: 3,
    supplier_article_id: null, purchase_price: 16.5, currency: 'CHF', product: {...product}};
  const order = {id: '8b2d7da7-67d5-4ba0-90d6-9892d9fb1b51', supplier_order_id: '000045',
    status: 'SUCCESS', created_at: row.ordered_at, supplier: {...supplier}, items: [item]};
  const data = {id: jobId, dms_job_identifier: dmsId, reference_name: null, supplier_orders: [order]};
  const read = () => normalizeCart([row], data, jobId, dmsId);
  assert.deepEqual(read(), [{
    id: row.id, article: 'AB 070', supplierArticle: '0007', description: 'Testmarke Filter',
    supplier: 'Testwerk', qty: 3, currency: 'CHF', purchase: 16.5, rrp: null,
    availability: 'NEXT_BUSINESSDAY', originalQuery: 'OE071', state: 'ordered', orderNumber: '000045'
  }]);
  for (const [object, key, changed] of [
    [order.supplier, 'handle', 'OTHER'], [order.supplier, 'name', 'Fremd'],
    [item.product, 'tecdoc_data_supplier_number', 222], [item.product, 'brand_name', 'Fremd'],
    [data, 'dms_job_identifier', 'anderer-auftrag'], [data, 'id', null],
    [row, 'job_id', null], [item, 'purchase_price', null], [item, 'currency', null]
  ]) {
    const before = object[key];
    object[key] = changed;
    assert.throws(read, {message: 'AUTEON_CART_INVALID'});
    object[key] = before;
  }
});

test('Lieferantennummer als Ersatz, keine erfundene UVP und keine Artikelnummer aus Suchtext', () => {
  const row = cart();
  delete row.product.manufacturer_article_id;
  delete row.product.name;
  delete row.product.recommended_retail_price;
  row.offer.supplier = 'Lieferant';
  const [line] = normalizeCart([row], orders(), job);
  assert.equal(line.article, '00125');
  assert.equal(line.description, 'Marke');
  assert.equal(line.purchase, 13.5);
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
  const other = ordered('SUCCESS', 'zweite-zeile');
  order.id = other.order.id = 'gleiche-bestellung';
  invalid([row, other.row], orders(order, other.order));
  other.order.id = 'andere-bestellung';
  order.items[0].id = other.item.id = 'gleiche-position';
  invalid([row, other.row], orders(order, other.order));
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
test('CHF und EUR bleiben im gemischten Warenkorb pro Position ohne Umrechnung erhalten', () => {
  const loose = cart('open-eur'), swiss = ordered('SUCCESS', 'ordered-chf');
  const euro = ordered('SUCCESS', 'ordered-eur');
  loose.offer.currency = 'EUR';
  loose.offer.purchase_price = 17.2834;
  loose.product.recommended_retail_price = null;
  euro.row.offer.currency = euro.item.currency = euro.order.currency = 'EUR';
  euro.row.offer.purchase_price = {currency:'EUR', amount: 17.64};
  euro.item.purchase_price = {currency:'EUR', value: '15.1245'};
  euro.row.product.recommended_retail_price = {currency:'EUR', amount: '28.475'};
  const rows = [loose, cart('open-chf'), swiss.row, euro.row];
  const data = orders(euro.order, swiss.order);
  const snapshot = structuredClone({rows, data});
  const result = normalizeCart(rows, data, job);
  assert.deepEqual(result.map(p => [p.id, p.currency, p.purchase, p.rrp]), [
    ['open-eur', 'EUR', 17.2834, null], ['open-chf', 'CHF', 13.5, 29.95],
    ['ordered-chf', 'CHF', 14, 29.95], ['ordered-eur', 'EUR', 15.1245, 28.475]
  ]);
  assert.deepEqual({rows, data}, snapshot);
  invalid({currency:'EUR', items:rows}, data, 'currency_conflict');
  invalid(rows, {...data,currency:'CHF'}, 'currency_conflict');
});
test('Gemeinsame Währungen in Hüllen, Auftrag und Preisobjekten müssen übereinstimmen', () => {
  const {row, item, order} = ordered();
  row.offer.purchase_price = {amount: 10};
  row.product.recommended_retail_price = {amount: 30};
  row.offer.retail_price = {value: 22};
  item.purchase_price = {value: 11};
  item.product.recommended_retail_price = {amount: 30};
  const rows = {job:{id:job}, data:{items:[row]}};
  const data = {job:{id:job}, data:orders(order)};
  const nested = [
    rows, rows.job, rows.data, data, data.job, data.data, order, order.supplier = {},
    order.job = {id:job}, row, row.job = {id:job}, row.offer, row.offer.supplier, row.product,
    item, item.job = {id:job}, item.product, item.purchase_price, item.product.recommended_retail_price,
    row.offer.purchase_price, row.offer.retail_price, row.product.recommended_retail_price
  ];
  for (const object of nested) object.currency = 'EUR';
  assert.equal(normalizeCart(rows, data, job)[0].currency, 'EUR');
  for (const object of nested) {
    for (const [bad, code] of [['CHF','currency_conflict'], ['USD','currency_unsupported'], [null,'currency_missing']]) {
      object.currency = bad;
      invalid(rows, data, code);
    }
    object.currency = 'EUR';
  }
  for (const object of [row.offer, item, row.offer.purchase_price, item.purchase_price,
    row.offer.retail_price, row.product.recommended_retail_price, item.product.recommended_retail_price]) {
    delete object.currency;
    invalid(rows, data, 'currency_missing');
    object.currency = 'EUR';
  }
  invalid({currency:'CHF',items:[]}, {...orders(),currency:'EUR'}, 'currency_conflict');
});
test('Unbekannte und leere Währungen sowie fehlende und ungültige Einkaufspreise erhalten sichere Fehlercodes', () => {
  for (const target of ['offer', 'item']) {
    const {row, item, order} = ordered();
    const source = target === 'offer' ? row.offer : item;
    for (source.currency of ['EUR ', 'chf', 'eur', '€', 0, ['CHF'], {}, 'vertraulich']) {
      invalid([row], orders(order), 'currency_unsupported');
    }
    for (source.currency of [undefined, null, '', '  ']) invalid([row], orders(order), 'currency_missing');
    source.currency = 'CHF';
    for (source.purchase_price of [undefined, null, '', '  ', {amount:null,currency:'CHF'}]) {
      invalid([row], orders(order), 'purchase_missing');
    }
    for (source.purchase_price of [-1, NaN, Infinity, false, [], {}, 'CHF 4', '12.12345', '1e2',
      {amount:1,value:1,currency:'CHF'}, {amount:'vertraulich',currency:'CHF'}]) {
      invalid([row], orders(order), 'purchase_invalid');
    }
  }
});
test('Fehlende Preisangaben und verschachtelte Widersprüche blockieren die gesamte Vorschau', () => {
  for (const change of [
    o => delete o.row.offer.currency, o => o.row.offer.currency = 'EUR',
    o => delete o.item.currency, o => delete o.item.purchase_price, o => delete o.row.offer.purchase_price,
    o => o.row.offer.purchase_price = null, o => o.row.offer.retail_price = -1,
    o => o.item.product.recommended_retail_price = {currency: 'EUR', amount: 9},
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
    r => r.quantity = 0, r => r.quantity = 1.5, r => r.quantity = Infinity, r => r.quantity = '1e6', r => r.quantity = [2],
    r => r.product.name = '=A1', r => r.product.name = '<img src=x>', r => r.original_query = 'a\nb',
    r => r.product.name = 'x'.repeat(601), r => r.offer.supplier.name = {email: 'Vertraulich'},
    r => { delete r.product.brand_name; delete r.product.name; }
  ]) {
    const row = cart();
    change(row);
    invalid([row]);
  }
});
