import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

let server;
let base;
let admin;
let cashier;
let kitchen;
const silent = { info() {}, error() {} };

async function call(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

let shaverma;
let cola;

before(async () => {
  const { app, defaultPin } = createApp({ dbFile: ':memory:', sbpOptions: { autoPayMs: 0 }, log: silent });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  assert.equal(defaultPin, '1234');
  admin = (await call('POST', '/api/auth/login', { body: { pin: '1234' } })).data.token;
  await call('POST', '/api/users', { token: admin, body: { name: 'Кассир', role: 'cashier', pin: '1111' } });
  await call('POST', '/api/users', { token: admin, body: { name: 'Повар', role: 'kitchen', pin: '2222' } });
  cashier = (await call('POST', '/api/auth/login', { body: { pin: '1111' } })).data.token;
  kitchen = (await call('POST', '/api/auth/login', { body: { pin: '2222' } })).data.token;

  const cat = (await call('POST', '/api/categories', { token: admin, body: { name: 'Шаверма' } })).data;
  shaverma = (await call('POST', '/api/products', { token: admin, body: { name: 'Шаверма классика', price: 35000, categoryId: cat.id } })).data;
  cola = (await call('POST', '/api/products', { token: admin, body: { name: 'Кола 0,5', price: 12000, categoryId: cat.id, vat: 'vat20' } })).data;
});

after(() => server.close());

test('noto\'g\'ri PIN va ruxsatlar', async () => {
  assert.equal((await call('POST', '/api/auth/login', { body: { pin: '9999' } })).status, 401);
  assert.equal((await call('GET', '/api/menu')).status, 401);
  assert.equal((await call('POST', '/api/products', { token: cashier, body: { name: 'x', price: 1 } })).status, 403);
  assert.equal((await call('POST', '/api/orders', { token: kitchen, body: {} })).status, 403);
  assert.equal((await call('GET', '/api/reports/daily?date=' + today(), { token: cashier })).status, 403);
});

test('smena ochilmasa sotib bo\'lmaydi', async () => {
  const r = await call('POST', '/api/orders', { token: cashier, body: { items: [{ productId: shaverma.id, qty: 1 }], payment: { method: 'cash' } } });
  assert.equal(r.status, 409);
});

test('to\'liq kun: smena, sotuvlar, qaytarish, Z-hisobot, hisobotlar', async () => {
  const open = await call('POST', '/api/shifts/open', { token: cashier, body: { cashStart: 500000 } });
  assert.equal(open.status, 200);
  assert.equal((await call('POST', '/api/shifts/open', { token: cashier })).status, 409);

  // Naqd: 2 shaverma + 1 kola = 820 ₽, 1000 ₽ berildi -> qaytim 180 ₽. Narx brauzerdan olinmaydi.
  const cash = await call('POST', '/api/orders', {
    token: cashier,
    body: { items: [{ productId: shaverma.id, qty: 1, price: 1 }, { productId: shaverma.id, qty: 1 }, { productId: cola.id, qty: 1 }], payment: { method: 'cash', cashReceived: 100000 } },
  });
  assert.equal(cash.status, 201);
  assert.equal(cash.data.order.total, 82000);
  assert.equal(cash.data.order.change, 18000);
  assert.equal(cash.data.order.number, 1);
  assert.equal(cash.data.fiscal.ok, true);
  assert.equal(cash.data.order.items.length, 2);

  // Kam pul berilsa — xato
  const low = await call('POST', '/api/orders', { token: cashier, body: { items: [{ productId: shaverma.id, qty: 1 }], payment: { method: 'cash', cashReceived: 100 } } });
  assert.equal(low.status, 400);

  // Karta
  const card = await call('POST', '/api/orders', { token: cashier, body: { items: [{ productId: shaverma.id, qty: 1 }], payment: { method: 'card' } } });
  assert.equal(card.status, 201);
  assert.equal(card.data.order.paymentMethod, 'card');
  assert.ok(card.data.order.paymentRef);

  // QR (SBP): avval QR, keyin buyurtma. Bitta to'lovni ikki marta ishlatib bo'lmaydi.
  const qr = await call('POST', '/api/payments/sbp', { token: cashier, body: { amount: 12000 } });
  assert.ok(qr.data.qrPayload);
  const wrongSum = await call('POST', '/api/orders', { token: cashier, body: { items: [{ productId: shaverma.id, qty: 1 }], payment: { method: 'sbp', sbpPaymentId: qr.data.id } } });
  assert.equal(wrongSum.status, 402);
  const sbp = await call('POST', '/api/orders', { token: cashier, body: { items: [{ productId: cola.id, qty: 1 }], payment: { method: 'sbp', sbpPaymentId: qr.data.id } } });
  assert.equal(sbp.status, 201);
  const reuse = await call('POST', '/api/orders', { token: cashier, body: { items: [{ productId: cola.id, qty: 1 }], payment: { method: 'sbp', sbpPaymentId: qr.data.id } } });
  assert.equal(reuse.status, 409);

  // Oshxona: buyurtmalar ko'rinadi, holat o'zgaradi
  const k = await call('GET', '/api/kitchen/orders', { token: kitchen });
  assert.equal(k.data.length, 3);
  const st = await call('PATCH', `/api/kitchen/orders/${cash.data.order.id}`, { token: kitchen, body: { status: 'ready' } });
  assert.equal(st.data.status, 'ready');
  assert.ok(st.data.readyAt);

  // Qaytarish: faqat admin
  assert.equal((await call('POST', `/api/orders/${card.data.order.id}/refund`, { token: cashier })).status, 403);
  const ref = await call('POST', `/api/orders/${card.data.order.id}/refund`, { token: admin, body: { reason: 'Гость передумал' } });
  assert.equal(ref.status, 200);
  assert.equal(ref.data.order.paymentStatus, 'refunded');
  assert.equal(ref.data.order.status, 'cancelled');
  assert.equal(ref.data.fiscal.ok, true);
  assert.equal((await call('POST', `/api/orders/${card.data.order.id}/refund`, { token: admin, body: { reason: 'x' } })).status, 409);

  // X-hisobot
  const x = await call('POST', '/api/shifts/x-report', { token: cashier });
  assert.equal(x.data.report.salesCount, 3);
  assert.equal(x.data.report.salesByMethod.cash, 82000);
  assert.equal(x.data.report.refundsTotal, 35000);
  assert.equal(x.data.report.cashInDrawer, 500000 + 82000);

  // Xarajat
  const exp = await call('POST', '/api/expenses', { token: admin, body: { date: today(), category: 'Продукты', amount: 20000 } });
  assert.equal(exp.status, 201);
  assert.equal((await call('POST', '/api/expenses', { token: admin, body: { date: 'вчера', category: 'x', amount: 1 } })).status, 400);

  // Kunlik hisobot: qaytarilgan karta buyurtmasi tushumga kirmaydi
  const daily = (await call('GET', '/api/reports/daily?date=' + today(), { token: admin })).data;
  assert.equal(daily.revenue, 82000 + 12000);
  assert.equal(daily.ordersCount, 2);
  assert.equal(daily.byMethod.card, 0);
  assert.equal(daily.refunds.sum, 35000);
  assert.equal(daily.expenses, 20000);
  assert.equal(daily.profit, 94000 - 20000);
  assert.equal(daily.products[0].name, 'Шаверма классика');
  assert.equal(daily.products[0].qty, 2);

  const monthly = (await call('GET', '/api/reports/monthly?month=' + today().slice(0, 7), { token: admin })).data;
  assert.equal(monthly.revenue, 94000);
  assert.ok(monthly.days.length >= 28);
  assert.equal(monthly.days.find((d) => d.date === today()).profit, 74000);

  // Smenani yopish (Z)
  const z = await call('POST', '/api/shifts/close', { token: cashier });
  assert.equal(z.status, 200);
  assert.equal(z.data.report.netTotal, 82000 + 35000 + 12000 - 35000);
  assert.equal(z.data.report.fiscal.report, 'Z');
  assert.equal((await call('GET', '/api/shifts/current', { token: cashier })).data.shift, null);
  const list = (await call('GET', '/api/shifts', { token: admin })).data;
  assert.ok(list[0].zReport);
});

test('Yandex Eda: token, menyu, takroriy buyurtma, holat, bekor qilish', async () => {
  const shav = (await call('GET', '/api/menu', { token: cashier })).data.products.find((p) => p.name === 'Шаверма классика');
  // Kalitsiz — 401 {reason}
  const no = await call('GET', '/api/yandex-eda/restaurants');
  assert.equal(no.status, 401);
  assert.ok(no.data.reason);

  const cred = (await call('POST', '/api/integrations/yandex/credentials', { token: admin })).data;
  const s = (await call('GET', '/api/settings', { token: admin })).data;
  assert.equal(s.yandex_client_secret, '********');

  // Token: forma (x-www-form-urlencoded)
  const tr = await fetch(`${base}/api/yandex-eda/security/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cred.clientId, client_secret: cred.clientSecret, grant_type: 'client_credentials', scope: 'read write' }),
  });
  assert.equal(tr.status, 200);
  const token = (await tr.json()).access_token;
  const yh = { Authorization: `Bearer ${token}` };
  const bad = await fetch(`${base}/api/yandex-eda/security/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cred.clientId, client_secret: 'wrong', grant_type: 'client_credentials' }),
  });
  assert.equal(bad.status, 401);

  const comp = await fetch(`${base}/api/yandex-eda/menu/1/composition`, { headers: yh });
  assert.equal(comp.headers.get('content-type'), 'application/vnd.eats.menu.composition.v2+json');
  const menu = await comp.json();
  assert.ok(menu.items.some((i) => i.id === String(shav.id) && i.price === 350 && Array.isArray(i.modifierGroups)));
  assert.ok(menu.lastChange.includes('T'));
  const nf = await fetch(`${base}/api/yandex-eda/menu/999/composition`, { headers: yh });
  assert.equal(nf.status, 404);
  assert.ok(Array.isArray(await nf.json()));

  const order = {
    discriminator: 'yandex', eatsId: '261215-1000001', restaurantId: '1', comment: 'Без лука', promos: [], persons: 2,
    items: [{ id: String(shav.id), name: 'Шаверма классика', quantity: 2, price: 350, modifications: [], promos: [] }],
    deliveryInfo: { courierArrivementDate: '2026-12-15T13:30:00.000000+03:00', clientName: 'Иван', phoneNumber: '+79000000000' },
    paymentInfo: { itemsCost: 650, paymentType: 'CARD' },
  };
  const post = (b) => fetch(`${base}/api/yandex-eda/order`, {
    method: 'POST', headers: { ...yh, 'Content-Type': 'application/vnd.eats.order.v2+json' }, body: JSON.stringify(b),
  });
  const r1 = await post(order);
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('content-type'), 'application/json');
  const { orderId } = await r1.json();
  const r2 = await (await post(order)).json();
  assert.equal(r2.orderId, orderId);

  const k = (await call('GET', '/api/kitchen/orders', { token: kitchen })).data;
  const y = k.find((o) => o.source === 'yandex');
  assert.equal(y.total, 65000); // 700 - 50 ₽ Yandex chegirmasi
  assert.match(y.comment, /Без лука/);

  const st = async () => (await (await fetch(`${base}/api/yandex-eda/order/${orderId}/status`, { headers: yh })).json()).status;
  assert.equal(await st(), 'ACCEPTED_BY_RESTAURANT');
  await call('PATCH', `/api/kitchen/orders/${orderId}`, { token: kitchen, body: { status: 'cooking' } });
  assert.equal(await st(), 'COOKING');
  const full = await fetch(`${base}/api/yandex-eda/order/${orderId}`, { headers: yh });
  assert.equal(full.headers.get('content-type'), 'application/vnd.eats.order.v2+json');
  assert.equal((await full.json()).eatsId, order.eatsId);

  // Stop-listdagi taom — 406
  await call('PATCH', `/api/products/${shav.id}/stop`, { token: admin, body: { stop: true } });
  const r406 = await post({ ...order, eatsId: '261215-1000002' });
  assert.equal(r406.status, 406);
  assert.equal((await r406.json()).type, 'unavailable_goods');
  const av = await (await fetch(`${base}/api/yandex-eda/menu/1/availability`, { headers: yh })).json();
  assert.ok(av.items.some((i) => i.itemId === String(shav.id) && i.stock === 0));
  await call('PATCH', `/api/products/${shav.id}/stop`, { token: admin, body: { stop: false } });

  // Yandex bekor qildi
  const del = await fetch(`${base}/api/yandex-eda/order/${orderId}`, {
    method: 'DELETE', headers: { ...yh, 'Content-Type': 'application/json' }, body: JSON.stringify({ eatsId: order.eatsId, comment: 'Отказ клиента' }),
  });
  assert.equal(del.status, 200);
  assert.equal(await st(), 'CANCELLED');
  const o = (await call('GET', `/api/orders/${orderId}`, { token: admin })).data;
  assert.equal(o.paymentStatus, 'refunded');
  assert.match(o.cancelReason, /Отказ клиента/);
});

test('menyu: o\'chirilgan taom kassada ko\'rinmaydi, eski buyurtmada qoladi', async () => {
  await call('PATCH', `/api/products/${cola.id}`, { token: admin, body: { active: false } });
  const m = (await call('GET', '/api/menu', { token: cashier })).data;
  assert.ok(!m.products.some((p) => p.id === cola.id));
  const all = (await call('GET', '/api/menu?all=1', { token: admin })).data;
  assert.ok(all.products.some((p) => p.id === cola.id));
  assert.equal((await call('POST', '/api/products', { token: admin, body: { name: 'Х', price: -5 } })).status, 400);
  assert.equal((await call('DELETE', `/api/products/${cola.id}`, { token: admin })).status, 200);
  const orders = (await call('GET', '/api/orders', { token: admin })).data;
  assert.ok(orders.some((o) => o.items.some((i) => i.name === 'Кола 0,5')));
});

test('oxirgi adminni o\'chirib bo\'lmaydi, PIN takrorlanmaydi', async () => {
  const users = (await call('GET', '/api/users', { token: admin })).data;
  const adm = users.find((u) => u.role === 'admin');
  assert.equal((await call('PATCH', `/api/users/${adm.id}`, { token: admin, body: { active: false } })).status, 409);
  assert.equal((await call('POST', '/api/users', { token: admin, body: { name: 'Ещё', role: 'cashier', pin: '1111' } })).status, 409);
});

test('Честный знак, elektron chek, пречек, chek korreksiyasi', async () => {
  await call('POST', '/api/shifts/open', { token: cashier, body: { cashStart: 0 } });
  const water = (await call('POST', '/api/products', { token: admin, body: { name: 'Вода 0,5', price: 6000, barcode: '4600439931256', marked: true, measure: 500, measureUnit: 'мл' } })).data;
  assert.equal(water.marked, true);
  assert.equal(water.measure, 500);
  const mark = '0104600439931256215ABCDEFGHIJKL93abcd';
  const sell = (items, extra = {}) => call('POST', '/api/orders', { token: cashier, body: { items, payment: { method: 'cash' }, ...extra } });

  assert.equal((await sell([{ productId: water.id, qty: 1 }])).status, 400); // kodsiz sotilmaydi
  assert.equal((await sell([{ productId: water.id, qty: 2, marks: [mark, mark] }])).status, 400); // bir kod ikki marta
  assert.equal((await sell([{ productId: water.id, qty: 1, marks: ['0104600000000000215ABCDEFGHIJKL93abcd'] }])).status, 400); // boshqa tovar kodi
  assert.equal((await sell([{ productId: water.id, qty: 1, marks: [mark] }], { receiptContact: 'abc' })).status, 400);
  const ok = await sell([{ productId: water.id, qty: 1, marks: [mark] }], { receiptContact: '8 (900) 123-45-67' });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.order.receiptContact, '+79001234567');
  assert.equal(ok.data.order.items[0].marks.length, 1);
  assert.equal((await sell([{ productId: water.id, qty: 1, marks: [mark] }])).status, 400); // allaqachon sotilgan

  // Пречек ochiq buyurtmaga
  const open = await call('POST', '/api/orders', { token: cashier, body: { items: [{ productId: shaverma.id, qty: 2 }], payLater: true } });
  const pre = await call('POST', `/api/orders/${open.data.order.id}/prebill`, { token: cashier });
  assert.equal(pre.status, 200);
  assert.ok(pre.data.lines.some((l) => /700/.test(l)));
  await call('POST', `/api/orders/${open.data.order.id}/cancel`, { token: admin, body: { reason: 'тест' } });

  // Chek korreksiyasi
  assert.equal((await call('POST', '/api/fiscal/correction', { token: cashier, body: {} })).status, 403);
  assert.equal((await call('POST', '/api/fiscal/correction', { token: admin, body: { amount: 0 } })).status, 400);
  const corr = await call('POST', '/api/fiscal/correction', { token: admin, body: { amount: 150000, baseDate: today(), method: 'cash' } });
  assert.equal(corr.status, 200);
  const docs = await call('GET', '/api/fiscal/docs', { token: admin });
  assert.equal(docs.data[0].kind, 'sellCorrection');
  assert.equal(docs.data[0].data.total, 150000);

  // Uskunalar tekshiruvi
  const chk = await call('GET', '/api/devices/check', { token: admin });
  assert.equal(chk.status, 200);
  assert.equal(chk.data.adminPinDefault, true);
  assert.equal((await call('POST', '/api/auth/login', { body: { pin: '1234' } })).data.mustChangePin, true);
});

test('TV ekrani: tayyorlanayotgan va tayyor buyurtmalar', async () => {
  const o = (await call('POST', '/api/orders', { token: cashier, body: { items: [{ productId: shaverma.id, qty: 1 }], payment: { method: 'cash' } } })).data.order;
  let b = (await call('GET', '/api/board', { token: kitchen })).data;
  assert.ok(b.cooking.some((x) => x.id === o.id));
  await call('PATCH', `/api/kitchen/orders/${o.id}`, { token: kitchen, body: { status: 'ready' } });
  b = (await call('GET', '/api/board', { token: cashier })).data;
  assert.ok(b.ready.some((x) => x.id === o.id && x.number === o.number));
  assert.ok(!b.cooking.some((x) => x.id === o.id));
  await call('PATCH', `/api/kitchen/orders/${o.id}`, { token: kitchen, body: { status: 'done' } });
  b = (await call('GET', '/api/board', { token: cashier })).data;
  assert.ok(!b.ready.some((x) => x.id === o.id));
  assert.equal((await call('GET', '/api/board')).status, 401);
});

test('Egasi ilovasi: kunlik xulosa va muhim voqealar', async () => {
  const open = await call('POST', '/api/orders', { token: cashier, body: { items: [{ productId: shaverma.id, qty: 1 }], payLater: true } });
  await call('POST', `/api/orders/${open.data.order.id}/cancel`, { token: admin, body: { reason: 'гость ушёл' } });
  const r = await call('GET', '/api/owner/summary', { token: admin });
  assert.equal(r.status, 200);
  assert.equal(r.data.date, today());
  assert.ok(r.data.day.revenue > 0);
  assert.equal(r.data.week.length, 7);
  assert.ok(r.data.events.some((e) => e.kind === 'cancel' && e.number === open.data.order.number && e.reason === 'гость ушёл'));
  assert.equal((await call('GET', '/api/owner/summary', { token: cashier })).status, 403);
  const link = await call('GET', '/api/owner-link');
  assert.ok(link.data.url.endsWith('/owner') && link.data.qrSvg.includes('<svg'));
});
