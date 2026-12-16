// Buyurtmalar: kassada sotish, ochiq (stol) buyurtmalar, aralash to'lov, chegirma va bonuslar,
// Yandex va sayt buyurtmalari, oshxona holatlari, yetkazib berish, bekor qilish va qaytarish.
import { AppError, badRequest, conflict, notFound } from '../errors.js';
import { normalizeMark, markGtin, gtinMatches } from '../../public/js/marking.js';
import { now, tx } from '../sql.js';
import { kopecks, optionalText, positiveInt } from '../money.js';
import { discountAmount } from './discounts.js';

const KITCHEN_STATUSES = ['new', 'cooking', 'ready', 'done'];
const PAYMENT_METHODS = ['cash', 'card', 'sbp'];
const ORDER_TYPES = ['takeaway', 'hall', 'delivery'];
const DELIVERY_STATUSES = ['waiting', 'on_way', 'delivered'];

// Chekdagi to'lov turi: naqd yoki elektron (karta, QR, agregator — "electronically").
const fiscalPaymentType = (method) => (method === 'cash' ? 'cash' : 'electronically');
const paymentError = (message) => new AppError(402, message);

// Честный знак kodi (DataMatrix): qoidalar kassa ekrani bilan umumiy (public/js/marking.js)
export { normalizeMark, markGtin };

// Elektron chek uchun: telefon (+7XXXXXXXXXX) yoki email
function receiptContact(v) {
  const raw = String(v ?? '').trim();
  if (!raw) return null;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw) && raw.length <= 100) return raw.toLowerCase();
  const d = raw.replace(/\D/g, '');
  const phone = d.length === 10 ? '7' + d : d.length === 11 && /^[78]/.test(d) ? '7' + d.slice(1) : null;
  if (!phone) throw badRequest('Чек: укажите телефон или email');
  return '+' + phone;
}

export function createOrders(ctx, { customers, discounts, stock }) {
  const { db, bus } = ctx;
  const settings = () => ctx.settings();

  function row(id) {
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    if (!o) throw notFound('Заказ не найден');
    return o;
  }
  const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').get(id)?.name ?? null : null);

  function view(o) {
    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(o.id);
    const payments = db.prepare('SELECT method, amount, ref, slip, created_at FROM order_payments WHERE order_id = ? ORDER BY id').all(o.id);
    const table = o.table_id ? db.prepare('SELECT t.name, h.name AS hall FROM tables t JOIN halls h ON h.id = t.hall_id WHERE t.id = ?').get(o.table_id) : null;
    const c = o.customer_id ? db.prepare('SELECT id, name, phone, bonus FROM customers WHERE id = ?').get(o.customer_id) : null;
    return {
      id: o.id,
      number: o.number,
      shiftId: o.shift_id,
      source: o.source,
      externalId: o.external_id,
      orderType: o.order_type,
      tableId: o.table_id,
      tableName: table ? `${table.hall} · ${table.name}` : null,
      guests: o.guests,
      status: o.status,
      paymentStatus: o.payment_status,
      paymentMethod: o.payment_method,
      subtotal: o.subtotal,
      discountName: o.discount_name,
      discountTotal: o.discount_total,
      bonusUsed: o.bonus_used,
      bonusEarned: o.bonus_earned,
      deliveryFee: o.delivery_fee,
      total: o.total,
      cashReceived: o.cash_received,
      change: o.change_given,
      paymentRef: o.payment_ref,
      payments: payments.map((p) => ({ method: p.method, amount: p.amount, ref: p.ref, slip: p.slip, at: p.created_at })),
      fiscal: o.fiscal ? JSON.parse(o.fiscal) : null,
      refundFiscal: o.refund_fiscal ? JSON.parse(o.refund_fiscal) : null,
      comment: o.comment,
      customer: c ? { id: c.id, name: c.name, phone: c.phone, bonus: c.bonus } : null,
      clientName: o.client_name,
      clientPhone: o.client_phone,
      deliveryAddress: o.delivery_address,
      deliveryStatus: o.delivery_status,
      courierId: o.courier_id,
      courier: userName(o.courier_id),
      cancelReason: o.cancel_reason,
      refundReason: o.refund_reason,
      cashier: userName(o.cashier_id),
      cashierId: o.cashier_id,
      createdAt: o.created_at,
      paidAt: o.paid_at,
      readyAt: o.ready_at,
      cancelledAt: o.cancelled_at,
      refundedAt: o.refunded_at,
      items: items.map((i) => ({
        id: i.id, productId: i.product_id, name: i.name, price: i.price, qty: i.qty, sum: i.sum,
        discount: i.discount, vat: i.vat, modifiers: i.modifiers ? JSON.parse(i.modifiers) : [],
        comment: i.comment, station: i.station, cookMinutes: i.cook_minutes, cost: i.cost, addedAt: i.added_at,
        marks: i.marks ? JSON.parse(i.marks) : [],
      })),
      receiptContact: o.receipt_contact,
      extStatus: o.ext_status,
    };
  }

  const get = (id) => view(row(id));

  function openShift() {
    return db.prepare('SELECT * FROM shifts WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1').get() ?? null;
  }
  function requireShift() {
    const s = openShift();
    if (!s) throw conflict('Откройте смену');
    return s;
  }

  function nextNumber(createdAt) {
    const day = createdAt.slice(0, 10);
    return (db.prepare('SELECT MAX(number) AS n FROM orders WHERE substr(created_at, 1, 10) = ?').get(day).n ?? 0) + 1;
  }

  // Kod allaqachon sotilganmi (qaytarilmagan, bekor qilinmagan buyurtmada)
  function markSold(code) {
    return Boolean(db.prepare(
      `SELECT 1 FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE i.marks LIKE ? ESCAPE '!' AND o.status <> 'cancelled' AND o.payment_status <> 'refunded' LIMIT 1`,
    ).get(`%${JSON.stringify(code).replace(/[!%_]/g, (c) => '!' + c)}%`));
  }

  // Savatdagi narsalarni bazadagi haqiqiy narxlar bo'yicha hisoblash (brauzer narxiga ishonilmaydi).
  // Bir xil taom + bir xil modifikatorlar + bir xil izoh — bitta qatorga birlashadi.
  // Разрешительный режим: kod yaqinda (1 soat ichida) ЛМ ЧЗ'da tekshirilgan bo'lishi kerak
  function requirePermit(code, name) {
    if (settings().marking_lm !== '1') return;
    const p = db.prepare('SELECT created_at FROM mark_permits WHERE code = ?').get(code);
    if (!p || Date.now() - Date.parse(p.created_at.replace(' ', 'T')) > 3600000) {
      throw badRequest(`«${name}»: код не проверен в Честном знаке — отсканируйте его заново`);
    }
  }

  function buildLines(items, { permit = false } = {}) {
    if (!Array.isArray(items) || items.length === 0) throw badRequest('Корзина пуста');
    const merged = new Map();
    const seenMarks = new Set();
    for (const it of items) {
      const productId = positiveInt(it?.productId, 'блюдо');
      const qty = positiveInt(it?.qty, 'количество');
      if (qty > 999) throw badRequest('Слишком большое количество');
      const p = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(productId);
      if (!p) throw badRequest('Блюдо не найдено или снято с продажи');
      if (p.stop) throw badRequest(`«${p.name}» в стоп-листе`);

      // Modifikatorlar: faqat shu taomga biriktirilgan guruhlardan, min/max tekshiriladi
      const groupIds = db.prepare('SELECT group_id FROM product_modifier_groups WHERE product_id = ?').all(productId).map((r) => r.group_id);
      const chosen = new Map();
      for (const m of Array.isArray(it.modifiers) ? it.modifiers : []) {
        const mid = positiveInt(m?.id ?? m, 'модификатор');
        const mq = m?.qty === undefined ? 1 : positiveInt(m.qty, 'количество модификатора');
        chosen.set(mid, (chosen.get(mid) ?? 0) + mq);
      }
      const mods = [];
      for (const [mid, mq] of chosen) {
        const m = db.prepare('SELECT m.*, g.name AS gname FROM modifiers m JOIN modifier_groups g ON g.id = m.group_id WHERE m.id = ? AND m.active = 1').get(mid);
        if (!m || !groupIds.includes(m.group_id)) throw badRequest('Модификатор не подходит к блюду');
        mods.push({ id: m.id, name: m.name, price: m.price, qty: mq, groupId: m.group_id });
      }
      for (const gid of groupIds) {
        const g = db.prepare('SELECT * FROM modifier_groups WHERE id = ?').get(gid);
        const count = mods.filter((m) => m.groupId === gid).reduce((a, m) => a + m.qty, 0);
        if (count < g.min_qty) throw badRequest(`«${p.name}»: выберите «${g.name}»`);
        if (count > g.max_qty) throw badRequest(`«${p.name}»: в «${g.name}» можно не больше ${g.max_qty}`);
      }
      mods.sort((a, b) => a.id - b.id);
      const comment = optionalText(it.comment, 120);
      // Markirovkali tovar: har bir donaga skanerlangan kod
      let marks = null;
      if (p.marked) {
        const list = Array.isArray(it.marks) ? it.marks.map(normalizeMark) : [];
        if (list.length !== qty || list.some((c) => !c)) throw badRequest(`«${p.name}»: отсканируйте код маркировки на каждой единице`);
        for (const c of list) {
          if (!gtinMatches(p.barcode, c)) {
            throw badRequest(`Код маркировки не от товара «${p.name}»`);
          }
          if (seenMarks.has(c)) throw badRequest('Этот код маркировки уже в чеке');
          seenMarks.add(c);
          if (markSold(c)) throw badRequest('Этот код маркировки уже продан');
          if (permit) requirePermit(c, p.name);
        }
        marks = list;
      }
      const key = `${productId}|${mods.map((m) => `${m.id}x${m.qty}`).join(',')}|${comment ?? ''}|${marks ? marks.join(',') : ''}`;
      const price = p.price + mods.reduce((a, m) => a + m.price * m.qty, 0);
      const prev = merged.get(key);
      if (prev) { prev.qty += qty; prev.sum = prev.price * prev.qty; continue; }
      merged.set(key, {
        productId, name: p.name, price, qty, sum: price * qty, vat: p.vat, comment, marks,
        modifiers: mods.map(({ id, name, price: mp, qty: q }) => ({ id, name, price: mp, qty: q })),
        station: p.station, cookMinutes: p.cook_minutes, cost: stock.unitCost(productId, mods),
      });
    }
    return [...merged.values()];
  }

  // Narxni hisoblash: chegirma (promokod > qo'lda > avtomatik), bonus, yetkazib berish.
  function quote(lines, { discountId, promoCode, customerId, bonusUse, deliveryFee = 0 } = {}, { canDiscount = true } = {}) {
    const subtotal = lines.reduce((a, l) => a + l.sum, 0);
    let discount = null;
    if (promoCode) {
      discount = discounts.byPromo(promoCode);
    } else if (discountId) {
      if (!canDiscount) throw new AppError(403, 'Нет права давать скидку', { code: 'need_permission', perm: 'discount' });
      discount = discounts.row(Number(discountId));
      if (!discount.active || discount.mode === 'promo') throw badRequest('Скидка недоступна');
    } else {
      let best = 0;
      for (const d of discounts.autoNow()) {
        const a = discountAmount(d, subtotal);
        if (a > best) { best = a; discount = d; }
      }
    }
    const discountTotal = discount ? discountAmount(discount, subtotal) : 0;
    if (discount && discountTotal === 0 && (promoCode || discountId)) {
      throw badRequest(`Скидка «${discount.name}» действует от суммы ${(discount.min_total / 100).toFixed(0)} ₽`);
    }
    const afterDiscount = subtotal - discountTotal;

    let customer = null;
    let bonusUsed = 0;
    let bonusMax = 0;
    if (customerId) {
      customer = customers.row(Number(customerId));
      bonusMax = Math.min(customer.bonus, Math.floor((afterDiscount * Number(settings().bonus_max_percent)) / 100));
      if (bonusUse) {
        const want = kopecks(bonusUse, 'бонусы');
        if (want > bonusMax) throw badRequest(`Можно списать не больше ${Math.floor(bonusMax / 100)} бонусов`);
        bonusUsed = want;
      }
    }
    const total = afterDiscount - bonusUsed + deliveryFee;
    const bonusEarned = customer ? Math.floor(((afterDiscount - bonusUsed) * Number(settings().bonus_percent)) / 100) : 0;
    return {
      subtotal,
      discount: discount ? { id: discount.id, name: discount.name, amount: discountTotal } : null,
      discountTotal,
      bonusUsed,
      bonusMax,
      bonusEarned,
      deliveryFee,
      total,
      customer: customer ? { id: customer.id, name: customer.name, phone: customer.phone, bonus: customer.bonus } : null,
    };
  }

  // Chegirmani qatorlarga taqsimlash (chekda har bir pozitsiya narxi chegirma bilan chiqadi)
  function allocate(lines, reduce) {
    const subtotal = lines.reduce((a, l) => a + l.sum, 0);
    let left = reduce;
    lines.forEach((l, i) => {
      const part = i === lines.length - 1 ? left : Math.min(left, Math.round((reduce * l.sum) / (subtotal || 1)));
      l.discount = Math.min(part, l.sum);
      left -= l.discount;
    });
    return lines;
  }

  // To'lovlarni tekshirish va bajarish. payments: [{ method, amount, cashReceived, terminalConfirmed, sbpPaymentId }]
  async function takePayments(payment, payments, total) {
    let list = Array.isArray(payments) && payments.length ? payments : payment ? [payment] : null;
    if (!list) throw badRequest('Выберите способ оплаты');
    if (list.length === 1 && list[0].amount == null) list = [{ ...list[0], amount: total }];
    if (list.length > 4) throw badRequest('Слишком много частей оплаты');
    const out = [];
    let cashCount = 0;
    for (const p of list) {
      if (!PAYMENT_METHODS.includes(p?.method)) throw badRequest('Выберите способ оплаты');
      const amount = kopecks(p.amount, 'сумма оплаты', { allowZero: false });
      const r = { method: p.method, amount, ref: null };
      if (p.method === 'cash') {
        cashCount += 1;
        const received = p.cashReceived == null ? amount : kopecks(p.cashReceived, 'получено наличными');
        if (received < amount) throw badRequest('Получено меньше суммы');
        r.cashReceived = received;
        r.change = received - amount;
      }
      out.push({ ...r, src: p });
    }
    if (cashCount > 1) throw badRequest('Наличные — одной частью');
    if (out.filter((p) => p.method === 'card').length > 1) throw badRequest('Карта — одной частью');
    const sum = out.reduce((a, p) => a + p.amount, 0);
    if (sum !== total) throw badRequest(`Сумма оплаты ${(sum / 100).toFixed(2)} ₽ не равна сумме заказа ${(total / 100).toFixed(2)} ₽`);

    const adapters = ctx.adapters();
    // Avval QR tekshiriladi (pul yechilmaydi), keyin karta (pul yechiladi) — karta oxirida.
    for (const p of out.filter((x) => x.method === 'sbp')) {
      const id = p.src.sbpPaymentId;
      if (typeof id !== 'string' || !id) throw badRequest('Нет оплаты по QR');
      const st = await adapters.sbp.status(id);
      if (st.status !== 'paid') throw paymentError('Оплата по QR ещё не поступила');
      if (st.amount !== p.amount) throw paymentError('Сумма оплаты по QR не совпадает');
      if (db.prepare("SELECT id FROM order_payments WHERE method = 'sbp' AND ref = ?").get(id)) throw conflict('Эта оплата уже использована');
      p.ref = id;
    }
    for (const p of out.filter((x) => x.method === 'card')) {
      const res = await adapters.terminal.pay({ amount: p.amount, confirmed: Boolean(p.src.terminalConfirmed) });
      if (!res.ok) throw paymentError(res.error || 'Оплата картой не прошла');
      p.ref = res.ref ?? null;
      p.slip = res.slip ?? null;
    }
    return out;
  }

  function insertItems(orderId, lines, addedAt = null) {
    const ins = db.prepare(
      `INSERT INTO order_items (order_id, product_id, name, price, qty, sum, discount, vat, modifiers, comment, station, cook_minutes, cost, added_at, marks)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    return lines.map((l) => Number(ins.run(
      orderId, l.productId ?? null, l.name, l.price, l.qty, l.sum, l.discount ?? 0, l.vat ?? 'none',
      l.modifiers?.length ? JSON.stringify(l.modifiers) : null, l.comment ?? null,
      l.station ?? 'kitchen', l.cookMinutes ?? 10, l.cost ?? 0, addedAt,
      l.marks?.length ? JSON.stringify(l.marks) : null,
    ).lastInsertRowid));
  }

  function insertOrder(f, lines) {
    const createdAt = now();
    const r = db.prepare(
      `INSERT INTO orders (number, shift_id, source, external_id, order_type, table_id, guests, status, payment_status,
         subtotal, delivery_fee, total, comment, customer_id, client_name, client_phone, delivery_address, delivery_status,
         cashier_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'new', 'unpaid', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      nextNumber(createdAt), f.shiftId ?? null, f.source, f.externalId ?? null, f.orderType ?? 'takeaway',
      f.tableId ?? null, f.guests ?? null, f.subtotal, f.deliveryFee ?? 0, f.subtotal + (f.deliveryFee ?? 0),
      f.comment ?? null, f.customerId ?? null, f.clientName ?? null, f.clientPhone ?? null,
      f.deliveryAddress ?? null, f.orderType === 'delivery' ? 'waiting' : null, f.cashierId ?? null, createdAt,
    );
    const id = Number(r.lastInsertRowid);
    insertItems(id, lines);
    return id;
  }

  // To'lovni yozish: to'lovlar, chegirma, bonuslar. Tranzaksiya ichida chaqiriladi.
  function markPaid(orderId, q, paid, shiftId) {
    const stamp = now();
    const ins = db.prepare('INSERT INTO order_payments (order_id, shift_id, method, amount, ref, slip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const p of paid) ins.run(orderId, shiftId, p.method, p.amount, p.ref ?? null, p.slip ?? null, stamp);
    const cash = paid.find((p) => p.method === 'cash');
    const method = new Set(paid.map((p) => p.method)).size > 1 ? 'mixed' : paid[0].method;
    db.prepare(
      `UPDATE orders SET payment_status = 'paid', payment_method = ?, shift_id = ?, subtotal = ?, discount_id = ?,
         discount_name = ?, discount_total = ?, bonus_used = ?, bonus_earned = ?, total = ?, customer_id = ?,
         cash_received = ?, change_given = ?, payment_ref = ?, paid_at = ? WHERE id = ?`,
    ).run(
      method, shiftId, q.subtotal, q.discount?.id ?? null, q.discount?.name ?? null, q.discountTotal, q.bonusUsed,
      q.bonusEarned, q.total, q.customer?.id ?? null, cash?.cashReceived ?? null, cash?.change ?? null,
      paid.length === 1 ? paid[0].ref ?? null : null, stamp, orderId,
    );
    // Qatorlarga chegirma taqsimoti
    const items = db.prepare('SELECT id, sum FROM order_items WHERE order_id = ? ORDER BY id').all(orderId);
    const upd = db.prepare('UPDATE order_items SET discount = ? WHERE id = ?');
    for (const l of allocate(items, q.discountTotal + q.bonusUsed)) upd.run(l.discount, l.id);
    if (q.customer) {
      if (q.bonusUsed) customers.addBonus(q.customer.id, -q.bonusUsed, orderId, `Списание, заказ №${orderId}`);
      if (q.bonusEarned) customers.addBonus(q.customer.id, q.bonusEarned, orderId, `Начисление, заказ №${orderId}`);
      db.prepare('UPDATE customers SET total_spent = total_spent + ?, visits = visits + 1 WHERE id = ?').run(q.total, q.customer.id);
    }
  }

  function permitsFor(items) {
    const out = {};
    const q = db.prepare('SELECT req_id, req_ts FROM mark_permits WHERE code = ?');
    for (const c of items.flatMap((i) => i.marks ?? [])) {
      const r = q.get(c);
      if (r) out[c] = { reqId: r.req_id, reqTimestamp: r.req_ts };
    }
    return out;
  }

  async function printReceipt(orderId, type, user) {
    const o = row(orderId);
    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(orderId).map((i) => ({
      name: i.modifiers ? `${i.name} (${JSON.parse(i.modifiers).map((m) => m.name).join(', ')})` : i.name,
      price: i.price, qty: i.qty, sum: i.sum - i.discount, vat: i.vat, marks: i.marks ? JSON.parse(i.marks) : null,
    }));
    if (o.delivery_fee > 0) items.push({ name: 'Доставка', price: o.delivery_fee, qty: 1, sum: o.delivery_fee, vat: 'none', service: true });
    const byType = new Map();
    for (const p of db.prepare('SELECT method, amount FROM order_payments WHERE order_id = ? AND amount > 0').all(orderId)) {
      const t = fiscalPaymentType(p.method);
      byType.set(t, (byType.get(t) ?? 0) + p.amount);
    }
    let result;
    try {
      result = await ctx.adapters().fiscal.receipt({
        type, items, payments: [...byType].map(([t, sum]) => ({ type: t, sum })), total: o.total,
        cashier: user?.name, inn: user?.id ? db.prepare('SELECT inn FROM users WHERE id = ?').get(user.id)?.inn : null,
        clientContact: settings().receipt_send === '1' ? o.receipt_contact : null,
        markingCheck: settings().marking_check === '1',
        permits: type === 'sell' ? permitsFor(items) : null,
      });
    } catch (err) {
      result = { ok: false, error: err.message };
    }
    const col = type === 'sellReturn' ? 'refund_fiscal' : 'fiscal';
    db.prepare(`UPDATE orders SET ${col} = ? WHERE id = ?`).run(JSON.stringify(result), orderId);
    return result;
  }

  // Oshxona printeriga (har bir sex — o'z printeri) yangi qatorlarni yuborish
  async function printKitchen(orderId, itemIds = null) {
    const printer = ctx.adapters().kitchenPrinter;
    if (!printer) return;
    const o = view(row(orderId));
    const items = o.items.filter((i) => (!itemIds || itemIds.includes(i.id)) && i.station !== 'none');
    for (const station of ['kitchen', 'bar']) {
      const lines = items.filter((i) => i.station === station);
      if (lines.length) await printer.print({ station, order: o, items: lines }).catch((e) => ctx.log?.error?.(`Принтер (${station}): ${e.message}`));
    }
  }

  async function afterPaid(id, user) {
    try { stock.writeOffOrder(id); } catch (e) { ctx.log?.error?.(e); }
    const fiscal = await printReceipt(id, 'sell', user);
    await printSlips(id);
    return fiscal;
  }

  // Bank terminali slipi (terminalning o'z printeri bo'lmasa) — kassa printerida
  async function printSlips(id) {
    if (settings().print_slip !== '1') return;
    for (const p of db.prepare("SELECT slip FROM order_payments WHERE order_id = ? AND slip IS NOT NULL AND slip <> ''").all(id)) {
      await ctx.adapters().fiscal.printText?.(p.slip.split(/\r?\n/)).catch((e) => ctx.log?.error?.(`Слип: ${e.message}`));
    }
  }

  // Пречек (mehmonga hisob): fiskal emas, kassa yoki oshxona printerida
  function prebillLines(o) {
    const w = 32;
    const row2 = (l, r) => {
      const left = String(l).slice(0, w - String(r).length - 1);
      return left + ' '.repeat(Math.max(1, w - left.length - String(r).length)) + r;
    };
    const m = (k) => (k / 100).toFixed(2);
    const lines = [
      { text: settings().company_name, alignment: 'center' },
      { text: 'ПРЕДВАРИТЕЛЬНЫЙ СЧЁТ', alignment: 'center' },
      { text: `Заказ №${o.number}${o.tableName ? ' · ' + o.tableName : ''}`, alignment: 'center' },
      '-'.repeat(w),
    ];
    for (const i of o.items) {
      lines.push(row2(`${i.name}${i.modifiers.length ? ' (' + i.modifiers.map((x) => x.name).join(', ') + ')' : ''}`, ''));
      lines.push(row2(`  ${i.qty} x ${m(i.price)}`, m(i.sum)));
    }
    lines.push('-'.repeat(w));
    if (o.deliveryFee) lines.push(row2('Доставка', m(o.deliveryFee)));
    lines.push(row2('ИТОГО', m(o.total)));
    lines.push({ text: 'Не является фискальным документом', alignment: 'center' });
    return lines;
  }

  function orderFields(body, user, shift) {
    const orderType = body.orderType ?? 'takeaway';
    if (!ORDER_TYPES.includes(orderType)) throw badRequest('Неверный тип заказа');
    let tableId = null;
    if (orderType === 'hall' && body.tableId) {
      tableId = positiveInt(body.tableId, 'стол');
      if (!db.prepare('SELECT id FROM tables WHERE id = ? AND active = 1').get(tableId)) throw badRequest('Стол не найден');
    }
    const guests = body.guests ? positiveInt(body.guests, 'гостей') : null;
    const f = {
      shiftId: shift?.id, source: 'pos', orderType, tableId, guests, cashierId: user?.id,
      comment: optionalText(body.comment), customerId: body.customerId ? customers.row(Number(body.customerId)).id : null,
      deliveryFee: 0,
    };
    if (orderType === 'delivery') {
      const d = body.delivery ?? {};
      f.deliveryAddress = optionalText(d.address, 200);
      if (!f.deliveryAddress) throw badRequest('Укажите адрес доставки');
      f.clientPhone = optionalText(d.phone, 20);
      f.clientName = optionalText(d.name, 60);
      f.deliveryFee = d.fee != null ? kopecks(d.fee, 'стоимость доставки') : Number(settings().delivery_fee) || 0;
      if (!f.customerId && f.clientPhone) f.customerId = customers.ensure(f.clientPhone, f.clientName).id;
    }
    return f;
  }

  function emit(id) {
    const order = get(id);
    bus.emit('order', order);
    return order;
  }

  function unpaid(id) {
    const o = row(id);
    if (o.status === 'cancelled') throw conflict('Заказ отменён');
    if (o.payment_status !== 'unpaid') throw conflict('Заказ уже оплачен');
    return o;
  }

  function recalc(id) {
    const sub = db.prepare('SELECT COALESCE(SUM(sum), 0) AS s FROM order_items WHERE order_id = ?').get(id).s;
    db.prepare('UPDATE orders SET subtotal = ?, total = ? + delivery_fee WHERE id = ?').run(sub, sub, id);
  }

  return {
    get,
    buildLines,

    // Narxni oldindan hisoblash (kassa ekrani shu bo'yicha jami summani ko'rsatadi)
    quote(body, { canDiscount }) {
      let lines;
      let deliveryFee = 0;
      if (body.orderId) {
        const o = unpaid(Number(body.orderId));
        lines = db.prepare('SELECT sum FROM order_items WHERE order_id = ?').all(o.id);
        deliveryFee = o.delivery_fee;
      } else {
        lines = buildLines(body.items);
        if (body.orderType === 'delivery') deliveryFee = body.delivery?.fee != null ? kopecks(body.delivery.fee) : Number(settings().delivery_fee) || 0;
      }
      return quote(lines, { ...body, deliveryFee }, { canDiscount });
    },

    // Kassada sotish. payLater = true — to'lovsiz oshxonaga yuboriladi (stol / keyin to'lash).
    async createPos(body, user, { canDiscount = true } = {}) {
      const shift = requireShift();
      const lines = buildLines(body.items, { permit: true });
      const f = orderFields(body, user, shift);
      f.subtotal = lines.reduce((a, l) => a + l.sum, 0);
      if (f.subtotal <= 0 && !body.payLater) throw badRequest('Сумма заказа должна быть больше нуля');

      if (body.payLater) {
        const id = tx(db, () => insertOrder(f, lines));
        await printKitchen(id);
        return { order: emit(id), fiscal: null };
      }
      const q = quote(lines, { ...body, customerId: f.customerId, deliveryFee: f.deliveryFee }, { canDiscount });
      if (q.total <= 0) throw badRequest('Сумма к оплате должна быть больше нуля');
      const contact = receiptContact(body.receiptContact);
      const paid = await takePayments(body.payment, body.payments, q.total);
      const id = tx(db, () => {
        const oid = insertOrder(f, lines);
        markPaid(oid, q, paid, shift.id);
        if (contact) db.prepare('UPDATE orders SET receipt_contact = ? WHERE id = ?').run(contact, oid);
        return oid;
      });
      const fiscal = await afterPaid(id, user);
      await printKitchen(id);
      return { order: emit(id), fiscal };
    },

    // Ochiq buyurtmani to'lash
    async pay(id, body, user, { canDiscount = true } = {}) {
      const shift = requireShift();
      const o = unpaid(id);
      const lines = db.prepare('SELECT sum FROM order_items WHERE order_id = ?').all(id);
      if (!lines.length) throw badRequest('В заказе нет позиций');
      const customerId = body.customerId ?? o.customer_id;
      const q = quote(lines, { ...body, customerId, deliveryFee: o.delivery_fee }, { canDiscount });
      if (q.total <= 0) throw badRequest('Сумма к оплате должна быть больше нуля');
      const contact = receiptContact(body.receiptContact);
      const paid = await takePayments(body.payment, body.payments, q.total);
      tx(db, () => {
        unpaid(id);
        markPaid(id, q, paid, shift.id);
        if (contact) db.prepare('UPDATE orders SET receipt_contact = ? WHERE id = ?').run(contact, id);
      });
      const fiscal = await afterPaid(id, user);
      return { order: emit(id), fiscal };
    },

    // Ochiq buyurtmaga taom qo'shish (darhol oshxonaga ketadi)
    async addItems(id, items) {
      unpaid(id);
      const lines = buildLines(items, { permit: true });
      const ids = tx(db, () => {
        const added = insertItems(id, lines, now());
        recalc(id);
        db.prepare("UPDATE orders SET status = 'new', ready_at = NULL WHERE id = ? AND status IN ('ready','done')").run(id);
        return added;
      });
      await printKitchen(id, ids);
      return emit(id);
    },

    removeItem(id, itemId, { reason, qty } = {}) {
      unpaid(id);
      const it = db.prepare('SELECT * FROM order_items WHERE id = ? AND order_id = ?').get(itemId, id);
      if (!it) throw notFound('Позиция не найдена');
      const why = optionalText(reason, 200);
      if (!why) throw badRequest('Укажите причину');
      const n = qty ? Math.min(positiveInt(qty, 'количество'), it.qty) : it.qty;
      tx(db, () => {
        if (n >= it.qty) db.prepare('DELETE FROM order_items WHERE id = ?').run(itemId);
        else {
          const marks = it.marks ? JSON.stringify(JSON.parse(it.marks).slice(0, it.qty - n)) : null;
          db.prepare('UPDATE order_items SET qty = ?, sum = price * ?, marks = ? WHERE id = ?').run(it.qty - n, it.qty - n, marks, itemId);
        }
        const note = `Убрано: ${it.name} × ${n} (${why})`;
        db.prepare("UPDATE orders SET comment = TRIM(COALESCE(comment || '; ', '') || ?) WHERE id = ?").run(note, id);
        recalc(id);
        if (!db.prepare('SELECT id FROM order_items WHERE order_id = ? LIMIT 1').get(id)) {
          db.prepare("UPDATE orders SET status = 'cancelled', cancel_reason = ?, cancelled_at = ? WHERE id = ?").run(why, now(), id);
        }
      });
      return emit(id);
    },

    // Stol/mehmonlar/izoh/mijozni o'zgartirish (ochiq buyurtma)
    update(id, body) {
      const o = unpaid(id);
      let tableId = o.table_id;
      if (body.tableId !== undefined) {
        tableId = body.tableId ? positiveInt(body.tableId, 'стол') : null;
        if (tableId && !db.prepare('SELECT id FROM tables WHERE id = ?').get(tableId)) throw badRequest('Стол не найден');
      }
      db.prepare('UPDATE orders SET table_id = ?, guests = ?, comment = ?, customer_id = ?, order_type = ? WHERE id = ?').run(
        tableId,
        body.guests !== undefined ? (body.guests ? positiveInt(body.guests, 'гостей') : null) : o.guests,
        body.comment !== undefined ? optionalText(body.comment) : o.comment,
        body.customerId !== undefined ? (body.customerId ? customers.row(Number(body.customerId)).id : null) : o.customer_id,
        tableId ? 'hall' : o.order_type,
        id,
      );
      return emit(id);
    },

    // Hisobni bo'lish: tanlangan qatorlar yangi ochiq buyurtmaga o'tadi (har kim o'zi to'laydi)
    split(id, { items }, user) {
      const o = unpaid(id);
      if (!Array.isArray(items) || items.length === 0) throw badRequest('Выберите позиции');
      const newId = tx(db, () => {
        const createdAt = now();
        const r = db.prepare(
          `INSERT INTO orders (number, shift_id, source, order_type, table_id, guests, status, payment_status, subtotal, total,
             cashier_id, created_at, comment)
           VALUES (?, ?, ?, ?, ?, NULL, ?, 'unpaid', 0, 0, ?, ?, ?)`,
        ).run(nextNumber(createdAt), o.shift_id, o.source, o.order_type, o.table_id, o.status, user.id, createdAt, `Разделён из №${o.number}`);
        const nid = Number(r.lastInsertRowid);
        for (const s of items) {
          const it = db.prepare('SELECT * FROM order_items WHERE id = ? AND order_id = ?').get(Number(s.itemId), id);
          if (!it) throw badRequest('Позиция не найдена');
          const n = s.qty ? Math.min(positiveInt(s.qty, 'количество'), it.qty) : it.qty;
          if (n >= it.qty) {
            db.prepare('UPDATE order_items SET order_id = ? WHERE id = ?').run(nid, it.id);
          } else {
            const marks = it.marks ? JSON.parse(it.marks) : null;
            db.prepare('UPDATE order_items SET qty = ?, sum = price * ?, marks = ? WHERE id = ?')
              .run(it.qty - n, it.qty - n, marks ? JSON.stringify(marks.slice(0, it.qty - n)) : null, it.id);
            insertItems(nid, [{ ...it, productId: it.product_id, qty: n, sum: it.price * n, discount: 0,
              modifiers: it.modifiers ? JSON.parse(it.modifiers) : [], cookMinutes: it.cook_minutes,
              marks: marks ? marks.slice(it.qty - n) : null }], it.added_at);
          }
        }
        recalc(id);
        recalc(nid);
        if (!db.prepare('SELECT id FROM order_items WHERE order_id = ? LIMIT 1').get(id)) throw badRequest('Нельзя перенести все позиции');
        return nid;
      });
      emit(id);
      return { from: get(id), order: emit(newId) };
    },

    // To'lanmagan buyurtmani bekor qilish (sabab majburiy)
    cancel(id, { reason } = {}) {
      unpaid(id);
      const why = optionalText(reason, 200);
      if (!why) throw badRequest('Укажите причину отмены');
      db.prepare("UPDATE orders SET status = 'cancelled', cancel_reason = ?, cancelled_at = ? WHERE id = ?").run(why, now(), id);
      return emit(id);
    },

    // Пречек: mehmonga to'lovdan oldin hisob
    async prebill(id) {
      const o = get(id);
      if (o.status === 'cancelled') throw conflict('Заказ отменён');
      const mode = settings().prebill_printer;
      const lines = prebillLines(o);
      if (mode === 'none') return { ok: true, printed: false, lines: lines.map((l) => (typeof l === 'string' ? l : l.text)) };
      const a = ctx.adapters();
      try {
        if (mode === 'kitchen' && !a.kitchenPrinter) throw new Error('принтер кухни не настроен');
        if (mode === 'kitchen') await a.kitchenPrinter.printText(lines.map((l) => (typeof l === 'string' ? l : l.text)));
        else await a.fiscal.printText(lines);
      } catch (e) {
        throw new AppError(502, `Принтер: ${e.message}`);
      }
      return { ok: true, printed: true, lines: lines.map((l) => (typeof l === 'string' ? l : l.text)) };
    },

    // Chek chiqmay qolgan bo'lsa (printer o'chiq, qog'oz tugagan) — qayta chiqarish.
    async retryFiscal(id, user) {
      const o = row(id);
      if (o.payment_status !== 'paid') throw conflict('Заказ не оплачен или уже возвращён');
      if (o.fiscal && JSON.parse(o.fiscal).ok) throw conflict('Чек уже напечатан');
      const fiscal = await printReceipt(id, 'sell', user);
      return { order: get(id), fiscal };
    },

    // Qaytarish: har bir to'lov qaytariladi, qaytarish cheki, bonuslar qaytariladi.
    async refund(id, { terminalConfirmed, reason } = {}, user) {
      const o = row(id);
      if (o.source === 'yandex') throw conflict('Заказы Яндекса возвращаются через Яндекс');
      if (o.payment_status !== 'paid') throw conflict('Заказ не оплачен или уже возвращён');
      const why = optionalText(reason, 200);
      if (!why) throw badRequest('Укажите причину возврата');
      const shift = requireShift();
      const adapters = ctx.adapters();
      const paid = db.prepare('SELECT * FROM order_payments WHERE order_id = ? AND amount > 0').all(id);

      for (const p of paid.filter((x) => x.method === 'sbp')) {
        const res = await adapters.sbp.refund({ id: p.ref, amount: p.amount });
        if (!res.ok) throw paymentError(res.error || 'Возврат по СБП не прошёл');
      }
      for (const p of paid.filter((x) => x.method === 'card')) {
        const res = await adapters.terminal.refund({ amount: p.amount, ref: p.ref, confirmed: Boolean(terminalConfirmed) });
        if (!res.ok) throw paymentError(res.error || 'Возврат на карту не прошёл');
      }

      tx(db, () => {
        const stamp = now();
        const ins = db.prepare('INSERT INTO order_payments (order_id, shift_id, method, amount, ref, created_at) VALUES (?, ?, ?, ?, ?, ?)');
        for (const p of paid) ins.run(id, shift.id, p.method, -p.amount, p.ref, stamp);
        db.prepare(
          `UPDATE orders SET payment_status = 'refunded', status = 'cancelled', refunded_at = ?, refund_shift_id = ?,
             refund_reason = ? WHERE id = ?`,
        ).run(stamp, shift.id, why, id);
        if (o.customer_id) {
          const c = customers.row(o.customer_id);
          if (o.bonus_used) customers.addBonus(c.id, o.bonus_used, id, 'Возврат: бонусы возвращены');
          const back = Math.min(o.bonus_earned, c.bonus + o.bonus_used);
          if (back) customers.addBonus(c.id, -back, id, 'Возврат: начисление отменено');
          db.prepare('UPDATE customers SET total_spent = MAX(0, total_spent - ?), visits = MAX(0, visits - 1) WHERE id = ?').run(o.total, c.id);
        }
      });

      // Asl chek chiqqan bo'lsagina qaytarish cheki kerak.
      const hadReceipt = o.fiscal && JSON.parse(o.fiscal).ok;
      const fiscal = hadReceipt ? await printReceipt(id, 'sellReturn', user) : null;
      return { order: emit(id), fiscal };
    },

    // Agregator (Yandex) buyurtmasi. Bir xil buyurtma ikki marta kelsa — ikkinchisi e'tiborsiz qoldiriladi.
    // data: { externalId, items: [{ productId?, name, price, qty, modifiers? }], paid (default true), orderType,
    //         ourCourier, comment, clientName, clientPhone, address, discount, extStatus, extData }
    async createExternal(source, data) {
      if (!data.externalId) throw badRequest('Нет номера заказа');
      const existing = db.prepare('SELECT id FROM orders WHERE source = ? AND external_id = ?').get(source, data.externalId);
      if (existing) return { order: get(existing.id), duplicate: true };

      if (!Array.isArray(data.items) || data.items.length === 0) throw badRequest('В заказе нет позиций');
      const lines = data.items.map((it) => {
        const p = it.productId
          ? db.prepare('SELECT * FROM products WHERE id = ?').get(it.productId)
          : db.prepare('SELECT * FROM products WHERE name = ? LIMIT 1').get(String(it.name ?? '').trim());
        const name = String(it.name ?? p?.name ?? '').trim();
        if (!name) throw badRequest('Позиция без названия');
        const price = kopecks(it.price, 'цена позиции');
        const qty = positiveInt(it.qty, 'количество');
        return {
          productId: p?.id ?? null, name, price, qty, sum: price * qty, vat: p?.vat ?? 'none',
          modifiers: it.modifiers ?? [], station: p?.station ?? 'kitchen', cookMinutes: p?.cook_minutes ?? 10,
          cost: p ? stock.unitCost(p.id) : 0,
        };
      });
      const subtotal = lines.reduce((a, l) => a + l.sum, 0);
      const discountTotal = Math.min(subtotal, Math.max(0, Number(data.discount) || 0));
      const paid = data.paid !== false;
      const orderType = data.orderType ?? 'delivery';
      const shift = openShift();
      const id = tx(db, () => {
        const oid = insertOrder({
          shiftId: shift?.id, source, externalId: data.externalId, orderType, subtotal,
          comment: optionalText(data.comment, 500), clientName: optionalText(data.clientName, 60),
          clientPhone: optionalText(data.clientPhone, 30), deliveryAddress: optionalText(data.address, 300),
        }, lines);
        // Kuryer Yandexniki bo'lsa — bizning yetkazish holati kerak emas
        if (!data.ourCourier) db.prepare('UPDATE orders SET delivery_status = NULL WHERE id = ?').run(oid);
        db.prepare('UPDATE orders SET ext_status = ?, ext_data = ?, total = ?, discount_total = ?, discount_name = ? WHERE id = ?').run(
          data.extStatus ?? null, data.extData ? JSON.stringify(data.extData) : null, subtotal - discountTotal, discountTotal,
          discountTotal ? 'Скидка агрегатора' : null, oid,
        );
        if (paid) {
          markPaid(oid, { subtotal, discount: null, discountTotal, bonusUsed: 0, bonusEarned: 0, total: subtotal - discountTotal, customer: null },
            [{ method: 'yandex', amount: subtotal - discountTotal }], shift?.id ?? null);
          // markPaid chegirma nomini o'chirib yuboradi — qaytaramiz
          if (discountTotal) db.prepare("UPDATE orders SET discount_name = 'Скидка агрегатора' WHERE id = ?").run(oid);
        }
        return oid;
      });
      if (paid) {
        try { stock.writeOffOrder(id); } catch (e) { ctx.log?.error?.(e); }
        if (settings().yandex_fiscalize === '1' && shift) await printReceipt(id, 'sell', null);
      }
      await printKitchen(id);
      const order = emit(id);
      bus.emit('external-order', { id, number: order.number, source });
      return { order, duplicate: false };
    },

    // Agregator buyurtmani bekor qildi (mijoz rad etdi va h.k.)
    async cancelExternal(id, reason) {
      const o = row(id);
      if (o.status === 'cancelled') return get(id);
      tx(db, () => {
        const stamp = now();
        if (o.payment_status === 'paid') {
          const shift = openShift();
          for (const p of db.prepare('SELECT * FROM order_payments WHERE order_id = ? AND amount > 0').all(id)) {
            db.prepare('INSERT INTO order_payments (order_id, shift_id, method, amount, ref, created_at) VALUES (?, ?, ?, ?, ?, ?)')
              .run(id, shift?.id ?? p.shift_id, p.method, -p.amount, p.ref, stamp);
          }
          db.prepare("UPDATE orders SET payment_status = 'refunded', refunded_at = ?, refund_shift_id = ?, refund_reason = ? WHERE id = ?")
            .run(stamp, shift?.id ?? null, reason, id);
        }
        db.prepare("UPDATE orders SET status = 'cancelled', cancel_reason = ?, cancelled_at = ?, ext_status = 'CANCELLED' WHERE id = ?")
          .run(reason, stamp, id);
      });
      if (o.fiscal && JSON.parse(o.fiscal).ok) await printReceipt(id, 'sellReturn', null);
      return emit(id);
    },

    setExtStatus(id, extStatus) {
      db.prepare('UPDATE orders SET ext_status = ? WHERE id = ?').run(extStatus, id);
      return emit(id);
    },

    // Sayt orqali buyurtma: to'lanmagan, kassada (yoki kuryerga) to'lanadi.
    async createSite(body) {
      const lines = buildLines(body.items);
      const phone = body.phone;
      const customer = customers.ensure(phone, body.name);
      const orderType = body.orderType === 'delivery' ? 'delivery' : 'takeaway';
      const address = optionalText(body.address, 200);
      if (orderType === 'delivery' && !address) throw badRequest('Укажите адрес доставки');
      const fee = orderType === 'delivery' ? Number(settings().delivery_fee) || 0 : 0;
      const id = tx(db, () => insertOrder({
        shiftId: openShift()?.id, source: 'site', orderType, subtotal: lines.reduce((a, l) => a + l.sum, 0),
        deliveryFee: fee, comment: optionalText(body.comment), customerId: customer.id,
        clientName: optionalText(body.name, 60), clientPhone: customer.phone, deliveryAddress: address,
      }, lines));
      await printKitchen(id);
      const order = emit(id);
      bus.emit('site-order', { id, number: order.number });
      return order;
    },

    // Oshxona: faol buyurtmalar (yangi, tayyorlanmoqda, tayyor).
    kitchen() {
      return db.prepare(
        `SELECT * FROM orders WHERE status IN ('new','cooking','ready')
         AND created_at >= datetime('now','localtime','-1 day') ORDER BY id`,
      ).all().map(view);
    },

    // Televizor (mehmonlar uchun): "Готовится" va "Готово, заберите" raqamlari.
    // Kuryer olib ketadigan yetkazishlar ko'rsatilmaydi (Yandex kuryeri — ko'rsatiladi).
    board() {
      const rows = db.prepare(
        `SELECT id, number, status, source, order_type, ready_at FROM orders WHERE status IN ('new','cooking','ready')
         AND created_at >= datetime('now','localtime','-12 hours') ORDER BY id`,
      ).all().filter((o) => o.order_type !== 'delivery' || o.source === 'yandex');
      const item = (o) => ({ id: o.id, number: o.number, yandex: o.source === 'yandex' });
      return {
        cooking: rows.filter((o) => o.status !== 'ready').map(item),
        ready: rows.filter((o) => o.status === 'ready').sort((a, b) => String(b.ready_at).localeCompare(String(a.ready_at))).map(item),
      };
    },

    async setStatus(id, status) {
      if (!KITCHEN_STATUSES.includes(status)) throw badRequest('Неверный статус');
      const o = row(id);
      if (o.status === 'cancelled') throw conflict('Заказ отменён');
      db.prepare('UPDATE orders SET status = ?, ready_at = CASE WHEN ? = \'ready\' THEN ? ELSE ready_at END WHERE id = ?')
        .run(status, status, now(), id);
      const order = emit(id);
      if (status === 'ready') bus.emit('ready', { id, number: o.number });
      return order;
    },

    // Yetkazib berish: kuryer tayinlash, holat
    setDelivery(id, { status, courierId }) {
      const o = row(id);
      if (o.order_type !== 'delivery') throw badRequest('Это не доставка');
      if (o.status === 'cancelled') throw conflict('Заказ отменён');
      if (status !== undefined && !DELIVERY_STATUSES.includes(status)) throw badRequest('Неверный статус доставки');
      let courier = o.courier_id;
      if (courierId !== undefined) {
        courier = courierId ? positiveInt(courierId, 'курьер') : null;
        if (courier && !db.prepare("SELECT id FROM users WHERE id = ? AND active = 1 AND role IN ('courier','cashier','admin')").get(courier)) {
          throw badRequest('Курьер не найден');
        }
      }
      db.prepare('UPDATE orders SET delivery_status = ?, courier_id = ?, status = CASE WHEN ? = \'delivered\' THEN \'done\' ELSE status END WHERE id = ?')
        .run(status ?? o.delivery_status, courier, status ?? '', id);
      return emit(id);
    },

    deliveries({ courierId } = {}) {
      return db.prepare(
        `SELECT * FROM orders WHERE order_type = 'delivery' AND source <> 'yandex' AND status <> 'cancelled'
         AND (delivery_status <> 'delivered' OR substr(created_at, 1, 10) = substr(datetime('now','localtime'), 1, 10))
         ${courierId ? 'AND courier_id = ?' : ''} ORDER BY id DESC`,
      ).all(...(courierId ? [courierId] : [])).map(view);
    },

    // Ochiq (to'lanmagan) buyurtmalar: stollar, "keyin to'lash", sayt
    open() {
      return db.prepare("SELECT * FROM orders WHERE payment_status = 'unpaid' AND status <> 'cancelled' ORDER BY id").all().map(view);
    },

    list({ from, to, source, status, shiftId, unpaid: onlyUnpaid, limit = 200 } = {}) {
      const where = [];
      const args = [];
      if (from) { where.push('substr(created_at, 1, 10) >= ?'); args.push(from); }
      if (to) { where.push('substr(created_at, 1, 10) <= ?'); args.push(to); }
      if (source) { where.push('source = ?'); args.push(source); }
      if (status) { where.push('status = ?'); args.push(status); }
      if (shiftId) { where.push('(shift_id = ? OR refund_shift_id = ?)'); args.push(Number(shiftId), Number(shiftId)); }
      if (onlyUnpaid) where.push("payment_status = 'unpaid' AND status <> 'cancelled'");
      const sql = `SELECT * FROM orders ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`;
      return db.prepare(sql).all(...args, Math.min(Number(limit) || 200, 1000)).map(view);
    },
  };
}
