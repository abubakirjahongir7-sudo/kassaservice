// ATOL fiskal registratori, "ATOL Web Server" (ATOL Driver v10) orqali.
// Noutbukka ATOL drayveri o'rnatiladi, u http://127.0.0.1:16732 da JSON-topshiriqlarni qabul qiladi.
// Topshiriqlar formati (sell, sellReturn, sellCorrection, nonFiscal, beginMarkingCodeValidation ...)
// ATOL Driver v10 JSON hujjati bo'yicha. Haqiqiy qurilmada birinchi marta test rejimida tekshiring.
import { randomUUID } from 'node:crypto';
import { permitIndustryInfo } from '../marking/lm-chz.js';

const rub = (kopecks) => Math.round(kopecks) / 100;
const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Chegirmali qatorda narx × soni = summa bo'lishi shart. Bo'linmasa — qator ikkiga ajratiladi
// (masalan 3 ta jami 1000 kop: 2 × 333 + 1 × 334).
export function splitLine(it) {
  if (it.qty <= 1 || it.sum % it.qty === 0) return [{ ...it, unit: it.sum / it.qty }];
  const unit = Math.floor(it.sum / it.qty);
  const rest = it.sum - unit * (it.qty - 1);
  return [{ ...it, qty: it.qty - 1, sum: unit * (it.qty - 1), unit }, { ...it, qty: 1, sum: rest, unit: rest }];
}

export function createAtolFiscal({
  url = 'http://127.0.0.1:16732',
  taxationType = 'usnIncome',
  paymentObject = 'commodity',
  timeoutMs = 30000,
  pollMs = 500,
  fetchImpl = fetch,
} = {}) {
  async function run(task, { raw = false } = {}) {
    const uuid = randomUUID();
    const res = await fetchImpl(`${url}/api/v2/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uuid, request: [task] }),
    });
    if (!res.ok) throw new Error(`ATOL: не удалось отправить задание (HTTP ${res.status})`);

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await sleep(pollMs);
      const st = await fetchImpl(`${url}/api/v2/requests/${uuid}`);
      if (!st.ok) continue;
      const body = await st.json();
      const r = body.results?.[0];
      if (!r || r.status === 'wait' || r.status === 'inProgress') continue;
      if (r.status === 'ready') {
        if (raw) return r.result ?? {};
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

  // Kassir (chekda "Кассир" rekviziti). INN bo'lsa — u ham.
  const operator = (cashier, inn) => {
    if (!cashier) return undefined;
    return inn ? { name: cashier, vatin: inn } : { name: cashier };
  };

  // Честный знак kodini tekshirish (ФФД 1.2): boshlash → tayyor bo'lguncha kutish → qabul qilish.
  async function validateMark(code, status) {
    const params = { imcType: 'auto', imc: b64(code), itemEstimatedStatus: status, imcModeProcessing: 0 };
    try {
      await run({ type: 'beginMarkingCodeValidation', params }, { raw: true });
    } catch (e) {
      if (!/уже запущена/i.test(e.message)) throw e;
      await run({ type: 'cancelMarkingCodeValidation' }, { raw: true }).catch(() => {});
      await run({ type: 'beginMarkingCodeValidation', params }, { raw: true });
    }
    const deadline = Date.now() + 60000;
    for (;;) {
      const st = await run({ type: 'getMarkingCodeValidationStatus' }, { raw: true });
      if (st.ready) {
        if (st.driverError?.code) throw new Error(`Маркировка: ошибка проверки (код ${st.driverError.code})`);
        break;
      }
      if (Date.now() > deadline) {
        await run({ type: 'cancelMarkingCodeValidation' }, { raw: true }).catch(() => {});
        throw new Error('Маркировка: нет ответа от Честного знака (таймаут)');
      }
      await sleep(1000);
    }
    const acc = await run({ type: 'acceptMarkingCode' }, { raw: true });
    return { ...params, ...(acc.itemInfoCheckResult ? { itemInfoCheckResult: acc.itemInfoCheckResult } : {}) };
  }

  async function positions(items, type, markingCheck, permits = null) {
    const out = [];
    const status = type === 'sellReturn' ? 'itemPieceReturn' : 'itemPieceSold';
    for (const it of items) {
      const base = {
        type: 'position',
        name: it.name.slice(0, 128),
        tax: { type: it.vat || 'none' },
        paymentMethod: 'fullPayment',
        paymentObject: it.service ? 'service' : paymentObject,
        measurementUnit: 'piece',
      };
      if (it.marks?.length) {
        // Markirovkali tovar: har bir dona — alohida pozitsiya, o'z kodi bilan.
        const unit = splitLine(it);
        let k = 0;
        for (const part of unit) {
          for (let i = 0; i < part.qty; i++) {
            const code = it.marks[k++];
            const imcParams = markingCheck
              ? await validateMark(code, status)
              : { imcType: 'auto', imc: b64(code), itemEstimatedStatus: status, imcModeProcessing: 0 };
            const pos = { ...base, price: rub(part.unit), quantity: 1, amount: rub(part.unit), imcParams };
            const industry = permitIndustryInfo(permits?.[code]);
            if (industry) pos.industryInfo = [industry];
            out.push(pos);
          }
        }
        continue;
      }
      for (const part of splitLine(it)) {
        out.push({ ...base, price: rub(part.unit), quantity: part.qty, amount: rub(part.sum) });
      }
    }
    return out;
  }

  const textLines = (lines) => lines.map((l) => (typeof l === 'string' ? { type: 'text', text: l } : { type: 'text', ...l }));

  return {
    name: 'atol',
    title: 'АТОЛ (ATOL Web Server)',
    async status() {
      const res = await fetchImpl(`${url}/api/v2/deviceStatus`).catch(() => null);
      if (!res?.ok) return { ok: false, error: 'ATOL Web Server не отвечает. Запущен ли драйвер АТОЛ?' };
      const raw = await res.json().catch(() => null);
      let shift = null;
      try { shift = (await run({ type: 'getShiftStatus' }, { raw: true })).shiftStatus ?? null; } catch { /* */ }
      return { ok: true, raw, shift };
    },
    openShift: ({ cashier, inn } = {}) => run({ type: 'openShift', operator: operator(cashier, inn) }),
    closeShift: ({ cashier, inn } = {}) => run({ type: 'closeShift', operator: operator(cashier, inn) }),
    xReport: ({ cashier, inn } = {}) => run({ type: 'reportX', operator: operator(cashier, inn) }),
    cashIn: ({ amount, cashier, inn } = {}) => run({ type: 'cashIn', cashSum: rub(amount), operator: operator(cashier, inn) }),
    cashOut: ({ amount, cashier, inn } = {}) => run({ type: 'cashOut', cashSum: rub(amount), operator: operator(cashier, inn) }),

    async receipt({ type, items, payments, total, cashier, inn, clientContact, markingCheck = true, permits = null }) {
      const task = {
        type, // 'sell' (sotuv) yoki 'sellReturn' (qaytarish)
        taxationType,
        operator: operator(cashier, inn),
        items: await positions(items, type, markingCheck, permits),
        payments: payments.map((p) => ({ type: p.type, sum: rub(p.sum) })),
        total: rub(total),
      };
      if (clientContact) task.clientInfo = { emailOrPhone: clientContact };
      return run(task);
    },

    // Chek korreksiyasi (ФФД 1.05+): xato chiqmagan sotuvni keyin rasmiylashtirish.
    correction({ kind = 'sellCorrection', correctionType = 'self', baseDate, baseNumber, items, payments, total, cashier, inn }) {
      return run({
        type: kind,
        taxationType,
        correctionType, // self — o'zi; instruction — soliq ko'rsatmasi bilan
        correctionBaseDate: baseDate, // YYYY.MM.DD
        correctionBaseNumber: baseNumber || undefined,
        operator: operator(cashier, inn),
        items: items.map((it) => ({
          type: 'position', name: it.name, price: rub(it.sum / it.qty), quantity: it.qty, amount: rub(it.sum),
          tax: { type: it.vat || 'none' }, paymentMethod: 'fullPayment', paymentObject,
        })),
        payments: payments.map((p) => ({ type: p.type, sum: rub(p.sum) })),
        total: rub(total),
      });
    },

    // Fiskal bo'lmagan chop etish: пречек, bank slipi
    async printText(lines) {
      await run({ type: 'nonFiscal', items: textLines(lines) }, { raw: true });
      return { ok: true };
    },
  };
}
