// SBP (Система быстрых платежей) — QR orqali to'lov.
// Hozir faqat SINOV rejimi: QR kod chiqadi, to'lov bir necha soniyadan keyin "o'tdi" bo'ladi.
// tbank — T-Bank internet-ekvayring orqali haqiqiy SBP (tbank.js).
import { randomUUID } from 'node:crypto';
import { createTbankSbp } from './tbank.js';

function createMockSbp({ autoPayMs = 5000 } = {}) {
  const payments = new Map();
  return {
    name: 'mock',
    title: 'Тестовый СБП',
    async create({ amount, description }) {
      const id = `SBP-${randomUUID().slice(0, 8)}`;
      payments.set(id, { id, amount, status: 'pending', createdAt: Date.now() });
      return {
        id,
        amount,
        // Haqiqiy bankda bu yerda https://qr.nspk.ru/... havolasi bo'ladi.
        qrPayload: `https://qr.nspk.ru/TEST?id=${id}&sum=${amount}&purpose=${encodeURIComponent(description ?? '')}`,
      };
    },
    async status(id) {
      const p = payments.get(id);
      if (!p) return { id, status: 'not_found' };
      if (p.status === 'pending' && autoPayMs >= 0 && Date.now() - p.createdAt >= autoPayMs) {
        p.status = 'paid';
      }
      return { id, status: p.status, amount: p.amount };
    },
    async cancel(id) {
      const p = payments.get(id);
      if (p && p.status === 'pending') p.status = 'cancelled';
      return { id, status: p?.status ?? 'not_found' };
    },
    async refund({ id, amount }) {
      return { ok: true, mock: true, id, amount };
    },
    // faqat sinov uchun: to'lovni darhol "o'tdi" qilish
    simulatePaid(id) {
      const p = payments.get(id);
      if (p) p.status = 'paid';
    },
  };
}

export function createSbp(settings, opts = {}) {
  if (settings.sbp_driver === 'tbank') {
    return createTbankSbp({
      terminalKey: settings.tbank_terminal_key, password: settings.tbank_password, url: settings.tbank_url,
      fetchImpl: opts.fetchImpl,
    });
  }
  return createMockSbp(opts);
}
