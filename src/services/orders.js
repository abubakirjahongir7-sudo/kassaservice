// Buyurtmalar: kassada sotish (to'lov + chek), Yandex buyurtmalari, oshxona holatlari, qaytarish.
import { AppError, badRequest, conflict, notFound } from '../errors.js';
import { now, tx } from '../sql.js';
import { kopecks, positiveInt } from '../money.js';

const KITCHEN_STATUSES = ['new', 'cooking', 'ready', 'done'];
const PAYMENT_METHODS = ['cash', 'card', 'sbp'];

// Chekdagi to'lov turi: naqd yoki elektron (karta va QR — ikkalasi ham "electronically").
const fiscalPaymentType = (method) => (method === 'cash' ? 'cash' : 'electronically');

function paymentError(message) {
  return new AppError(402, message);
}

export function createOrders(ctx) {
  const { db, bus } = ctx;

  function row(id) {
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    if (!o) throw notFound('Заказ не найден');
    return o;
  }

  function view(o) {
    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(o.id);
    return {
      id: o.id,
      number: o.number,
      shiftId: o.shift_id,
      source: o.source,
      externalId: o.external_id,
      status: o.status,
      paymentStatus: o.payment_status,
      paymentMethod: o.payment_method,
      total: o.total,
      cashReceived: o.cash_received,
      change: o.change_given,
      paymentRef: o.payment_ref,
      fiscal: o.fiscal ? JSON.parse(o.fiscal) : null,
      refundFiscal: o.refund_fiscal ? JSON.parse(o.refund_fiscal) : null,
      comment: o.comment,
      cashier: o.cashier_id ? db.prepare('SELECT name FROM users WHERE id = ?').get(o.cashier_id)?.name : null,
      createdAt: o.created_at,
      paidAt: o.paid_at,
      readyAt: o.ready_at,
      refundedAt: o.refunded_at,
      items: items.map((i) => ({ id: i.id, productId: i.product_id, name: i.name, price: i.price, qty: i.qty, sum: i.sum, vat: i.vat })),
    };
  }

  const get = (id) => view(row(id));

  function openShift() {
    return db.prepare('SELECT * FROM shifts WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1').get() ?? null;
  }

  function nextNumber(createdAt) {
    const day = createdAt.slice(0, 10);
    return (db.prepare('SELECT MAX(number) AS n FROM orders WHERE substr(created_at, 1, 10) = ?').get(day).n ?? 0) + 1;
  }

  // Savatdagi narsalarni bazadagi haqiqiy narxlar bo'yicha hisoblash (brauzer narxiga ishonilmaydi).
  function buildLines(items) {
    if (!Array.isArray(items) || items.length === 0) throw badRequest('Корзина пуста');
    const merged = new Map();
    for (const it of items) {
      const productId = positiveInt(it?.productId, 'блюдо');
      const qty = positiveInt(it?.qty, 'количество');
      if (qty > 999) throw badRequest('Слишком большое количество');
      merged.set(productId, (merged.get(productId) ?? 0) + qty);
    }
    const lines = [];
    for (const [productId, qty] of merged) {
      const p = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(productId);
      if (!p) throw badRequest('Блюдо не найдено или снято с продажи');
      lines.push({ productId, name: p.name, price: p.price, qty, sum: p.price * qty, vat: p.vat });
    }
    return lines;
  }

  function insertOrder(fields, lines) {
    return tx(db, () => {
      const createdAt = now();
      const r = db.prepare(
        `INSERT INTO orders (number, shift_id, source, external_id, status, payment_status, payment_method,
           total, cash_received, change_given, payment_ref, comment, cashier_id, created_at, paid_at)
         VALUES (?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        nextNumber(createdAt), fields.shiftId ?? null, fields.source, fields.externalId ?? null,
        fields.paymentStatus, fields.paymentMethod ?? null, fields.total,
        fields.cashReceived ?? null, fields.change ?? null, fields.paymentRef ?? null,
        fields.comment ?? null, fields.cashierId ?? null, createdAt,
        fields.paymentStatus === 'paid' ? createdAt : null,
      );
      const ins = db.prepare(
        'INSERT INTO order_items (order_id, product_id, name, price, qty, sum, vat) VALUES (?, ?, ?, ?, ?, ?, ?)',
      );
      for (const l of lines) ins.run(r.lastInsertRowid, l.productId ?? null, l.name, l.price, l.qty, l.sum, l.vat ?? 'none');
      return r.lastInsertRowid;
    });
  }

  async function printReceipt(orderId, type, user) {
    const o = row(orderId);
    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
    let result;
    try {
      result = await ctx.adapters().fiscal.receipt({
        type,
        items,
        payments: [{ type: fiscalPaymentType(o.payment_method), sum: o.total }],
        total: o.total,
        cashier: user?.name,
      });
    } catch (err) {
      result = { ok: false, error: err.message };
    }
    const col = type === 'sellReturn' ? 'refund_fiscal' : 'fiscal';
    db.prepare(`UPDATE orders SET ${col} = ? WHERE id = ?`).run(JSON.stringify(result), orderId);
    return result;
  }

  return {
    get,

    // Kassada sotish: to'lov olinadi -> buyurtma saqlanadi -> chek -> oshxonaga.
    async createPos({ items, payment, comment }, user) {
      const shift = openShift();
      if (!shift) throw conflict('Откройте смену, чтобы продавать');
      const lines = buildLines(items);
      const total = lines.reduce((a, l) => a + l.sum, 0);
      if (total <= 0) throw badRequest('Сумма заказа должна быть больше нуля');

      const method = payment?.method;
      if (!PAYMENT_METHODS.includes(method)) throw badRequest('Выберите способ оплаты');
      const adapters = ctx.adapters();
      const fields = {
        shiftId: shift.id, source: 'pos', paymentStatus: 'paid', paymentMethod: method, total,
        cashierId: user.id, comment: typeof comment === 'string' ? comment.trim().slice(0, 300) || null : null,
      };

      if (method === 'cash') {
        const received = payment.cashReceived == null ? total : kopecks(payment.cashReceived, 'получено наличными');
        if (received < total) throw badRequest('Получено меньше суммы заказа');
        fields.cashReceived = received;
        fields.change = received - total;
      } else if (method === 'card') {
        const res = await adapters.terminal.pay({ amount: total, confirmed: Boolean(payment.terminalConfirmed) });
        if (!res.ok) throw paymentError(res.error || 'Оплата картой не прошла');
        fields.paymentRef = res.ref ?? null;
      } else if (method === 'sbp') {
        const id = payment.sbpPaymentId;
        if (typeof id !== 'string' || !id) throw badRequest('Нет оплаты по QR');
        const st = await adapters.sbp.status(id);
        if (st.status !== 'paid') throw paymentError('Оплата по QR ещё не поступила');
        if (st.amount !== total) throw paymentError('Сумма оплаты по QR не совпадает с заказом');
        const used = db.prepare("SELECT id FROM orders WHERE payment_method = 'sbp' AND payment_ref = ?").get(id);
        if (used) throw conflict('Эта оплата уже использована');
        fields.paymentRef = id;
      }

      const id = insertOrder(fields, lines);
      const fiscal = await printReceipt(id, 'sell', user);
      const order = get(id);
      bus.emit('order', order);
      return { order, fiscal };
    },

    // Chek chiqmay qolgan bo'lsa (printer o'chiq, qog'oz tugagan) — qayta chiqarish.
    async retryFiscal(id, user) {
      const o = row(id);
      if (o.payment_status !== 'paid') throw conflict('Заказ не оплачен или уже возвращён');
      if (o.fiscal && JSON.parse(o.fiscal).ok) throw conflict('Чек уже напечатан');
      const fiscal = await printReceipt(id, 'sell', user);
      return { order: get(id), fiscal };
    },

    // Qaytarish: pul qaytariladi, qaytarish cheki chiqadi, buyurtma bekor qilinadi.
    async refund(id, { terminalConfirmed } = {}, user) {
      const o = row(id);
      if (o.source !== 'pos') throw conflict('Заказы Яндекса возвращаются через Яндекс');
      if (o.payment_status !== 'paid') throw conflict('Заказ не оплачен или уже возвращён');
      const shift = openShift();
      if (!shift) throw conflict('Откройте смену, чтобы сделать возврат');
      const adapters = ctx.adapters();

      if (o.payment_method === 'card') {
        const res = await adapters.terminal.refund({ amount: o.total, ref: o.payment_ref, confirmed: Boolean(terminalConfirmed) });
        if (!res.ok) throw paymentError(res.error || 'Возврат на карту не прошёл');
      } else if (o.payment_method === 'sbp') {
        const res = await adapters.sbp.refund({ id: o.payment_ref, amount: o.total });
        if (!res.ok) throw paymentError(res.error || 'Возврат по СБП не прошёл');
      }

      db.prepare(
        `UPDATE orders SET payment_status = 'refunded', status = 'cancelled', refunded_at = ?, refund_shift_id = ?
         WHERE id = ?`,
      ).run(now(), shift.id, id);

      // Asl chek chiqqan bo'lsagina qaytarish cheki kerak.
      const hadReceipt = o.fiscal && JSON.parse(o.fiscal).ok;
      const fiscal = hadReceipt ? await printReceipt(id, 'sellReturn', user) : null;
      const order = get(id);
      bus.emit('order', order);
      return { order, fiscal };
    },

    // Tashqi (Yandex) buyurtma. Bir xil buyurtma ikki marta kelsa — ikkinchisi e'tiborsiz qoldiriladi.
    async createExternal(source, data) {
      if (!data.externalId) throw badRequest('Нет номера заказа');
      const existing = db.prepare('SELECT id FROM orders WHERE source = ? AND external_id = ?').get(source, data.externalId);
      if (existing) return { order: get(existing.id), duplicate: true };

      if (!Array.isArray(data.items) || data.items.length === 0) throw badRequest('В заказе нет позиций');
      const lines = data.items.map((it) => {
        const name = String(it.name ?? '').trim();
        if (!name) throw badRequest('Позиция без названия');
        const price = kopecks(it.price, 'цена позиции');
        const qty = positiveInt(it.qty, 'количество');
        const p = db.prepare('SELECT id, vat FROM products WHERE name = ? LIMIT 1').get(name);
        return { productId: p?.id ?? null, name, price, qty, sum: price * qty, vat: p?.vat ?? 'none' };
      });
      const total = lines.reduce((a, l) => a + l.sum, 0);
      const shift = openShift();
      const id = insertOrder({
        shiftId: shift?.id, source, externalId: data.externalId, paymentStatus: 'paid',
        paymentMethod: 'yandex', total, comment: data.comment ? String(data.comment).slice(0, 300) : null,
      }, lines);

      if (ctx.settings().yandex_fiscalize === '1' && shift) await printReceipt(id, 'sell', null);
      const order = get(id);
      bus.emit('order', order);
      return { order, duplicate: false };
    },

    // Oshxona: faol buyurtmalar (yangi, tayyorlanmoqda, tayyor).
    kitchen() {
      return db.prepare(
        `SELECT * FROM orders WHERE status IN ('new','cooking','ready')
         AND created_at >= datetime('now','localtime','-1 day') ORDER BY id`,
      ).all().map(view);
    },

    async setStatus(id, status) {
      if (!KITCHEN_STATUSES.includes(status)) throw badRequest('Неверный статус');
      const o = row(id);
      if (o.status === 'cancelled') throw conflict('Заказ отменён');
      db.prepare('UPDATE orders SET status = ?, ready_at = CASE WHEN ? = \'ready\' THEN ? ELSE ready_at END WHERE id = ?')
        .run(status, status, now(), id);
      const order = get(id);
      bus.emit('order', order);
      if (o.source === 'yandex') {
        await ctx.adapters().yandex.notifyStatus(db.prepare('SELECT * FROM orders WHERE id = ?').get(id)).catch(() => {});
      }
      return order;
    },

    list({ from, to, source, status, limit = 200 } = {}) {
      const where = [];
      const args = [];
      if (from) { where.push('substr(created_at, 1, 10) >= ?'); args.push(from); }
      if (to) { where.push('substr(created_at, 1, 10) <= ?'); args.push(to); }
      if (source) { where.push('source = ?'); args.push(source); }
      if (status) { where.push('status = ?'); args.push(status); }
      const sql = `SELECT * FROM orders ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`;
      return db.prepare(sql).all(...args, Math.min(Number(limit) || 200, 1000)).map(view);
    },
  };
}
