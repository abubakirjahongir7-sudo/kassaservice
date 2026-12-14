// Mijozlar (telefon raqami bo'yicha) va bonus tizimi.
import { badRequest, conflict, notFound } from '../errors.js';
import { normalizePhone, optionalText } from '../money.js';
import { now } from '../sql.js';

export function createCustomers(db) {
  const view = (c) => c && ({
    id: c.id, phone: c.phone, name: c.name, bonus: c.bonus, totalSpent: c.total_spent,
    visits: c.visits, comment: c.comment, createdAt: c.created_at,
  });
  function row(id) {
    const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    if (!c) throw notFound('Гость не найден');
    return c;
  }

  return {
    row,
    get(id) {
      const c = view(row(id));
      c.orders = db.prepare(
        `SELECT id, number, total, payment_status AS paymentStatus, created_at AS createdAt FROM orders
         WHERE customer_id = ? ORDER BY id DESC LIMIT 50`,
      ).all(id);
      c.bonusMoves = db.prepare('SELECT amount, comment, created_at AS createdAt, order_id AS orderId FROM bonus_moves WHERE customer_id = ? ORDER BY id DESC LIMIT 50').all(id);
      return c;
    },
    search(q = '') {
      const s = String(q).trim();
      if (!s) return db.prepare('SELECT * FROM customers ORDER BY total_spent DESC LIMIT 100').all().map(view);
      const digits = s.replace(/\D/g, '');
      return db.prepare(
        `SELECT * FROM customers WHERE (? <> '' AND phone LIKE ?) OR name LIKE ? ORDER BY visits DESC LIMIT 20`,
      ).all(digits, `%${digits}%`, `%${s}%`).map(view);
    },
    findByPhone(phone) {
      return view(db.prepare('SELECT * FROM customers WHERE phone = ?').get(normalizePhone(phone)));
    },
    create({ phone, name, comment }) {
      const p = normalizePhone(phone);
      if (db.prepare('SELECT id FROM customers WHERE phone = ?').get(p)) throw conflict('Гость с таким телефоном уже есть');
      const r = db.prepare('INSERT INTO customers (phone, name, comment, created_at) VALUES (?, ?, ?, ?)')
        .run(p, optionalText(name, 60), optionalText(comment), now());
      return view(row(r.lastInsertRowid));
    },
    // Sayt/yetkazib berish: telefon bo'yicha topadi yoki yaratadi.
    ensure(phone, name) {
      const p = normalizePhone(phone);
      const c = db.prepare('SELECT * FROM customers WHERE phone = ?').get(p);
      if (c) return c;
      const r = db.prepare('INSERT INTO customers (phone, name, created_at) VALUES (?, ?, ?)').run(p, optionalText(name, 60), now());
      return row(r.lastInsertRowid);
    },
    update(id, { name, phone, comment, bonusAdjust }) {
      const c = row(id);
      const p = phone !== undefined ? normalizePhone(phone) : c.phone;
      if (p !== c.phone && db.prepare('SELECT id FROM customers WHERE phone = ?').get(p)) throw conflict('Гость с таким телефоном уже есть');
      db.prepare('UPDATE customers SET name = ?, phone = ?, comment = ? WHERE id = ?').run(
        name !== undefined ? optionalText(name, 60) : c.name, p,
        comment !== undefined ? optionalText(comment) : c.comment, id,
      );
      if (bonusAdjust) {
        const n = Number(bonusAdjust);
        if (!Number.isInteger(n) || c.bonus + n < 0) throw badRequest('Неверная корректировка бонусов');
        this.addBonus(id, n, null, 'Корректировка администратором');
      }
      return view(row(id));
    },
    addBonus(customerId, amount, orderId, comment) {
      if (!amount) return;
      db.prepare('UPDATE customers SET bonus = bonus + ? WHERE id = ?').run(amount, customerId);
      db.prepare('INSERT INTO bonus_moves (customer_id, order_id, amount, comment, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(customerId, orderId, amount, comment, now());
    },
  };
}
