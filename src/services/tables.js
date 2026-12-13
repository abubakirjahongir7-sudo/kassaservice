// Zallar va stollar. Kassada stol bandligi ko'rinadi (ochiq, to'lanmagan buyurtma bor).
import { badRequest, notFound } from '../errors.js';
import { requiredText } from '../money.js';

export function createTables(db) {
  const hall = (id) => {
    const h = db.prepare('SELECT * FROM halls WHERE id = ?').get(id);
    if (!h) throw notFound('Зал не найден');
    return h;
  };
  const table = (id) => {
    const t = db.prepare('SELECT * FROM tables WHERE id = ?').get(id);
    if (!t) throw notFound('Стол не найден');
    return t;
  };
  const int = (v, def, field) => {
    if (v === undefined || v === null || v === '') return def;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 999) throw badRequest(`Неверное значение: ${field}`);
    return n;
  };

  return {
    table,
    // Zallar, stollar va har bir stoldagi ochiq buyurtmalar
    list({ all = false } = {}) {
      const open = db.prepare(
        `SELECT id, table_id, number, total, subtotal, guests, created_at FROM orders
         WHERE table_id IS NOT NULL AND payment_status = 'unpaid' AND status <> 'cancelled'`,
      ).all();
      const tables = db.prepare(`SELECT * FROM tables ${all ? '' : 'WHERE active = 1'} ORDER BY sort, id`).all();
      return db.prepare('SELECT * FROM halls ORDER BY sort, id').all().map((h) => ({
        id: h.id, name: h.name, sort: h.sort,
        tables: tables.filter((t) => t.hall_id === h.id).map((t) => {
          const orders = open.filter((o) => o.table_id === t.id);
          return {
            id: t.id, name: t.name, seats: t.seats, sort: t.sort, active: Boolean(t.active),
            busy: orders.length > 0,
            orders: orders.map((o) => ({ id: o.id, number: o.number, total: o.subtotal, guests: o.guests, createdAt: o.created_at })),
          };
        }),
      }));
    },
    createHall({ name, sort }) {
      const r = db.prepare('INSERT INTO halls (name, sort) VALUES (?, ?)').run(requiredText(name, 'название', 60), int(sort, 0, 'порядок'));
      return { id: Number(r.lastInsertRowid) };
    },
    updateHall(id, { name, sort }) {
      const h = hall(id);
      db.prepare('UPDATE halls SET name = ?, sort = ? WHERE id = ?')
        .run(name !== undefined ? requiredText(name, 'название', 60) : h.name, int(sort, h.sort, 'порядок'), id);
      return { id };
    },
    deleteHall(id) {
      hall(id);
      const busy = db.prepare(
        `SELECT COUNT(*) AS c FROM orders o JOIN tables t ON t.id = o.table_id
         WHERE t.hall_id = ? AND o.payment_status = 'unpaid' AND o.status <> 'cancelled'`,
      ).get(id).c;
      if (busy) throw badRequest('В зале есть открытые заказы');
      db.prepare('UPDATE orders SET table_id = NULL WHERE table_id IN (SELECT id FROM tables WHERE hall_id = ?)').run(id);
      db.prepare('DELETE FROM halls WHERE id = ?').run(id);
    },
    createTable({ hallId, name, seats, sort }) {
      hall(Number(hallId));
      const r = db.prepare('INSERT INTO tables (hall_id, name, seats, sort) VALUES (?, ?, ?, ?)')
        .run(Number(hallId), requiredText(name, 'название', 30), int(seats, 4, 'мест'), int(sort, 0, 'порядок'));
      return { id: Number(r.lastInsertRowid) };
    },
    updateTable(id, { name, seats, sort, active, hallId }) {
      const t = table(id);
      if (hallId !== undefined) hall(Number(hallId));
      db.prepare('UPDATE tables SET name = ?, seats = ?, sort = ?, active = ?, hall_id = ? WHERE id = ?').run(
        name !== undefined ? requiredText(name, 'название', 30) : t.name, int(seats, t.seats, 'мест'),
        int(sort, t.sort, 'порядок'), active !== undefined ? (active ? 1 : 0) : t.active,
        hallId !== undefined ? Number(hallId) : t.hall_id, id,
      );
      return { id };
    },
    deleteTable(id) {
      table(id);
      const busy = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE table_id = ? AND payment_status = 'unpaid' AND status <> 'cancelled'").get(id).c;
      if (busy) throw badRequest('За столом открыт заказ');
      db.prepare('UPDATE orders SET table_id = NULL WHERE table_id = ?').run(id);
      db.prepare('DELETE FROM tables WHERE id = ?').run(id);
    },
  };
}
