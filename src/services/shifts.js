// Kassa smenasi: ochish, X-hisobot (smena yopilmasdan oraliq hisobot), yopish + Z-hisobot.
// 54-FZ bo'yicha smena 24 soatdan oshmasligi kerak — kassa ekranida ogohlantirish chiqadi.
import { conflict } from '../errors.js';
import { now, tx } from '../sql.js';
import { kopecks, optionalText } from '../money.js';
import { badRequest } from '../errors.js';

const METHODS = ['cash', 'card', 'sbp', 'yandex'];
const MAX_SHIFT_HOURS = 24;

function emptyByMethod() {
  return Object.fromEntries(METHODS.map((m) => [m, 0]));
}

export function shiftSummary(db, shift) {
  // To'lovlar jadvalidan: musbat — sotuv, manfiy — qaytarish (aralash to'lov ham to'g'ri hisoblanadi)
  const rows = db.prepare(
    `SELECT method, SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END) AS sales,
            SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END) AS refunds
     FROM order_payments WHERE shift_id = ? GROUP BY method`,
  ).all(shift.id);
  const counts = db.prepare(
    `SELECT COUNT(DISTINCT CASE WHEN amount > 0 THEN order_id END) AS sales,
            COUNT(DISTINCT CASE WHEN amount < 0 THEN order_id END) AS refunds
     FROM order_payments WHERE shift_id = ?`,
  ).get(shift.id);
  const ops = db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN amount END), 0) AS cin,
            COALESCE(SUM(CASE WHEN kind = 'out' THEN amount END), 0) AS cout FROM cash_ops WHERE shift_id = ?`,
  ).get(shift.id);
  const disc = db.prepare(
    `SELECT COALESCE(SUM(discount_total), 0) AS d, COALESCE(SUM(bonus_used), 0) AS b FROM orders
     WHERE shift_id = ? AND payment_status IN ('paid','refunded')`,
  ).get(shift.id);
  const cancelled = db.prepare(
    "SELECT COUNT(*) AS c FROM orders WHERE shift_id = ? AND status = 'cancelled' AND payment_status = 'unpaid'",
  ).get(shift.id).c;

  const salesByMethod = emptyByMethod();
  const refundsByMethod = emptyByMethod();
  for (const r of rows) { salesByMethod[r.method] = r.sales; refundsByMethod[r.method] = r.refunds; }
  const salesTotal = Object.values(salesByMethod).reduce((a, b) => a + b, 0);
  const refundsTotal = Object.values(refundsByMethod).reduce((a, b) => a + b, 0);

  return {
    shiftId: shift.id,
    number: shift.number,
    openedAt: shift.opened_at,
    closedAt: shift.closed_at,
    cashStart: shift.cash_start,
    salesCount: counts.sales,
    salesTotal,
    salesByMethod,
    refundsCount: counts.refunds,
    refundsTotal,
    refundsByMethod,
    netTotal: salesTotal - refundsTotal,
    cashIn: ops.cin,
    cashOut: ops.cout,
    discounts: disc.d,
    bonusUsed: disc.b,
    cancelledCount: cancelled,
    // Kassa qutisidagi naqd pul
    cashInDrawer: shift.cash_start + salesByMethod.cash - refundsByMethod.cash + ops.cin - ops.cout,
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

  const innOf = (user) => db.prepare('SELECT inn FROM users WHERE id = ?').get(user.id)?.inn ?? null;

  return {
    current,
    currentView: () => view(current()),

    async open({ cashStart = 0 } = {}, user) {
      if (current()) throw conflict('Смена уже открыта');
      const start = kopecks(cashStart, 'наличные на начало смены');
      const fiscal = await ctx.adapters().fiscal.openShift({ cashier: user.name, inn: innOf(user) });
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
      const fiscal = await ctx.adapters().fiscal.xReport({ cashier: user.name, inn: innOf(user) });
      return { report: view(shift), fiscal };
    },

    async close(user) {
      const shift = current();
      if (!shift) throw conflict('Смена не открыта');
      // Avval registratorda Z-hisobot. U muvaffaqiyatsiz bo'lsa — smena dasturda ham ochiq qoladi.
      const fiscal = await ctx.adapters().fiscal.closeShift({ cashier: user.name, inn: innOf(user) });
      // Bank terminalida kunni yopish (сверка итогов). Xato bo'lsa smena baribir yopiladi, xato hisobotda ko'rinadi.
      let terminal = null;
      const t = ctx.adapters().terminal;
      if (t.closeDay) {
        try {
          terminal = await t.closeDay();
          if (terminal?.slip && ctx.settings().print_slip === '1') await ctx.adapters().fiscal.printText?.(terminal.slip.split(/\r?\n/)).catch(() => {});
        } catch (e) { terminal = { ok: false, error: e.message }; }
      }
      const closedAt = now();
      const report = { ...shiftSummary(db, { ...shift, closed_at: closedAt }), closedBy: user.name, fiscal, terminal };
      db.prepare('UPDATE shifts SET closed_at = ?, closed_by = ?, z_report = ? WHERE id = ?')
        .run(closedAt, user.id, JSON.stringify(report), shift.id);
      ctx.bus.emit('shift', { open: false, number: shift.number });
      return { report };
    },

    // Kassaga pul kiritish (размен) yoki olish (inkassatsiya)
    async cashOp({ kind, amount, comment } = {}, user) {
      const shift = current();
      if (!shift) throw conflict('Смена не открыта');
      if (!['in', 'out'].includes(kind)) throw badRequest('Внесение или изъятие?');
      const sum = kopecks(amount, 'сумма', { allowZero: false });
      if (kind === 'out' && sum > shiftSummary(db, shift).cashInDrawer) throw badRequest('В кассе нет столько наличных');
      let fiscal;
      try {
        fiscal = await ctx.adapters().fiscal[kind === 'in' ? 'cashIn' : 'cashOut']({ amount: sum, cashier: user.name, inn: innOf(user) });
      } catch (err) {
        throw conflict('Касса (ФР) не приняла операцию: ' + err.message);
      }
      db.prepare('INSERT INTO cash_ops (shift_id, kind, amount, comment, user_id, fiscal, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(shift.id, kind, sum, optionalText(comment), user.id, JSON.stringify(fiscal), now());
      return { ok: true, shift: view(current()) };
    },

    cashOps(shiftId) {
      return db.prepare(
        `SELECT c.*, u.name AS user FROM cash_ops c LEFT JOIN users u ON u.id = c.user_id WHERE c.shift_id = ? ORDER BY c.id`,
      ).all(shiftId).map((c) => ({ id: c.id, kind: c.kind, amount: c.amount, comment: c.comment, user: c.user, createdAt: c.created_at }));
    },

    list({ limit = 60 } = {}) {
      return db.prepare('SELECT * FROM shifts ORDER BY id DESC LIMIT ?').all(limit).map(view);
    },

    get(id) {
      return view(db.prepare('SELECT * FROM shifts WHERE id = ?').get(id));
    },
  };
}
