// Uskuna va bank adapterlari: haqiqiy qurilmasiz, soxta (mock) javoblar bilan tekshiriladi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tbankToken, createTbankSbp } from '../src/adapters/sbp/tbank.js';
import { createSberUpos, parseUposResult, decodeUpos } from '../src/adapters/terminal/sber-upos.js';
import { createAtolFiscal, splitLine } from '../src/adapters/fiscal/atol.js';
import { normalizeMark, fixLayout, looksLikeMark } from '../public/js/marking.js';

test('T-Bank: Token imzosi hujjatdagi misolga mos', async () => {
  // T-Bank API hujjatidagi misol (Init)
  const t = await tbankToken({
    TerminalKey: 'MerchantTerminalKey', Amount: 19200, OrderId: '21090', Description: 'Подарочная карта на 1000 рублей',
    DATA: { Phone: '+71234567890' }, Receipt: { Items: [] },
  }, 'usaf8fw8fsw21g');
  assert.equal(t, '0024a00af7c350a3a67ca168ce06502aa72772456662e38696d48b56ee9c97d9');
});

test('T-Bank: QR yaratish, holat, qaytarish', async () => {
  const calls = [];
  const fetchImpl = async (url, { body }) => {
    const b = JSON.parse(body);
    const method = url.split('/').pop();
    calls.push({ method, b });
    assert.equal(b.Token, await tbankToken(b, 'secret'));
    const out = {
      Init: { Success: true, PaymentId: 777, Status: 'NEW' },
      GetQr: { Success: true, Data: 'https://qr.nspk.ru/AS1000' },
      GetState: { Success: true, Status: 'CONFIRMED', Amount: 15000 },
      Cancel: { Success: true, Status: 'REFUNDED' },
    }[method];
    return { status: 200, json: async () => out };
  };
  const sbp = createTbankSbp({ terminalKey: 'TK', password: 'secret', fetchImpl });
  const p = await sbp.create({ amount: 15000, description: 'Заказ 5' });
  assert.deepEqual(p, { id: '777', amount: 15000, qrPayload: 'https://qr.nspk.ru/AS1000' });
  assert.equal(calls[0].b.Amount, 15000);
  assert.equal(calls[1].b.DataType, 'PAYLOAD');
  assert.equal((await sbp.status('777')).status, 'paid');
  const r = await sbp.refund({ id: '777', amount: 15000 });
  assert.equal(r.ok, true);
  assert.equal(calls.at(-1).b.Amount, 15000);

  const bad = createTbankSbp({ terminalKey: 'TK', password: 'x', fetchImpl: async () => ({ status: 200, json: async () => ({ Success: false, ErrorCode: '204', Message: 'Неверный токен' }) }) });
  await assert.rejects(bad.create({ amount: 100 }), /Неверный токен/);
});

test('Sber UPOS: to\'lov, xato, javobni o\'qish', async () => {
  const files = new Map();
  const fsImpl = {
    rm: async (f) => { files.delete(f); },
    readFile: async (f) => { if (!files.has(f)) throw Object.assign(new Error('no'), { code: 'ENOENT' }); return files.get(f); },
  };
  let lastArgs;
  const runImpl = async (exe, args) => {
    lastArgs = args;
    if (args[0] === '1') {
      files.set('/upos/e', Buffer.from('0,Одобрено\n4276********1234\n12/28\n123456\n\n\n\n00012345\n\n421012345678\n'));
      files.set('/upos/p', Buffer.from('СБЕРБАНК\nОПЛАТА 150.00\n'));
    } else files.set('/upos/e', Buffer.from('4134,Отказ\n'));
  };
  const t = createSberUpos({ dir: '/upos', runImpl, fsImpl });
  const ok = await t.pay({ amount: 15000 });
  assert.deepEqual(lastArgs, ['1', '15000']);
  assert.equal(ok.ok, true);
  assert.equal(ok.ref, '421012345678');
  assert.equal(ok.authCode, '123456');
  assert.match(ok.slip, /ОПЛАТА 150.00/);
  const no = await t.refund({ amount: 100 });
  assert.equal(no.ok, false);
  assert.equal(no.code, 4134);

  assert.equal(parseUposResult('abc').ok, false);
  // KOI8-R kodlangan "Одобрено"
  const koi = Uint8Array.from([0xef, 0xc4, 0xcf, 0xc2, 0xd2, 0xc5, 0xce, 0xcf]);
  assert.equal(decodeUpos(koi), 'Одобрено');
});

test('Честный знак: kodni tozalash (GS, ruscha klaviatura)', () => {
  const plain = '0104600439931256215ABCDEFGHIJKL93abcd';
  assert.equal(normalizeMark(plain), '0104600439931256215ABCDEFGHIJKL\x1d93abcd');
  assert.equal(normalizeMark(']d2' + plain), normalizeMark(plain));
  assert.equal(fixLayout('ФИС'), 'ABC');
  assert.equal(normalizeMark('0104600439931256215ФИСВУАПРШОЛД93фисв'), '0104600439931256215ABCDEFGHIJKL\x1d93abcd');
  assert.equal(normalizeMark('4600439931256'), null);
  assert.equal(looksLikeMark('4600439931256'), false);
  assert.equal(looksLikeMark(plain), true);
});

test('ATOL: chegirmali qator bo\'linadi, markirovka tekshiriladi, chek yuboriladi', async () => {
  assert.deepEqual(splitLine({ qty: 3, sum: 1000 }).map((l) => [l.qty, l.sum, l.unit]), [[2, 666, 333], [1, 334, 334]]);
  assert.deepEqual(splitLine({ qty: 2, sum: 1000 }).map((l) => [l.qty, l.unit]), [[2, 500]]);

  const tasks = new Map();
  const sent = [];
  const fetchImpl = async (url, opts = {}) => {
    if (opts.method === 'POST') {
      const { uuid, request } = JSON.parse(opts.body);
      sent.push(request[0]);
      tasks.set(uuid, request[0]);
      return { ok: true, status: 201 };
    }
    const task = tasks.get(url.split('/').pop());
    const result = {
      beginMarkingCodeValidation: {},
      getMarkingCodeValidationStatus: { ready: true, onlineValidation: { itemInfoCheckResult: { imcCheckFlag: true, imcCheckResult: true } } },
      acceptMarkingCode: { itemInfoCheckResult: { imcCheckFlag: true, imcCheckResult: true, imcStatusInfo: true, imcEstimatedStatusCorrect: true, ecrStandAloneFlag: false } },
      sell: { fiscalParams: { fiscalDocumentNumber: 42, fiscalDocumentSign: '123', shiftNumber: 3 } },
    }[task.type] ?? {};
    return { ok: true, json: async () => ({ results: [{ status: 'ready', result }] }) };
  };
  const atol = createAtolFiscal({ fetchImpl, pollMs: 1 });
  const mark = normalizeMark('0104600439931256215ABCDEFGHIJKL93abcd');
  const r = await atol.receipt({
    type: 'sell',
    items: [{ name: 'Шаверма', qty: 3, sum: 1000, vat: 'none' }, { name: 'Вода', qty: 1, sum: 6000, vat: 'vat20', marks: [mark] }],
    payments: [{ type: 'cash', sum: 7000 }], total: 7000, cashier: 'Анна', inn: '500100732259', clientContact: '+79001234567',
  });
  assert.equal(r.ok, true);
  assert.equal(r.fiscalDocumentNumber, 42);
  const sell = sent.find((t) => t.type === 'sell');
  assert.equal(sell.operator.vatin, '500100732259');
  assert.equal(sell.clientInfo.emailOrPhone, '+79001234567');
  const positions = sell.items.filter((i) => i.type === 'position');
  assert.equal(positions.length, 3); // 2+1 shaverma, 1 suv
  for (const p of positions) assert.equal(Math.round(p.price * p.quantity * 100), Math.round(p.amount * 100));
  const water = positions.find((p) => p.name === 'Вода');
  assert.equal(water.imcParams.imc, Buffer.from(mark).toString('base64'));
  assert.equal(water.imcParams.itemEstimatedStatus, 'itemPieceSold');
  assert.ok(water.imcParams.itemInfoCheckResult);
  assert.ok(sent.findIndex((t) => t.type === 'acceptMarkingCode') < sent.findIndex((t) => t.type === 'sell'));
});

test('ЛМ ЧЗ: javobni baholash va chekka teg 1265', async () => {
  const { permitVerdict, createLmChz, permitIndustryInfo } = await import('../src/adapters/marking/lm-chz.js');
  const good = { code: 0, reqId: 'abc-123&x', reqTimestamp: 1734000000000, codes: [{ cis: 'x', found: true, valid: true, utilised: true, realizable: true, sold: false, isBlocked: false }] };
  assert.deepEqual(permitVerdict(good), { ok: true, reqId: 'abc-123', reqTimestamp: 1734000000000 });
  assert.match(permitVerdict({ ...good, codes: [{ ...good.codes[0], sold: true }] }).error, /уже продан/);
  assert.match(permitVerdict({ ...good, codes: [{ ...good.codes[0], expireDate: '2020-01-01T00:00:00Z' }] }).error, /срок годности/);
  assert.equal(permitVerdict({ code: 5, description: 'Нет синхронизации' }).error, 'Нет синхронизации');
  assert.deepEqual(permitIndustryInfo({ reqId: 'abc-123', reqTimestamp: 1734000000000 }),
    { fois: '030', date: '21.11.2023', number: '1944', industryAttribute: 'UUID=abc-123&Time=1734000000000' });

  let seen;
  const lm = createLmChz({ url: 'http://lm:5995', login: 'admin', password: 'pw', fetchImpl: async (url, opts) => { seen = { url, opts }; return { status: 200, json: async () => good }; } });
  assert.equal((await lm.check('01046004399312562151\x1d93ab')).ok, true);
  assert.equal(seen.url, 'http://lm:5995/api/v1/cis/outCheck?cis=01046004399312562151%1D93ab');
  assert.equal(seen.opts.headers.Authorization, `Basic ${btoa('admin:pw')}`);
  const down = createLmChz({ fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  await assert.rejects(down.check('x'), /ЛМ ЧЗ недоступен/);
});
