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

export function createReports(db) {
  function range(from, to, { perDay = false } = {}) {
    checkDate(from, 'с'); checkDate(to, 'по');
    if (from > to) throw badRequest('Дата «с» позже даты «по»');
    const day = 'substr(created_at, 1, 10)';
    const paid = `payment_status = 'paid' AND ${day} BETWEEN ? AND ?`;

    const totals = db.prepare(`SELECT COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS sum FROM orders WHERE ${paid}`).get(from, to);
    const byMethod = { cash: 0, card: 0, sbp: 0, yandex: 0 };
    for (const r of db.prepare(`SELECT payment_method AS m, SUM(total) AS s FROM orders WHERE ${paid} GROUP BY payment_method`).all(from, to)) {
      byMethod[r.m] = r.s;
    }
    const bySource = { pos: 0, yandex: 0 };
    for (const r of db.prepare(`SELECT source AS s, SUM(total) AS t FROM orders WHERE ${paid} GROUP BY source`).all(from, to)) {
      bySource[r.s] = r.t;
    }
    const refunds = db.prepare(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS sum FROM orders
       WHERE payment_status = 'refunded' AND substr(refunded_at, 1, 10) BETWEEN ? AND ?`,
    ).get(from, to);
    const products = db.prepare(
      `SELECT i.name, SUM(i.qty) AS qty, SUM(i.sum) AS sum FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE o.payment_status = 'paid' AND substr(o.created_at, 1, 10) BETWEEN ? AND ?
       GROUP BY i.name ORDER BY sum DESC`,
    ).all(from, to).map((r) => ({ name: r.name, qty: r.qty, sum: r.sum }));
    const byHour = db.prepare(
      `SELECT CAST(substr(created_at, 12, 2) AS INTEGER) AS hour, COUNT(*) AS cnt, SUM(total) AS sum
       FROM orders WHERE ${paid} GROUP BY hour ORDER BY hour`,
    ).all(from, to).map((r) => ({ hour: r.hour, count: r.cnt, sum: r.sum }));
    const exp = db.prepare('SELECT COALESCE(SUM(amount), 0) AS sum FROM expenses WHERE date BETWEEN ? AND ?').get(from, to).sum;
    const expByCategory = db.prepare(
      'SELECT category, SUM(amount) AS sum FROM expenses WHERE date BETWEEN ? AND ? GROUP BY category ORDER BY sum DESC',
    ).all(from, to).map((r) => ({ category: r.category, sum: r.sum }));

    const report = {
      from, to,
      revenue: totals.sum,
      ordersCount: totals.cnt,
      averageCheck: totals.cnt ? Math.round(totals.sum / totals.cnt) : 0,
      byMethod,
      bySource,
      refunds: { count: refunds.cnt, sum: refunds.sum },
      products,
      byHour,
      expenses: exp,
      expensesByCategory: expByCategory,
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

  return {
    daily: (date) => range(checkDate(date, 'день'), date),
    monthly(month) {
      if (typeof month !== 'string' || !MONTH_RE.test(month)) throw badRequest('Неверный месяц');
      return { month, ...range(`${month}-01`, lastDayOfMonth(month), { perDay: true }) };
    },
    range: (from, to) => range(from, to, { perDay: true }),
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
