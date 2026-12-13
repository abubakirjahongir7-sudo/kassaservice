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

test('Yandex: kalitsiz kirib bo\'lmaydi, takroriy buyurtma bitta bo\'lib qoladi', async () => {
  const payload = { id: 'Y-100', comment: 'Без лука', items: [{ name: 'Шаверма классика', price: 35000, quantity: 2 }] };
  assert.equal((await call('POST', '/api/integrations/yandex/orders', { body: payload })).status, 401);

  await call('PATCH', '/api/settings', { token: admin, body: { yandex_token: 'secret-123' } });
  const s = (await call('GET', '/api/settings', { token: admin })).data;
  assert.equal(s.yandex_token, '********');

  const auth = { Authorization: 'Bearer secret-123' };
  const first = await call('POST', '/api/integrations/yandex/orders', { body: payload, headers: auth });
  assert.equal(first.status, 201);
  const again = await call('POST', '/api/integrations/yandex/orders', { body: payload, headers: auth });
  assert.equal(again.status, 200);
  assert.equal(again.data.orderId, first.data.orderId);

  const k = (await call('GET', '/api/kitchen/orders', { token: kitchen })).data;
  const y = k.find((o) => o.source === 'yandex');
  assert.equal(y.total, 70000);
  assert.equal(y.comment, 'Без лука');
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
