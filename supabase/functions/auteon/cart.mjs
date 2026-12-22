// AUTEON DMS API v1 – CartItem[] und JobOrders aus /job/{id}/cartItems und /orders.
// Hüllen, Namensvarianten und Betragsobjekte bleiben aus Kompatibilitätsgründen erlaubt.
// Nur serverseitig verwenden. Der Aufrufer entfernt purchase für Nicht-Admins.
function check(ok) {
  if (!ok) throw Error('AUTEON_CART_INVALID');
}
function record(value) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    value.error == null && value.success !== false);
  return value;
}
function text(value, max = 100) {
  if (value == null) return '';
  if (Number.isSafeInteger(value) && value >= 0) value = String(value);
  check(typeof value === 'string' && value.length <= max &&
    !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069<>]/u.test(value));
  const s = value.trim();
  check(s && !/^[=+@-]/.test(s));
  return s;
}
function same(...values) {
  const ids = values.filter(v => v != null).map(v => {
    const id = text(v, 128);
    check(id === String(v));
    return id;
  });
  check(ids.every(v => v === ids[0]));
  return ids[0] || '';
}
function currency(...objects) {
  for (const obj of objects) {
    if (obj?.currency != null) check(text(obj.currency, 3).toUpperCase() === 'CHF');
  }
}
function decimal(value) {
  check((typeof value === 'string' || typeof value === 'number') &&
    /^\d{1,7}(?:\.\d{1,4})?$/.test(String(value)));
  return Number(value);
}
function price(value) {
  if (value == null) return null;
  if (typeof value !== 'object') return decimal(value);
  currency(record(value));
  check((value.amount != null) !== (value.value != null));
  return decimal(value.amount ?? value.value);
}
function payload(raw, jobId, keys) {
  let body = raw;
  for (let depth = 0; depth < 2 && !Array.isArray(body); depth++) {
    record(body);
    currency(body, body.job);
    same(jobId, body.id, body.job_id, body.job == null ? null : record(body.job).id);
    const fields = keys.concat(depth ? [] : ['data']).filter(key => Object.hasOwn(body, key));
    check(fields.length === 1);
    body = body[fields[0]];
    if (fields[0] !== 'data') break;
  }
  check(Array.isArray(body) && body.length <= 500);
  return body;
}
function orderIndex(raw, jobId, dmsJobId) {
  const body = record(raw).data == null ? raw : record(raw.data);
  check(body.id != null);
  same(dmsJobId, raw.dms_job_identifier, body.dms_job_identifier);
  const byId = new Map();
  const orderIds = new Set(), itemIds = new Set();
  const states = new Map([['SUCCESS', 'ordered'], ['PENDING', 'pending'], ['ERROR', 'error']]);
  for (const order of payload(raw, jobId, ['supplier_orders'])) {
    const state = states.get(record(order).status);
    check(state && Array.isArray(order.items) && order.items.length && order.items.length <= 500);
    if (order.id != null) {
      const orderId = same(order.id);
      check(!orderIds.has(orderId));
      orderIds.add(orderId);
    }
    if (order.supplier != null) record(order.supplier);
    currency(order, order.supplier);
    same(jobId, order.job_id, order.job?.id);
    for (const item of order.items) {
      const id = same(record(item).cart_item_id);
      check(id && !byId.has(id) && byId.size < 500);
      if (item.id != null) {
        const itemId = same(item.id);
        check(!itemIds.has(itemId));
        itemIds.add(itemId);
      }
      byId.set(id, {order, item, state});
    }
  }
  return byId;
}

function checkTimestamp(value) {
  check(typeof value === 'string' &&
    /^\d{4}-\d\d-\d\d[T ](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)?$/.test(value) &&
    Number.isFinite(Date.parse(value)));
  const date = value.slice(0, 10);
  check(new Date(date).toISOString().slice(0, 10) === date);
}

export function normalizeCart(cartResponse, ordersResponse, jobId, dmsJobId) {
  check(same(jobId));
  const rows = payload(cartResponse, jobId, ['cart_items', 'cartItems', 'items']);
  const orders = orderIndex(ordersResponse, jobId, dmsJobId);
  const seen = new Set();
  const result = rows.map(row => {
    const id = same(record(row).id, row.cart_item_id);
    check(id && row.id != null && row.job_id != null && !seen.has(id));
    seen.add(id);
    const {order, item, state} = orders.get(id) ?? {};
    orders.delete(id);
    const product = record(row.product), offer = record(row.offer);
    const orderedProduct = item?.product == null ? null : record(item.product);
    const supplierData = offer.supplier ?? row.supplier;
    const supplierObject = typeof supplierData === 'object' && supplierData !== null ? record(supplierData) : null;
    const supplier = text(supplierObject ? supplierObject.name ?? supplierObject.supplier_name :
      supplierData ?? offer.supplier_name);
    check(supplier && offer.currency != null && (!item || item.currency != null));
    currency(row, product, offer, supplierObject, item, orderedProduct);
    same(jobId, row.job_id, row.job?.id, item?.job_id, item?.job?.id);
    same(order?.id, item?.order_id);
    same(row.task_id, item?.task_id);
    same(row.dms_task_identifier, item?.dms_task_identifier);
    same(product.id, row.product_id, item?.product_id, orderedProduct?.id);
    same(product.tecdoc_data_supplier_number, orderedProduct?.tecdoc_data_supplier_number);
    same(product.brand_name, orderedProduct?.brand_name);
    same(offer.id, row.offer_id, item?.offer_id);
    same(supplierObject?.id, offer.supplier_id, item?.supplier_id, order?.supplier_id, order?.supplier?.id);
    same(supplierObject?.handle, order?.supplier?.handle);
    same(supplier, order?.supplier?.name);
    const qty = decimal(row.quantity);
    check(Number.isSafeInteger(qty) && qty > 0 && (!item || decimal(item.quantity) === qty));
    const supplierArticle = text(offer.supplier_article_id);
    const article = text(product.manufacturer_article_id) || supplierArticle;
    check(article);
    same(product.manufacturer_article_id, row.manufacturer_article_id, orderedProduct?.manufacturer_article_id, item?.manufacturer_article_id);
    same(offer.supplier_article_id, row.supplier_article_id, item?.supplier_article_id);

    const name = text(product.name ?? product.product_name ?? product.description ?? product.designation, 600);
    const brand = text(product.brand_name);
    const description = text([brand, name].filter(Boolean).join(' '), 600);
    const originalQuery = text(row.original_query, 200);
    if (item?.original_query != null && originalQuery) check(text(item.original_query, 200) === originalQuery);
    const orderNumber = same(offer.supplier_order_id, order?.supplier_order_id, item?.supplier_order_id);
    // Eine Bestellung kann in /orders zeitverzögert erscheinen. Erst SUCCESS
    // bestätigt sie, auch wenn der Lieferant keine Bestellnummer liefert.
    const placed = row.ordered_at !== null;
    if (placed) checkTimestamp(row.ordered_at);
    else check(!item && !orderNumber);
    check(!orderNumber || !state || state === 'ordered');

    // Ein fehlender Bestellpreis darf nicht durch den früheren Suchpreis ersetzt werden.
    const offeredPrice = price(offer.purchase_price);
    const purchase = item ? price(item.purchase_price) : offeredPrice;
    check(offeredPrice != null && purchase != null);
    price(offer.retail_price);
    price(orderedProduct?.recommended_retail_price);
    return {
      id, article, supplierArticle, description, supplier, qty, currency: 'CHF',
      purchase,
      rrp: price(product.recommended_retail_price),
      availability: text(offer.availability_status), originalQuery,
      state: state ?? (placed ? 'pending' : 'open'), orderNumber
    };
  });
  check(!orders.size);
  return result;
}
