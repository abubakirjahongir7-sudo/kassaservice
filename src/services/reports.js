// Hisobotlar (kunlik, oylik, ixtiyoriy davr) va xarajatlar.
// Tushum = to'langan buyurtmalar (qaytarilganlari hisobga kirmaydi). Foyda = tushum - xarajatlar.
import { badRequest, notFound } from '../errors.js';
import { kopecks, requiredText } from '../money.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function checkDate(d, field) {
  if (typeof d !== 'string' || !DATE_RE.test(d)) throw badRequest(`Неверная дата: ${field}`);
  return d;
}

function lastDayOfMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
}

// ABC tahlil: tushumning 80% i — A, keyingi 15% — B, qolgani — C
function abc(products) {
  const total = products.reduce((a, p) => a + p.sum, 0) || 1;
  let acc = 0;
  return products.map((p) => {
    acc += p.sum;
    const share = acc / total;
    return { ...p, share: Math.round((p.sum / total) * 1000) / 10, abc: share <= 0.8 ? 'A' : share <= 0.95 ? 'B' : 'C' };
  });
}

export function createReports(db) {
  function range(from, to, { perDay = false } = {}) {
    checkDate(from, 'с'); checkDate(to, 'по');
    if (from > to) throw badRequest('Дата «с» позже даты «по»');
    const day = 'substr(paid_at, 1, 10)';
    const paid = `payment_status = 'paid' AND ${day} BETWEEN ? AND ?`;

    const totals = db.prepare(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS sum, COALESCE(SUM(discount_total), 0) AS disc,
              COALESCE(SUM(bonus_used), 0) AS bonus, COALESCE(SUM(delivery_fee), 0) AS delivery, COALESCE(SUM(guests), 0) AS guests
       FROM orders WHERE ${paid}`,
    ).get(from, to);
    const byMethod = { cash: 0, card: 0, sbp: 0, yandex: 0 };
    for (const r of db.prepare(
      `SELECT p.method AS m, SUM(p.amount) AS s FROM order_payments p JOIN orders o ON o.id = p.order_id
       WHERE p.amount > 0 AND o.payment_status = 'paid' AND substr(o.paid_at, 1, 10) BETWEEN ? AND ? GROUP BY p.method`,
    ).all(from, to)) byMethod[r.m] = r.s;
    const bySource = { pos: 0, yandex: 0, site: 0 };
    for (const r of db.prepare(`SELECT source AS s, SUM(total) AS t FROM orders WHERE ${paid} GROUP BY source`).all(from, to)) bySource[r.s] = r.t;
    const byType = { takeaway: 0, hall: 0, delivery: 0 };
    for (const r of db.prepare(`SELECT order_type AS s, SUM(total) AS t FROM orders WHERE ${paid} GROUP BY order_type`).all(from, to)) byType[r.s] = r.t;
    const byCashier = db.prepare(
      `SELECT COALESCE(u.name, 'Без кассира') AS name, COUNT(*) AS cnt, SUM(o.total) AS sum FROM orders o
       LEFT JOIN users u ON u.id = o.cashier_id WHERE o.payment_status = 'paid' AND substr(o.paid_at, 1, 10) BETWEEN ? AND ?
       GROUP BY o.cashier_id ORDER BY sum DESC`,
    ).all(from, to).map((r) => ({ name: r.name, count: r.cnt, sum: r.sum, average: Math.round(r.sum / r.cnt) }));
    const refunds = db.prepare(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS sum FROM orders
       WHERE payment_status = 'refunded' AND substr(refunded_at, 1, 10) BETWEEN ? AND ?`,
    ).get(from, to);
    const cancelled = db.prepare(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(subtotal), 0) AS sum FROM orders
       WHERE status = 'cancelled' AND payment_status = 'unpaid' AND substr(cancelled_at, 1, 10) BETWEEN ? AND ?`,
    ).get(from, to);
    // Taomlar: sotilgan soni, tushum (chegirma bilan), tannarx, marja
    const products = abc(db.prepare(
      `SELECT i.name, SUM(i.qty) AS qty, SUM(i.sum - i.discount) AS sum, SUM(i.cost * i.qty) AS cost
       FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE o.payment_status = 'paid' AND substr(o.paid_at, 1, 10) BETWEEN ? AND ?
       GROUP BY i.name ORDER BY sum DESC`,
    ).all(from, to).map((r) => ({
      name: r.name, qty: r.qty, sum: r.sum, cost: r.cost, margin: r.sum - r.cost,
      foodCost: r.sum ? Math.round((r.cost / r.sum) * 1000) / 10 : 0,
    })));
    const byHour = db.prepare(
      `SELECT CAST(substr(paid_at, 12, 2) AS INTEGER) AS hour, COUNT(*) AS cnt, SUM(total) AS sum
       FROM orders WHERE ${paid} GROUP BY hour ORDER BY hour`,
    ).all(from, to).map((r) => ({ hour: r.hour, count: r.cnt, sum: r.sum }));
    const exp = db.prepare('SELECT COALESCE(SUM(amount), 0) AS sum FROM expenses WHERE date BETWEEN ? AND ?').get(from, to).sum;
    const expByCategory = db.prepare(
      'SELECT category, SUM(amount) AS sum FROM expenses WHERE date BETWEEN ? AND ? GROUP BY category ORDER BY sum DESC',
    ).all(from, to).map((r) => ({ category: r.category, sum: r.sum }));
    const costTotal = products.reduce((a, p) => a + p.cost, 0);
    const writeoffs = -db.prepare(
      `SELECT COALESCE(SUM(qty * cost), 0) AS s FROM stock_moves
       WHERE kind IN ('writeoff','inventory') AND qty < 0 AND substr(created_at, 1, 10) BETWEEN ? AND ?`,
    ).get(from, to).s;

    const report = {
      from, to,
      revenue: totals.sum,
      ordersCount: totals.cnt,
      averageCheck: totals.cnt ? Math.round(totals.sum / totals.cnt) : 0,
      guests: totals.guests,
      discounts: totals.disc,
      bonusUsed: totals.bonus,
      deliveryFees: totals.delivery,
      byMethod,
      bySource,
      byType,
      byCashier,
      refunds: { count: refunds.cnt, sum: refunds.sum },
      cancelled: { count: cancelled.cnt, sum: cancelled.sum },
      products,
      byHour,
      costTotal,
      foodCost: totals.sum ? Math.round((costTotal / totals.sum) * 1000) / 10 : 0,
      writeoffs: Math.round(writeoffs),
      expenses: exp,
      expensesByCategory: expByCategory,
      // Foyda = tushum - tannarx (texkarta bo'lsa) - xarajatlar
      grossProfit: totals.sum - costTotal,
      profit: totals.sum - exp,
    };

    if (perDay) {
      const sales = new Map(db.prepare(
        `SELECT ${day} AS d, COUNT(*) AS cnt, SUM(total) AS sum FROM orders WHERE ${paid} GROUP BY d`,
      ).all(from, to).map((r) => [r.d, r]));
      const exps = new Map(db.prepare(
        'SELECT date AS d, SUM(amount) AS sum FROM expenses WHERE date BETWEEN ? AND ? GROUP BY date',
      ).all(from, to).map((r) => [r.d, r.sum]));
      report.days = [];
      for (let d = new Date(`${from}T12:00:00`); ; d.setDate(d.getDate() + 1)) {
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (key > to) break;
        const s = sales.get(key);
        const e = exps.get(key) ?? 0;
        report.days.push({ date: key, ordersCount: s?.cnt ?? 0, revenue: s?.sum ?? 0, expenses: e, profit: (s?.sum ?? 0) - e });
      }
    }
    return report;
  }

  // CSV (Excel'da ochiladi: ';' ajratuvchi, UTF-8 BOM)
  function csv(rows) {
    const cell = (v) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[";\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    };
    return '\uFEFF' + rows.map((r) => r.map(cell).join(';')).join('\r\n');
  }
  const rub = (k) => ((k ?? 0) / 100).toFixed(2).replace('.', ',');

  // Egasi uchun kun voqealari: bekor qilish, qaytarish, chegirma, kassadan pul olish, smena ochish/yopish
  function events(date) {
    checkDate(date, 'день');
    const out = [];
    const who = 'LEFT JOIN users u ON u.id = o.cashier_id';
    for (const r of db.prepare(
      `SELECT o.number, o.subtotal, o.cancelled_at AS at, o.cancel_reason AS reason, u.name AS user FROM orders o ${who}
       WHERE o.status = 'cancelled' AND substr(o.cancelled_at, 1, 10) = ?`,
    ).all(date)) out.push({ kind: 'cancel', at: r.at, number: r.number, amount: r.subtotal, reason: r.reason, user: r.user });
    for (const r of db.prepare(
      `SELECT o.number, o.total, o.refunded_at AS at, o.refund_reason AS reason, u.name AS user FROM orders o ${who}
       WHERE o.payment_status = 'refunded' AND substr(o.refunded_at, 1, 10) = ?`,
    ).all(date)) out.push({ kind: 'refund', at: r.at, number: r.number, amount: r.total, reason: r.reason, user: r.user });
    for (const r of db.prepare(
      `SELECT o.number, o.discount_total, o.discount_name, o.paid_at AS at, u.name AS user FROM orders o ${who}
       WHERE o.payment_status IN ('paid','refunded') AND o.discount_total > 0 AND substr(o.paid_at, 1, 10) = ?`,
    ).all(date)) out.push({ kind: 'discount', at: r.at, number: r.number, amount: r.discount_total, reason: r.discount_name, user: r.user });
    for (const r of db.prepare(
      `SELECT c.kind, c.amount, c.comment, c.created_at AS at, u.name AS user FROM cash_ops c LEFT JOIN users u ON u.id = c.user_id
       WHERE substr(c.created_at, 1, 10) = ?`,
    ).all(date)) out.push({ kind: r.kind === 'out' ? 'cash_out' : 'cash_in', at: r.at, amount: r.amount, reason: r.comment, user: r.user });
    for (const r of db.prepare(
      `SELECT s.number, s.opened_at, s.closed_at, uo.name AS opener, uc.name AS closer FROM shifts s
       LEFT JOIN users uo ON uo.id = s.opened_by LEFT JOIN users uc ON uc.id = s.closed_by
       WHERE substr(s.opened_at, 1, 10) = ? OR substr(s.closed_at, 1, 10) = ?`,
    ).all(date, date)) {
      if (r.opened_at.startsWith(date)) out.push({ kind: 'shift_open', at: r.opened_at, number: r.number, user: r.opener });
      if (r.closed_at?.startsWith(date)) out.push({ kind: 'shift_close', at: r.closed_at, number: r.number, user: r.closer });
    }
    return out.sort((a, b) => (a.at < b.at ? 1 : -1));
  }

  return {
    events,
    daily: (date) => range(checkDate(date, 'день'), date),
    monthly(month) {
      if (typeof month !== 'string' || !MONTH_RE.test(month)) throw badRequest('Неверный месяц');
      return { month, ...range(`${month}-01`, lastDayOfMonth(month), { perDay: true }) };
    },
    range: (from, to) => range(from, to, { perDay: true }),

    exportCsv(kind, from, to) {
      checkDate(from, 'с'); checkDate(to, 'по');
      if (kind === 'products') {
        const r = range(from, to);
        return csv([['Блюдо', 'Кол-во', 'Выручка, ₽', 'Себестоимость, ₽', 'Маржа, ₽', 'Фудкост, %', 'ABC'],
          ...r.products.map((p) => [p.name, p.qty, rub(p.sum), rub(p.cost), rub(p.margin), String(p.foodCost).replace('.', ','), p.abc])]);
      }
      if (kind === 'days') {
        const r = range(from, to, { perDay: true });
        return csv([['Дата', 'Заказов', 'Выручка, ₽', 'Расходы, ₽', 'Прибыль, ₽'],
          ...r.days.map((d) => [d.date, d.ordersCount, rub(d.revenue), rub(d.expenses), rub(d.profit)])]);
      }
      if (kind === 'orders') {
        const rows = db.prepare(
          `SELECT o.*, u.name AS cashier FROM orders o LEFT JOIN users u ON u.id = o.cashier_id
           WHERE substr(o.created_at, 1, 10) BETWEEN ? AND ? ORDER BY o.id`,
        ).all(from, to);
        return csv([['Дата', '№', 'Источник', 'Тип', 'Статус', 'Оплата', 'Способ', 'Сумма без скидки, ₽', 'Скидка, ₽', 'Бонусы, ₽', 'Итого, ₽', 'Кассир', 'Причина отмены/возврата'],
          ...rows.map((o) => [o.created_at, o.number, o.source, o.order_type, o.status, o.payment_status, o.payment_method ?? '',
            rub(o.subtotal), rub(o.discount_total), rub(o.bonus_used), rub(o.total), o.cashier ?? '', o.cancel_reason ?? o.refund_reason ?? ''])]);
      }
      throw badRequest('Неизвестный отчёт');
    },
  };
}

export function createExpenses(db) {
  const view = (e) => ({ id: e.id, date: e.date, category: e.category, amount: e.amount, comment: e.comment });
  function fields(body, prev = {}) {
    return {
      date: body.date !== undefined ? checkDate(body.date, 'дата') : prev.date,
      category: body.category !== undefined ? requiredText(body.category, 'статья расхода', 60) : prev.category,
      amount: body.amount !== undefined ? kopecks(body.amount, 'сумма', { allowZero: false }) : prev.amount,
      comment: body.comment !== undefined ? (String(body.comment).trim().slice(0, 300) || null) : prev.comment ?? null,
    };
  }
  const one = (id) => {
    const e = db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
    if (!e) throw notFound('Расход не найден');
    return e;
  };

  return {
    list({ from, to } = {}) {
      if (from) checkDate(from, 'с');
      if (to) checkDate(to, 'по');
      return db.prepare(
        'SELECT * FROM expenses WHERE date >= ? AND date <= ? ORDER BY date DESC, id DESC',
      ).all(from ?? '0000-01-01', to ?? '9999-12-31').map(view);
    },
    categories() {
      return db.prepare('SELECT DISTINCT category FROM expenses ORDER BY category').all().map((r) => r.category);
    },
    create(body) {
      const f = fields(body);
      if (!f.date || !f.category || !f.amount) throw badRequest('Заполните дату, статью и сумму');
      const r = db.prepare('INSERT INTO expenses (date, category, amount, comment) VALUES (?, ?, ?, ?)')
        .run(f.date, f.category, f.amount, f.comment);
      return view(one(r.lastInsertRowid));
    },
    update(id, body) {
      const f = fields(body, one(id));
      db.prepare('UPDATE expenses SET date = ?, category = ?, amount = ?, comment = ? WHERE id = ?')
        .run(f.date, f.category, f.amount, f.comment, id);
      return view(one(id));
    },
    remove(id) {
      one(id);
      db.prepare('DELETE FROM expenses WHERE id = ?').run(id);
    },
  };
}
