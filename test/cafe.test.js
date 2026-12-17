// Kafe imkoniyatlari: modifikatorlar, stollar, ochiq buyurtma, aralash to'lov, chegirma, bonus,
// stop-list, huquqlar, pul kiritish/olish, ombor, yetkazib berish, sayt, hisobotlar, ish vaqti.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

let server, base, admin, cashier, kitchen, courierTok, courier;
const silent = { info() {}, error() {} };
const tg = [];
const fakeFetch = async (url, opts) => { tg.push({ url, body: JSON.parse(opts.body) }); return new Response(JSON.stringify({ ok: true })); };

async function call(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* matn */ }
  return { status: res.status, data, type: res.headers.get('content-type') };
}
const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.data)); return r.data; };
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

let api, shav, cola, size, sauce, tbl, meat, bread;

before(async () => {
  const app = createApp({ dbFile: ':memory:', sbpOptions: { autoPayMs: 0 }, log: silent, fetchImpl: fakeFetch });
  api = app.api;
  server = app.app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = ok(await call('POST', '/api/auth/login', { body: { pin: '1234' } })).token;
  ok(await call('POST', '/api/users', { token: admin, body: { name: 'Кассир', role: 'cashier', pin: '1111', hourlyRate: 30000 } }), 201);
  ok(await call('POST', '/api/users', { token: admin, body: { name: 'Повар', role: 'kitchen', pin: '2222' } }), 201);
  courier = ok(await call('POST', '/api/users', { token: admin, body: { name: 'Курьер', role: 'courier', pin: '3333' } }), 201);
  cashier = ok(await call('POST', '/api/auth/login', { body: { pin: '1111' } })).token;
  kitchen = ok(await call('POST', '/api/auth/login', { body: { pin: '2222' } })).token;
  courierTok = ok(await call('POST', '/api/auth/login', { body: { pin: '3333' } })).token;

  const cat = ok(await call('POST', '/api/categories', { token: admin, body: { name: 'Шаверма' } }), 201);
  size = ok(await call('POST', '/api/modifier-groups', { token: admin, body: { name: 'Размер', min: 1, max: 1 } }), 201);
  const s = ok(await call('POST', '/api/modifiers', { token: admin, body: { groupId: size.id, name: 'Стандарт', price: 0 } }), 201);
  const l = ok(await call('POST', '/api/modifiers', { token: admin, body: { groupId: size.id, name: 'Большая', price: 10000 } }), 201);
  sauce = ok(await call('POST', '/api/modifier-groups', { token: admin, body: { name: 'Соус', min: 0, max: 2 } }), 201);
  const garlic = ok(await call('POST', '/api/modifiers', { token: admin, body: { groupId: sauce.id, name: 'Чесночный', price: 4000 } }), 201);
  size.std = s.id; size.big = l.id; sauce.garlic = garlic.id;
  shav = ok(await call('POST', '/api/products', { token: admin, body: { name: 'Шаверма', price: 35000, categoryId: cat.id, modifierGroupIds: [size.id, sauce.id], cookMinutes: 12, barcode: '4600001' } }), 201);
  cola = ok(await call('POST', '/api/products', { token: admin, body: { name: 'Кола', price: 12000, categoryId: cat.id, station: 'bar' } }), 201);
  const hall = ok(await call('POST', '/api/halls', { token: admin, body: { name: 'Зал' } }), 201);
  tbl = ok(await call('POST', '/api/tables', { token: admin, body: { hallId: hall.id, name: 'Стол 1', seats: 4 } }), 201);

  // Ombor: tovuq 0,15 kg va lavash 1 dona har shavermaga
  meat = ok(await call('POST', '/api/ingredients', { token: admin, body: { name: 'Курица', unit: 'кг', minStock: 1 } }), 201);
  bread = ok(await call('POST', '/api/ingredients', { token: admin, body: { name: 'Лаваш', unit: 'шт', minStock: 5 } }), 201);
  ok(await call('POST', '/api/supplies', { token: admin, body: { supplier: 'ООО Мясо', lines: [{ ingredientId: meat.id, qty: 2, sum: 80000 }, { ingredientId: bread.id, qty: 10, sum: 20000 }] } }), 201);
  ok(await call('PUT', `/api/recipes/product/${shav.id}`, { token: admin, body: { lines: [{ ingredientId: meat.id, qty: 0.15 }, { ingredientId: bread.id, qty: 1 }] } }));
  ok(await call('POST', '/api/shifts/open', { token: cashier, body: { cashStart: 100000 } }));
});

after(() => server.close());

test('modifikatorlar: majburiy guruh, narx qo\'shiladi, tannarx', async () => {
  const bad = await call('POST', '/api/orders/quote', { token: cashier, body: { items: [{ productId: shav.id, qty: 1 }] } });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /Размер/);
  const q = ok(await call('POST', '/api/orders/quote', { token: cashier, body: { items: [{ productId: shav.id, qty: 2, modifiers: [{ id: size.big }, { id: sauce.garlic }] }] } }));
  assert.equal(q.subtotal, 2 * (35000 + 10000 + 4000));
  const menu = ok(await call('GET', '/api/menu?all=1', { token: admin }));
  // 0,15 kg × 400 ₽ + 1 × 20 ₽ = 80 ₽
  assert.equal(menu.products.find((p) => p.id === shav.id).cost, 8000);
});

test('stol: ochiq buyurtma, qo\'shish, bo\'lish, aralash to\'lov, ombordan chiqim', async () => {
  const o = ok(await call('POST', '/api/orders', { token: cashier, body: { orderType: 'hall', tableId: tbl.id, guests: 2, payLater: true, items: [{ productId: shav.id, qty: 2, modifiers: [{ id: size.std }] }] } }), 201).order;
  assert.equal(o.paymentStatus, 'unpaid');
  assert.equal(o.tableName, 'Зал · Стол 1');
  let tables = ok(await call('GET', '/api/tables', { token: cashier }));
  assert.equal(tables[0].tables[0].busy, true);
  const kitchenList = ok(await call('GET', '/api/kitchen/orders', { token: kitchen }));
  assert.ok(kitchenList.some((k) => k.id === o.id));

  const o2 = ok(await call('POST', `/api/orders/${o.id}/items`, { token: cashier, body: { items: [{ productId: cola.id, qty: 2 }] } }));
  assert.equal(o2.subtotal, 70000 + 24000);
  // Kola alohida hisobga
  const colaLine = o2.items.find((i) => i.name === 'Кола');
  const sp = ok(await call('POST', `/api/orders/${o.id}/split`, { token: cashier, body: { items: [{ itemId: colaLine.id, qty: 1 }] } }));
  assert.equal(sp.order.subtotal, 12000);
  assert.equal(sp.from.subtotal, 82000);
  ok(await call('POST', `/api/orders/${sp.order.id}/pay`, { token: cashier, body: { payment: { method: 'cash' } } }));

  // Aralash: 300 ₽ naqd + qolgani karta. Summasi teng bo'lmasa — xato.
  const wrong = await call('POST', `/api/orders/${o.id}/pay`, { token: cashier, body: { payments: [{ method: 'cash', amount: 30000 }, { method: 'card', amount: 100 }] } });
  assert.equal(wrong.status, 400);
  const paid = ok(await call('POST', `/api/orders/${o.id}/pay`, { token: cashier, body: { payments: [{ method: 'cash', amount: 30000, cashReceived: 50000 }, { method: 'card', amount: 52000 }] } }));
  assert.equal(paid.order.paymentMethod, 'mixed');
  assert.equal(paid.order.change, 20000);
  assert.equal(paid.fiscal.ok, true);
  tables = ok(await call('GET', '/api/tables', { token: cashier }));
  assert.equal(tables[0].tables[0].busy, false);

  const ings = ok(await call('GET', '/api/ingredients', { token: admin }));
  assert.equal(ings.find((i) => i.id === meat.id).stock, 1.7); // 2 - 2 × 0,15
  assert.equal(ings.find((i) => i.id === bread.id).stock, 8);

  const shift = ok(await call('GET', '/api/shifts/current', { token: cashier })).shift;
  assert.equal(shift.salesByMethod.cash, 30000 + 12000);
  assert.equal(shift.salesByMethod.card, 52000);
});

test('chegirma, promokod, mijoz bonuslari, qaytarishda bonus qaytadi', async () => {
  const d = ok(await call('POST', '/api/discounts', { token: admin, body: { name: 'Сотрудникам', kind: 'percent', value: 50, mode: 'manual' } }), 201);
  ok(await call('POST', '/api/discounts', { token: admin, body: { name: 'Промо', kind: 'amount', value: 5000, mode: 'promo', promoCode: 'leto' } }), 201);
  const q1 = ok(await call('POST', '/api/orders/quote', { token: cashier, body: { items: [{ productId: cola.id, qty: 2 }], discountId: d.id } }));
  assert.equal(q1.total, 12000);
  const q2 = ok(await call('POST', '/api/orders/quote', { token: cashier, body: { items: [{ productId: cola.id, qty: 2 }], promoCode: 'LETO' } }));
  assert.equal(q2.total, 19000);
  assert.equal((await call('POST', '/api/orders/quote', { token: cashier, body: { items: [{ productId: cola.id, qty: 1 }], promoCode: 'NOPE' } })).status, 400);

  // 152-ФЗ: без согласия гостя — нельзя
  assert.equal((await call('POST', '/api/customers', { token: cashier, body: { phone: '8 (900) 111-22-33', name: 'Иван' } })).status, 400);
  const c = ok(await call('POST', '/api/customers', { token: cashier, body: { phone: '8 (900) 111-22-33', name: 'Иван', consent: true } }), 201);
  assert.equal(c.phone, '79001112233');
  // 1-xarid: 240 ₽ -> 5% = 12 ₽ bonus
  ok(await call('POST', '/api/orders', { token: cashier, body: { customerId: c.id, items: [{ productId: cola.id, qty: 2 }], payment: { method: 'cash' } } }), 201);
  let cust = ok(await call('GET', `/api/customers/${c.id}`, { token: cashier }));
  assert.equal(cust.bonus, 1200);
  // 2-xarid: 12 ₽ bonus bilan to'lash
  const o = ok(await call('POST', '/api/orders', { token: cashier, body: { customerId: c.id, bonusUse: 1200, items: [{ productId: cola.id, qty: 1 }], payment: { method: 'card' } } }), 201).order;
  assert.equal(o.total, 10800);
  assert.equal(o.bonusUsed, 1200);
  cust = ok(await call('GET', `/api/customers/${c.id}`, { token: cashier }));
  assert.equal(cust.bonus, Math.floor(10800 * 0.05));
  // Qaytarish: kassirda huquq yo'q -> admin PIN bilan
  const denied = await call('POST', `/api/orders/${o.id}/refund`, { token: cashier, body: { reason: 'Ошибка' } });
  assert.equal(denied.status, 403);
  assert.equal(denied.data.code, 'need_permission');
  ok(await call('POST', `/api/orders/${o.id}/refund`, { token: cashier, body: { reason: 'Ошибка' }, headers: { 'X-Override-Pin': '1234' } }));
  cust = ok(await call('GET', `/api/customers/${c.id}`, { token: cashier }));
  assert.equal(cust.bonus, 1200);
});

test('stop-list, shtrix-kod, bekor qilish sababi bilan, kassaga pul kiritish/olish', async () => {
  ok(await call('PATCH', `/api/products/${cola.id}/stop`, { token: kitchen, body: { stop: true } }));
  const r = await call('POST', '/api/orders', { token: cashier, body: { items: [{ productId: cola.id, qty: 1 }], payment: { method: 'cash' } } });
  assert.match(r.data.error, /стоп-лист/);
  ok(await call('PATCH', `/api/products/${cola.id}/stop`, { token: cashier, body: { stop: false } }));
  const menu = ok(await call('GET', '/api/menu', { token: cashier }));
  assert.equal(menu.products.find((p) => p.barcode === '4600001').id, shav.id);

  const o = ok(await call('POST', '/api/orders', { token: cashier, body: { payLater: true, items: [{ productId: cola.id, qty: 1 }] } }), 201).order;
  assert.equal((await call('POST', `/api/orders/${o.id}/cancel`, { token: cashier, body: { reason: 'Ушёл' } })).status, 403);
  assert.equal((await call('POST', `/api/orders/${o.id}/cancel`, { token: cashier, body: {}, headers: { 'X-Override-Pin': '1234' } })).status, 400);
  const c = ok(await call('POST', `/api/orders/${o.id}/cancel`, { token: cashier, body: { reason: 'Гость ушёл' }, headers: { 'X-Override-Pin': '1234' } }));
  assert.equal(c.cancelReason, 'Гость ушёл');

  const before = ok(await call('GET', '/api/shifts/current', { token: cashier })).shift.cashInDrawer;
  ok(await call('POST', '/api/shifts/cash', { token: cashier, body: { kind: 'in', amount: 50000, comment: 'Размен' } }));
  ok(await call('POST', '/api/shifts/cash', { token: cashier, body: { kind: 'out', amount: 20000 } }));
  assert.equal((await call('POST', '/api/shifts/cash', { token: cashier, body: { kind: 'out', amount: 99999999 } })).status, 400);
  const after = ok(await call('GET', '/api/shifts/current', { token: cashier })).shift;
  assert.equal(after.cashInDrawer, before + 30000);
  assert.equal(after.cashIn, 50000);
});

test('yetkazib berish va sayt buyurtmasi, kuryer', async () => {
  assert.equal((await call('GET', '/api/public/menu')).status, 404);
  ok(await call('PATCH', '/api/settings', { token: admin, body: { site_orders: '1', delivery_fee: '15000' } }));
  const pm = ok(await call('GET', '/api/public/menu'));
  assert.ok(pm.products.length >= 2);
  const siteBody = { name: 'Олег', phone: '+7 900 222 33 44', orderType: 'delivery', address: 'ул. Ленина, 1', items: [{ productId: cola.id, qty: 1 }] };
  assert.equal((await call('POST', '/api/public/orders', { body: siteBody })).status, 400); // согласие не отмечено
  const site = ok(await call('POST', '/api/public/orders', { body: { ...siteBody, consent: true } }), 201);
  assert.equal(site.total, 12000 + 15000);
  const list = ok(await call('GET', '/api/delivery', { token: cashier }));
  const d = list.find((o) => o.source === 'site');
  assert.equal(d.deliveryStatus, 'waiting');
  ok(await call('PATCH', `/api/delivery/${d.id}`, { token: cashier, body: { courierId: courier.id, status: 'on_way' } }));
  const mine = ok(await call('GET', '/api/delivery', { token: courierTok }));
  assert.equal(mine.length, 1);
  ok(await call('PATCH', `/api/delivery/${d.id}`, { token: courierTok, body: { status: 'delivered' } }));
  // Kuryer naqd olib keldi — kassada to'lanadi (yetkazish narxi bilan)
  const paid = ok(await call('POST', `/api/orders/${d.id}/pay`, { token: cashier, body: { payment: { method: 'cash' } } }));
  assert.equal(paid.order.total, 27000);
});

test('hisobotlar: kassir, ABC, tannarx, CSV; ish vaqti; Telegram; zaxira (xotirada)', async () => {
  const r = ok(await call('GET', `/api/reports/daily?date=${today()}`, { token: admin }));
  assert.ok(r.byCashier.length >= 1);
  assert.ok(r.products.every((p) => ['A', 'B', 'C'].includes(p.abc)));
  assert.ok(r.costTotal > 0);
  assert.ok(r.foodCost > 0);
  const csv = await call('GET', `/api/reports/export?kind=products&from=${today()}&to=${today()}`, { token: admin });
  assert.match(csv.type, /text\/csv/);
  assert.ok(csv.data.replace(/^\uFEFF/, '').startsWith('Блюдо;')); // BOM: fetch uni o'zi olib tashlaydi

  ok(await call('POST', '/api/timeclock/punch', { token: kitchen, body: { pin: '1111' } }));
  assert.equal(ok(await call('GET', '/api/timeclock', { token: admin })).length, 1);
  const pr = ok(await call('GET', `/api/reports/payroll?from=${today()}&to=${today()}`, { token: admin }));
  assert.equal(pr.staff[0].name, 'Кассир');

  ok(await call('PATCH', '/api/settings', { token: admin, body: { telegram_token: '123:abc', telegram_chat_id: '42', telegram_report: '1', telegram_report_time: '00:00' } }));
  const sent = await api.tick(new Date());
  assert.equal(sent.ok, true);
  assert.equal(await api.tick(new Date()), null); // bugun ikkinchi marta yuborilmaydi
  assert.match(tg[0].body.text, /Выручка/);
  assert.equal(tg[0].body.chat_id, '42');
});

test('ochiq buyurtma bor bo\'lsa smena yopilmaydi; huquqlar sozlanadi', async () => {
  const o = ok(await call('POST', '/api/orders', { token: cashier, body: { payLater: true, items: [{ productId: cola.id, qty: 1 }] } }), 201).order;
  const r = await call('POST', '/api/shifts/close', { token: cashier });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'open_orders');
  ok(await call('PATCH', '/api/settings', { token: admin, body: { perms_cashier: 'discount,stoplist,cash_ops,cancel' } }));
  ok(await call('POST', `/api/orders/${o.id}/cancel`, { token: cashier, body: { reason: 'Тест' } }));
  const z = ok(await call('POST', '/api/shifts/close', { token: cashier }));
  assert.ok(z.report.netTotal > 0);
});
