// ATOL fiskal registratori, "ATOL Web Server" (ATOL Driver v10) orqali.
// Noutbukka ATOL drayveri o'rnatiladi, u http://127.0.0.1:16732 da JSON-topshiriqlarni qabul qiladi.
// DIQQAT: bu qism haqiqiy qurilmada hali sinovdan o'tmagan. Birinchi ulashda test rejimida tekshiring.
import { randomUUID } from 'node:crypto';

const rub = (kopecks) => Math.round(kopecks) / 100;

export function createAtolFiscal({
  url = 'http://127.0.0.1:16732',
  taxationType = 'usnIncome',
  paymentObject = 'commodity',
  timeoutMs = 30000,
  fetchImpl = fetch,
} = {}) {
  async function run(task) {
    const uuid = randomUUID();
    const res = await fetchImpl(`${url}/api/v2/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uuid, request: [task] }),
    });
    if (!res.ok) throw new Error(`ATOL: не удалось отправить задание (HTTP ${res.status})`);

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 500));
      const st = await fetchImpl(`${url}/api/v2/requests/${uuid}`);
      if (!st.ok) continue;
      const body = await st.json();
      const r = body.results?.[0];
      if (!r || r.status === 'wait' || r.status === 'inProgress') continue;
      if (r.status === 'ready') {
        const fp = r.result?.fiscalParams ?? {};
        return {
          ok: true,
          fiscalDocumentNumber: fp.fiscalDocumentNumber,
          fiscalDocumentSign: fp.fiscalDocumentSign,
          shiftNumber: fp.shiftNumber,
          raw: r.result ?? null,
        };
      }
      throw new Error(`ATOL: ${r.errorDescription || r.status} (код ${r.errorCode ?? '?'})`);
    }
    throw new Error('ATOL: нет ответа от кассы (таймаут)');
  }

  const operator = (cashier) => (cashier ? { name: cashier } : undefined);

  return {
    name: 'atol',
    title: 'АТОЛ (ATOL Web Server)',
    async status() {
      const res = await fetchImpl(`${url}/api/v2/deviceStatus`).catch(() => null);
      return { ok: Boolean(res?.ok), raw: res?.ok ? await res.json() : null };
    },
    openShift: ({ cashier } = {}) => run({ type: 'openShift', operator: operator(cashier) }),
    closeShift: ({ cashier } = {}) => run({ type: 'closeShift', operator: operator(cashier) }),
    xReport: ({ cashier } = {}) => run({ type: 'reportX', operator: operator(cashier) }),
    cashIn: ({ amount, cashier } = {}) => run({ type: 'cashIn', cashSum: rub(amount), operator: operator(cashier) }),
    cashOut: ({ amount, cashier } = {}) => run({ type: 'cashOut', cashSum: rub(amount), operator: operator(cashier) }),
    receipt({ type, items, payments, total, cashier }) {
      return run({
        type, // 'sell' (sotuv) yoki 'sellReturn' (qaytarish)
        taxationType,
        operator: operator(cashier),
        items: items.map((it) => ({
          type: 'position',
          name: it.name,
          // Chegirma bo'lsa narx chegirma bilan (amount = qator jami)
          price: rub(Math.round(it.sum / it.qty)),
          quantity: it.qty,
          amount: rub(it.sum),
          tax: { type: it.vat || 'none' },
          paymentMethod: 'fullPayment',
          paymentObject: it.service ? 'service' : paymentObject,
        })),
        payments: payments.map((p) => ({ type: p.type, sum: rub(p.sum) })),
        total: rub(total),
      });
    },
  };
}
