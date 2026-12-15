// T-Bank (Тинькофф) internet-ekvayring API v2 orqali SBP (QR) to'lov.
// Kerak: T-Bank bilan ekvayring shartnomasi, SBP yoqilgan terminal: TerminalKey va Password (shaxsiy kabinetdan).
//   Init   → to'lov yaratish (PaymentId)
//   GetQr  → QR uchun havola (https://qr.nspk.ru/...)
//   GetState → holat (CONFIRMED — to'landi)
//   Cancel → bekor qilish / qaytarish
// Imzo (Token): so'rovning oddiy maydonlari + Password, kalit nomi bo'yicha saralanadi,
// qiymatlar ketma-ket qo'shiladi va SHA-256 (hex) olinadi.
// DIQQAT: haqiqiy terminalda hali sinalmagan. Birinchi to'lovni 1–10 ₽ bilan tekshiring.

export async function tbankToken(params, password) {
  const all = { ...params, Password: password };
  const str = Object.keys(all)
    .filter((k) => k !== 'Token' && all[k] !== undefined && all[k] !== null && typeof all[k] !== 'object')
    .sort()
    .map((k) => String(all[k]))
    .join('');
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const PAID = new Set(['CONFIRMED', 'AUTHORIZED']);
const FAILED = new Set(['REJECTED', 'CANCELED', 'DEADLINE_EXPIRED', 'AUTH_FAIL', 'REVERSED', 'REFUNDED', 'PARTIAL_REFUNDED']);

export function createTbankSbp({ terminalKey, password, url = 'https://securepay.tinkoff.ru/v2', fetchImpl = fetch } = {}) {
  async function call(method, params) {
    if (!terminalKey || !password) throw new Error('T-Bank: не указаны TerminalKey и пароль (Настройки → СБП)');
    const body = { TerminalKey: terminalKey, ...params };
    body.Token = await tbankToken(body, password);
    let res;
    try {
      res = await fetchImpl(`${url.replace(/\/$/, '')}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
    } catch (e) {
      throw new Error(`T-Bank: нет связи (${e.message}). Есть ли интернет?`);
    }
    const data = await res.json().catch(() => null);
    if (!data) throw new Error(`T-Bank: пустой ответ (HTTP ${res.status})`);
    if (!data.Success) {
      throw new Error(`T-Bank: ${data.Message || 'ошибка'}${data.Details ? ` (${data.Details})` : ''}, код ${data.ErrorCode}`);
    }
    return data;
  }

  return {
    name: 'tbank',
    title: 'T-Bank (СБП)',
    async create({ amount, description, orderId }) {
      const init = await call('Init', {
        Amount: amount,
        OrderId: orderId ?? `K${Date.now()}${Math.floor(Math.random() * 1000)}`,
        Description: String(description ?? 'Оплата заказа').slice(0, 140),
      });
      const qr = await call('GetQr', { PaymentId: String(init.PaymentId), DataType: 'PAYLOAD' });
      return { id: String(init.PaymentId), amount, qrPayload: qr.Data };
    },
    async status(id) {
      const st = await call('GetState', { PaymentId: String(id) });
      const status = PAID.has(st.Status) ? 'paid' : FAILED.has(st.Status) ? 'cancelled' : 'pending';
      return { id: String(id), status, amount: st.Amount != null ? Number(st.Amount) : undefined, bankStatus: st.Status };
    },
    async cancel(id) {
      try {
        const r = await call('Cancel', { PaymentId: String(id) });
        return { id: String(id), status: 'cancelled', bankStatus: r.Status };
      } catch (e) {
        return { id: String(id), status: 'error', error: e.message };
      }
    },
    async refund({ id, amount }) {
      try {
        const r = await call('Cancel', { PaymentId: String(id), Amount: amount });
        return { ok: true, id: String(id), amount, bankStatus: r.Status };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },
  };
}
