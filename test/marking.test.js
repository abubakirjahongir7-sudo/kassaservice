// Разрешительный режим: kassa kodni ЛМ ЧЗ orqali tekshirmasa, sotib bo'lmaydi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

test('разрешительный режим: ЛМ ЧЗ tekshiruvi sotuvdan oldin majburiy', async () => {
  const sold = new Set(['0104600439931256215SOLDSOLDSOLD\x1d93abcd']);
  const fetchImpl = async (url) => {
    const cis = decodeURIComponent(new URL(url).searchParams.get('cis') ?? '');
    return { status: 200, json: async () => ({ code: 0, reqId: 'req-1', reqTimestamp: 1734000000000,
      codes: [{ cis, found: true, valid: true, utilised: true, realizable: true, sold: sold.has(cis), isBlocked: false }] }) };
  };
  const { app } = createApp({ dbFile: ':memory:', log: { info() {}, error() {} }, fetchImpl });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, token, body) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  try {
    const admin = (await call('POST', '/api/auth/login', null, { pin: '1234' })).data.token;
    await call('PATCH', '/api/settings', admin, { marking_lm: '1', lm_password: 'pw' });
    await call('POST', '/api/shifts/open', admin, { cashStart: 0 });
    const water = (await call('POST', '/api/products', admin, { name: 'Вода', price: 6000, barcode: '4600439931256', marked: true })).data;
    const mark = '0104600439931256215ABCDEFGHIJKL93abcd';
    const sell = () => call('POST', '/api/orders', admin, { items: [{ productId: water.id, qty: 1, marks: [mark] }], payment: { method: 'cash' } });

    assert.equal((await sell()).status, 400); // tekshirilmagan
    assert.equal((await call('POST', '/api/marking/check', admin, { code: '0104600439931256215SOLDSOLDSOLD93abcd' })).status, 409); // sotilgan
    assert.equal((await call('POST', '/api/marking/check', admin, { code: 'abc' })).status, 400);
    const ok = await call('POST', '/api/marking/check', admin, { code: mark });
    assert.equal(ok.status, 200);
    assert.equal((await sell()).status, 201);
    const chk = await call('GET', '/api/devices/check', admin);
    assert.equal(chk.data.marking.off, undefined);
  } finally {
    server.close();
  }
});
