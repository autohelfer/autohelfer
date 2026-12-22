// AUTEON DMS API v1 – CartItem[] und JobOrders aus /job/{id}/cartItems und /orders.
// Hüllen, Namensvarianten und Betragsobjekte bleiben aus Kompatibilitätsgründen erlaubt.
// Nur serverseitig verwenden. Der Aufrufer entfernt purchase für Nicht-Admins.
function check(ok, code) {
  if (ok) return;
  const error = Error('AUTEON_CART_INVALID');
  if (code) error.code = code;
  throw error;
}
function record(value, code) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    value.error == null && value.success !== false, code);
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
// Die Währung kommt pro Position aus dem Angebot. Angaben auf übergeordneten
// Objekten dürfen sie einschränken, aber nie fehlende Währungen ersetzen.
function requiredCurrency(obj, expected) {
  const value = Object.hasOwn(obj, 'currency') ? obj.currency : null;
  check(value != null && (typeof value !== 'string' || value.trim()), 'currency_missing');
  check(value === 'CHF' || value === 'EUR', 'currency_unsupported');
  check(expected == null || expected === value, 'currency_conflict');
  return value;
}
function currencies(expected, ...objects) {
  for (const obj of objects) {
    if (obj != null && Object.hasOwn(obj, 'currency')) expected = requiredCurrency(obj, expected);
  }
  return expected;
}
function decimal(value, code) {
  check((typeof value === 'string' || typeof value === 'number') &&
    /^\d{1,7}(?:\.\d{1,4})?$/.test(String(value)), code);
  return Number(value);
}
function price(value, currency, purchase = false) {
  if (value == null && !purchase) return null;
  const invalid = purchase ? 'purchase_invalid' : undefined;
  if (value != null && typeof value === 'object') {
    record(value, invalid);
    const hasAmount = Object.hasOwn(value, 'amount');
    check(hasAmount !== Object.hasOwn(value, 'value'), invalid);
    requiredCurrency(value, currency);
    value = hasAmount ? value.amount : value.value;
  }
  if (purchase) check(value != null && (typeof value !== 'string' || value.trim()), 'purchase_missing');
  return decimal(value, invalid);
}
function payload(raw, jobId, keys, currency) {
  let body = raw;
  for (let depth = 0; depth < 2 && !Array.isArray(body); depth++) {
    record(body);
    currency = currencies(currency, body, body.job);
    same(jobId, body.id, body.job_id, body.job == null ? null : record(body.job).id);
    const fields = keys.concat(depth ? [] : ['data']).filter(key => Object.hasOwn(body, key));
    check(fields.length === 1);
    body = body[fields[0]];
    if (fields[0] !== 'data') break;
  }
  check(Array.isArray(body) && body.length <= 500);
  return {rows: body, currency};
}
function orderIndex(raw, jobId, dmsJobId, cartCurrency) {
  const body = record(raw).data == null ? raw : record(raw.data);
  check(body.id != null);
  same(dmsJobId, raw.dms_job_identifier, body.dms_job_identifier);
  const byId = new Map();
  const orderIds = new Set(), itemIds = new Set();
  const states = new Map([['SUCCESS', 'ordered'], ['PENDING', 'pending'], ['ERROR', 'error']]);
  const {rows, currency} = payload(raw, jobId, ['supplier_orders'], cartCurrency);
  for (const order of rows) {
    const state = states.get(record(order).status);
    check(state && Array.isArray(order.items) && order.items.length && order.items.length <= 500);
    if (order.id != null) {
      const orderId = same(order.id);
      check(!orderIds.has(orderId));
      orderIds.add(orderId);
    }
    if (order.supplier != null) record(order.supplier);
    const orderCurrency = currencies(currency, order, order.job, order.supplier);
    same(jobId, order.job_id, order.job?.id);
    for (const item of order.items) {
      const id = same(record(item).cart_item_id);
      check(id && !byId.has(id) && byId.size < 500);
      if (item.id != null) {
        const itemId = same(item.id);
        check(!itemIds.has(itemId));
        itemIds.add(itemId);
      }
      const itemCurrency = requiredCurrency(item, orderCurrency);
      currencies(itemCurrency, item.job, item.supplier, item.offer, item.product);
      byId.set(id, {order, item, state, itemCurrency});
    }
  }
  return {orders: byId, currency};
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
  const {rows, currency: cartCurrency} = payload(cartResponse, jobId, ['cart_items', 'cartItems', 'items']);
  const {orders, currency: jobCurrency} = orderIndex(ordersResponse, jobId, dmsJobId, cartCurrency);
  const seen = new Set();
  const result = rows.map(row => {
    const id = same(record(row).id, row.cart_item_id);
    check(id && row.id != null && row.job_id != null && !seen.has(id));
    seen.add(id);
    const {order, item, state, itemCurrency} = orders.get(id) ?? {};
    orders.delete(id);
    const product = record(row.product), offer = record(row.offer);
    const orderedProduct = item?.product == null ? null : record(item.product);
    const supplierData = offer.supplier ?? row.supplier;
    const supplierObject = typeof supplierData === 'object' && supplierData !== null ? record(supplierData) : null;
    const supplier = text(supplierObject ? supplierObject.name ?? supplierObject.supplier_name :
      supplierData ?? offer.supplier_name);
    check(supplier);
    const currency = requiredCurrency(offer, itemCurrency ?? jobCurrency);
    currencies(currency, row, row.job, product, row.supplier, supplierObject);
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
    const offeredPrice = price(offer.purchase_price, currency, true);
    const purchase = item ? price(item.purchase_price, currency, true) : offeredPrice;
    price(offer.retail_price, currency);
    price(orderedProduct?.recommended_retail_price, currency);
    return {
      id, article, supplierArticle, description, supplier, qty, currency, purchase,
      rrp: price(product.recommended_retail_price, currency),
      availability: text(offer.availability_status), originalQuery,
      state: state ?? (placed ? 'pending' : 'open'), orderNumber
    };
  });
  check(!orders.size);
  return result;
}
