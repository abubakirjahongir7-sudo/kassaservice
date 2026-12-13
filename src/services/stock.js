// Ombor: ingrediyentlar, texkarta (retsept), kirim (nakladnoy), hisobdan chiqarish, inventarizatsiya.
// Taom sotilganda (to'langanda) texkarta bo'yicha ingrediyentlar avtomatik hisobdan chiqadi.
// Tannarx — o'rtacha tortilgan narx (har kirimda qayta hisoblanadi).
import { badRequest, notFound } from '../errors.js';
import { kopecks, optionalText, quantity, requiredText } from '../money.js';
import { now, tx } from '../sql.js';

const UNITS = ['кг', 'л', 'шт', 'г', 'мл'];
const round3 = (n) => Math.round(n * 1000) / 1000;

export function createStock(ctx) {
  const { db, bus } = ctx;
  const view = (i) => ({
    id: i.id, name: i.name, unit: i.unit, stock: round3(i.stock), minStock: i.min_stock,
    cost: i.cost, active: Boolean(i.active), low: i.stock <= i.min_stock,
  });
  function row(id) {
    const i = db.prepare('SELECT * FROM ingredients WHERE id = ?').get(id);
    if (!i) throw notFound('Продукт склада не найден');
    return i;
  }
  const move = db.prepare.bind(db);

  function addMove(ingredientId, kind, qty, cost, extra = {}) {
    move(
      `INSERT INTO stock_moves (ingredient_id, kind, qty, cost, order_id, supply_id, comment, user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(ingredientId, kind, round3(qty), cost, extra.orderId ?? null, extra.supplyId ?? null,
      extra.comment ?? null, extra.userId ?? null, now());
    db.prepare('UPDATE ingredients SET stock = ROUND(stock + ?, 3) WHERE id = ?').run(qty, ingredientId);
  }

  function lowAlert(ids) {
    const low = ids.map((id) => db.prepare('SELECT * FROM ingredients WHERE id = ?').get(id))
      .filter((i) => i && i.active && i.stock <= i.min_stock);
    if (low.length) bus.emit('stock-low', low.map(view));
  }

  function recipeLines(where, id) {
    return db.prepare(
      `SELECT r.ingredient_id AS ingredientId, r.qty, i.name, i.unit, i.cost FROM recipes r
       JOIN ingredients i ON i.id = r.ingredient_id WHERE r.${where} = ? ORDER BY i.name`,
    ).all(id).map((r) => ({ ...r, lineCost: Math.round(r.qty * r.cost) }));
  }

  return {
    list({ all = false } = {}) {
      return db.prepare(`SELECT * FROM ingredients ${all ? '' : 'WHERE active = 1'} ORDER BY name`).all().map(view);
    },
    create({ name, unit, minStock, cost }) {
      if (!UNITS.includes(unit ?? 'кг')) throw badRequest('Единица: кг, л, шт, г, мл');
      const r = db.prepare('INSERT INTO ingredients (name, unit, min_stock, cost) VALUES (?, ?, ?, ?)')
        .run(requiredText(name, 'название', 80), unit ?? 'кг', quantity(minStock ?? 0, 'мин. остаток'), kopecks(cost ?? 0, 'цена'));
      return view(row(r.lastInsertRowid));
    },
    update(id, { name, unit, minStock, cost, active }) {
      const i = row(id);
      if (unit !== undefined && !UNITS.includes(unit)) throw badRequest('Единица: кг, л, шт, г, мл');
      db.prepare('UPDATE ingredients SET name = ?, unit = ?, min_stock = ?, cost = ?, active = ? WHERE id = ?').run(
        name !== undefined ? requiredText(name, 'название', 80) : i.name, unit ?? i.unit,
        minStock !== undefined ? quantity(minStock, 'мин. остаток') : i.min_stock,
        cost !== undefined ? kopecks(cost, 'цена') : i.cost,
        active !== undefined ? (active ? 1 : 0) : i.active, id,
      );
      return view(row(id));
    },
    remove(id) {
      row(id);
      db.prepare('DELETE FROM ingredients WHERE id = ?').run(id);
    },

    // Texkarta: taom yoki modifikator uchun (masalan, "Сыр дополнительно" = 0,03 кг сыр)
    recipe(kind, id) {
      const lines = recipeLines(kind === 'modifier' ? 'modifier_id' : 'product_id', id);
      return { lines, cost: lines.reduce((a, l) => a + l.lineCost, 0) };
    },
    setRecipe(kind, id, lines) {
      if (!Array.isArray(lines)) throw badRequest('Нет состава');
      const col = kind === 'modifier' ? 'modifier_id' : 'product_id';
      const table = kind === 'modifier' ? 'modifiers' : 'products';
      if (!db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(id)) throw notFound('Не найдено');
      tx(db, () => {
        db.prepare(`DELETE FROM recipes WHERE ${col} = ?`).run(id);
        const ins = db.prepare(`INSERT INTO recipes (${col}, ingredient_id, qty) VALUES (?, ?, ?)`);
        for (const l of lines) {
          row(Number(l.ingredientId));
          const q = quantity(l.qty, 'количество');
          if (q > 0) ins.run(id, Number(l.ingredientId), q);
        }
      });
      return this.recipe(kind, id);
    },

    // Kirim (nakladnoy): har bir qator — miqdor va jami narx. O'rtacha narx qayta hisoblanadi.
    supply({ date, supplier, comment, lines }, user) {
      if (!Array.isArray(lines) || lines.length === 0) throw badRequest('Добавьте позиции накладной');
      const parsed = lines.map((l) => ({ i: row(Number(l.ingredientId)), qty: quantity(l.qty), sum: kopecks(l.sum ?? 0, 'сумма') }));
      if (parsed.some((l) => l.qty <= 0)) throw badRequest('Количество должно быть больше нуля');
      const total = parsed.reduce((a, l) => a + l.sum, 0);
      const id = tx(db, () => {
        const r = db.prepare('INSERT INTO supplies (date, supplier, total, comment, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : now().slice(0, 10), optionalText(supplier, 80), total,
            optionalText(comment), user?.id ?? null, now());
        for (const l of parsed) {
          const cur = row(l.i.id);
          const unitCost = Math.round(l.sum / l.qty);
          const oldQty = Math.max(cur.stock, 0);
          const avg = oldQty + l.qty > 0 ? Math.round((oldQty * cur.cost + l.sum) / (oldQty + l.qty)) : unitCost;
          addMove(l.i.id, 'supply', l.qty, unitCost, { supplyId: r.lastInsertRowid, userId: user?.id });
          db.prepare('UPDATE ingredients SET cost = ? WHERE id = ?').run(avg, l.i.id);
        }
        return r.lastInsertRowid;
      });
      return this.getSupply(id);
    },
    getSupply(id) {
      const s = db.prepare('SELECT * FROM supplies WHERE id = ?').get(id);
      if (!s) throw notFound('Накладная не найдена');
      return {
        id: s.id, date: s.date, supplier: s.supplier, total: s.total, comment: s.comment, createdAt: s.created_at,
        lines: db.prepare(
          `SELECT m.qty, m.cost, i.name, i.unit FROM stock_moves m JOIN ingredients i ON i.id = m.ingredient_id
           WHERE m.supply_id = ?`,
        ).all(id).map((l) => ({ name: l.name, unit: l.unit, qty: l.qty, sum: Math.round(l.qty * l.cost) })),
      };
    },
    supplies() {
      return db.prepare('SELECT id FROM supplies ORDER BY date DESC, id DESC LIMIT 100').all().map((s) => this.getSupply(s.id));
    },

    // Hisobdan chiqarish (buzilgan, to'kilgan va h.k.)
    writeoff({ lines, comment }, user) {
      if (!Array.isArray(lines) || lines.length === 0) throw badRequest('Добавьте позиции');
      tx(db, () => {
        for (const l of lines) {
          const i = row(Number(l.ingredientId));
          const q = quantity(l.qty);
          if (q > 0) addMove(i.id, 'writeoff', -q, i.cost, { comment: optionalText(comment) ?? 'Списание', userId: user?.id });
        }
      });
      lowAlert(lines.map((l) => Number(l.ingredientId)));
      return { ok: true };
    },

    // Inventarizatsiya: haqiqiy qoldiq kiritiladi, farq yoziladi.
    inventory({ counts }, user) {
      if (!Array.isArray(counts) || counts.length === 0) throw badRequest('Нет данных пересчёта');
      const diffs = tx(db, () => counts.map((c) => {
        const i = row(Number(c.ingredientId));
        const actual = quantity(c.actual, 'факт');
        const diff = round3(actual - i.stock);
        if (diff !== 0) addMove(i.id, 'inventory', diff, i.cost, { comment: 'Инвентаризация', userId: user?.id });
        return { ingredientId: i.id, name: i.name, unit: i.unit, before: round3(i.stock), actual, diff, sum: Math.round(diff * i.cost) };
      }));
      return { diffs, total: diffs.reduce((a, d) => a + d.sum, 0) };
    },

    moves({ from, to, ingredientId } = {}) {
      const where = ['1 = 1'];
      const args = [];
      if (from) { where.push('substr(m.created_at, 1, 10) >= ?'); args.push(from); }
      if (to) { where.push('substr(m.created_at, 1, 10) <= ?'); args.push(to); }
      if (ingredientId) { where.push('m.ingredient_id = ?'); args.push(Number(ingredientId)); }
      return db.prepare(
        `SELECT m.*, i.name, i.unit FROM stock_moves m JOIN ingredients i ON i.id = m.ingredient_id
         WHERE ${where.join(' AND ')} ORDER BY m.id DESC LIMIT 500`,
      ).all(...args).map((m) => ({
        id: m.id, name: m.name, unit: m.unit, kind: m.kind, qty: m.qty, sum: Math.round(m.qty * m.cost),
        orderId: m.order_id, comment: m.comment, createdAt: m.created_at,
      }));
    },

    // Taom tannarxi (texkarta + tanlangan modifikatorlar), kopeykada
    unitCost(productId, modifierIds = []) {
      let cost = productId ? recipeLines('product_id', productId).reduce((a, l) => a + l.lineCost, 0) : 0;
      for (const m of modifierIds) cost += recipeLines('modifier_id', m.id).reduce((a, l) => a + l.lineCost, 0) * (m.qty ?? 1);
      return cost;
    },

    // Sotuvda: to'langan buyurtma bo'yicha ingrediyentlarni hisobdan chiqarish
    writeOffOrder(orderId) {
      if (db.prepare("SELECT id FROM stock_moves WHERE order_id = ? AND kind = 'sale' LIMIT 1").get(orderId)) return;
      const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
      const need = new Map();
      const addNeed = (lines, mult) => { for (const l of lines) need.set(l.ingredientId, (need.get(l.ingredientId) ?? 0) + l.qty * mult); };
      for (const it of items) {
        if (it.product_id) addNeed(recipeLines('product_id', it.product_id), it.qty);
        for (const m of it.modifiers ? JSON.parse(it.modifiers) : []) addNeed(recipeLines('modifier_id', m.id), it.qty * (m.qty ?? 1));
      }
      for (const [ingId, qty] of need) {
        const i = row(ingId);
        addMove(ingId, 'sale', -qty, i.cost, { orderId });
      }
      lowAlert([...need.keys()]);
    },
  };
}
