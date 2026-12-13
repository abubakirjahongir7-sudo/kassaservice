// Kassa smenasi: ochish, X-hisobot (smena yopilmasdan oraliq hisobot), yopish + Z-hisobot.
// 54-FZ bo'yicha smena 24 soatdan oshmasligi kerak — kassa ekranida ogohlantirish chiqadi.
import { conflict } from '../errors.js';
import { now, tx } from '../sql.js';
import { kopecks } from '../money.js';

const METHODS = ['cash', 'card', 'sbp', 'yandex'];
const MAX_SHIFT_HOURS = 24;

function emptyByMethod() {
  return Object.fromEntries(METHODS.map((m) => [m, 0]));
}

export function shiftSummary(db, shift) {
  const sales = db.prepare(
    `SELECT payment_method AS method, COUNT(*) AS cnt, SUM(total) AS sum FROM orders
     WHERE shift_id = ? AND payment_status IN ('paid','refunded') GROUP BY payment_method`,
  ).all(shift.id);
  const refunds = db.prepare(
    `SELECT payment_method AS method, COUNT(*) AS cnt, SUM(total) AS sum FROM orders
     WHERE refund_shift_id = ? AND payment_status = 'refunded' GROUP BY payment_method`,
  ).all(shift.id);

  const salesByMethod = emptyByMethod();
  const refundsByMethod = emptyByMethod();
  let salesCount = 0;
  let refundsCount = 0;
  for (const r of sales) { salesByMethod[r.method] = r.sum; salesCount += r.cnt; }
  for (const r of refunds) { refundsByMethod[r.method] = r.sum; refundsCount += r.cnt; }
  const salesTotal = Object.values(salesByMethod).reduce((a, b) => a + b, 0);
  const refundsTotal = Object.values(refundsByMethod).reduce((a, b) => a + b, 0);

  return {
    shiftId: shift.id,
    number: shift.number,
    openedAt: shift.opened_at,
    closedAt: shift.closed_at,
    cashStart: shift.cash_start,
    salesCount,
    salesTotal,
    salesByMethod,
    refundsCount,
    refundsTotal,
    refundsByMethod,
    netTotal: salesTotal - refundsTotal,
    // Kassa qutisidagi naqd pul
    cashInDrawer: shift.cash_start + salesByMethod.cash - refundsByMethod.cash,
  };
}

export function createShifts(ctx) {
  const { db } = ctx;
  const userName = (id) => db.prepare('SELECT name FROM users WHERE id = ?').get(id)?.name;

  function current() {
    return db.prepare('SELECT * FROM shifts WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1').get() ?? null;
  }

  function view(shift) {
    if (!shift) return null;
    const hours = (Date.now() - new Date(shift.opened_at.replace(' ', 'T')).getTime()) / 3600000;
    return {
      ...shiftSummary(db, shift),
      openedBy: userName(shift.opened_by),
      closedBy: shift.closed_by ? userName(shift.closed_by) : null,
      overdue: !shift.closed_at && hours >= MAX_SHIFT_HOURS,
      zReport: shift.z_report ? JSON.parse(shift.z_report) : null,
    };
  }

  return {
    current,
    currentView: () => view(current()),

    async open({ cashStart = 0 } = {}, user) {
      if (current()) throw conflict('Смена уже открыта');
      const start = kopecks(cashStart, 'наличные на начало смены');
      const fiscal = await ctx.adapters().fiscal.openShift({ cashier: user.name });
      const shift = tx(db, () => {
        if (current()) throw conflict('Смена уже открыта');
        const number = (db.prepare('SELECT MAX(number) AS n FROM shifts').get().n ?? 0) + 1;
        const r = db.prepare('INSERT INTO shifts (number, opened_at, opened_by, cash_start) VALUES (?, ?, ?, ?)')
          .run(number, now(), user.id, start);
        return db.prepare('SELECT * FROM shifts WHERE id = ?').get(r.lastInsertRowid);
      });
      ctx.bus.emit('shift', { open: true, number: shift.number });
      return { shift: view(shift), fiscal };
    },

    async xReport(user) {
      const shift = current();
      if (!shift) throw conflict('Смена не открыта');
      const fiscal = await ctx.adapters().fiscal.xReport({ cashier: user.name });
      return { report: view(shift), fiscal };
    },

    async close(user) {
      const shift = current();
      if (!shift) throw conflict('Смена не открыта');
      // Avval registratorda Z-hisobot. U muvaffaqiyatsiz bo'lsa — smena dasturda ham ochiq qoladi.
      const fiscal = await ctx.adapters().fiscal.closeShift({ cashier: user.name });
      const closedAt = now();
      const report = { ...shiftSummary(db, { ...shift, closed_at: closedAt }), closedBy: user.name, fiscal };
      db.prepare('UPDATE shifts SET closed_at = ?, closed_by = ?, z_report = ? WHERE id = ?')
        .run(closedAt, user.id, JSON.stringify(report), shift.id);
      ctx.bus.emit('shift', { open: false, number: shift.number });
      return { report };
    },

    list({ limit = 60 } = {}) {
      return db.prepare('SELECT * FROM shifts ORDER BY id DESC LIMIT ?').all(limit).map(view);
    },

    get(id) {
      return view(db.prepare('SELECT * FROM shifts WHERE id = ?').get(id));
    },
  };
}
