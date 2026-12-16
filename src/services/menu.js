// Menyu: kategoriyalar, taomlar (narx, QQS, stansiya, stop-list, shtrix-kod) va modifikatorlar.
import { badRequest, notFound } from '../errors.js';
import { kopecks, optionalText, requiredText, VAT_TYPES } from '../money.js';

const STATIONS = ['kitchen', 'bar', 'none'];

const toCategory = (c) => ({ id: c.id, name: c.name, sort: c.sort, active: Boolean(c.active) });

export function createMenu(db, { imageUrl = (name) => `/img/${name}` } = {}) {
  function category(id) {
    const c = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
    if (!c) throw notFound('Категория не найдена');
    return c;
  }
  function product(id) {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!p) throw notFound('Блюдо не найдено');
    return p;
  }
  function group(id) {
    const g = db.prepare('SELECT * FROM modifier_groups WHERE id = ?').get(id);
    if (!g) throw notFound('Группа модификаторов не найдена');
    return g;
  }
  function modifier(id) {
    const m = db.prepare('SELECT * FROM modifiers WHERE id = ?').get(id);
    if (!m) throw notFound('Модификатор не найден');
    return m;
  }
  const sortValue = (v) => (v === undefined || v === null || v === '' ? 0 : Number.parseInt(v, 10) || 0);
  function vatValue(v) {
    if (v === undefined) return 'none';
    if (!VAT_TYPES.includes(v)) throw badRequest('Неверная ставка НДС');
    return v;
  }
  function stationValue(v) {
    if (!STATIONS.includes(v)) throw badRequest('Неверный цех');
    return v;
  }
  function minutes(v) {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 600) throw badRequest('Неверное время приготовления');
    return n;
  }
  function measureValue(v) {
    const n = Number(v ?? 0);
    if (!Number.isInteger(n) || n < 0 || n > 100000) throw badRequest('Вес/объём — целое число');
    return n;
  }
  const unitValue = (v) => {
    if (!['г', 'мл'].includes(v)) throw badRequest('Единица: г или мл');
    return v;
  };

  function barcodeValue(v, exceptId = 0) {
    const s = optionalText(v, 40);
    if (s && !/^[\w-]+$/.test(s)) throw badRequest('Неверный штрихкод');
    if (s && db.prepare('SELECT id FROM products WHERE barcode = ? AND id <> ?').get(s, exceptId)) {
      throw badRequest('Такой штрихкод уже есть у другого блюда');
    }
    return s;
  }

  // Taom tannarxi = texkartadagi ingrediyentlar narxi yig'indisi (ombordagi o'rtacha narx bo'yicha).
  const costStmt = () => db.prepare(
    `SELECT r.product_id AS id, ROUND(SUM(r.qty * i.cost)) AS cost FROM recipes r
     JOIN ingredients i ON i.id = r.ingredient_id WHERE r.product_id IS NOT NULL GROUP BY r.product_id`,
  );

  function toProduct(p, groupsByProduct, costs) {
    return {
      id: p.id, categoryId: p.category_id, name: p.name, price: p.price,
      vat: p.vat, sort: p.sort, active: Boolean(p.active), stop: Boolean(p.stop),
      barcode: p.barcode, station: p.station, cookMinutes: p.cook_minutes,
      marked: Boolean(p.marked), measure: p.measure, measureUnit: p.measure_unit, description: p.description ?? '', image: p.image ? imageUrl(p.image) : null,
      modifierGroupIds: groupsByProduct?.get(p.id) ?? [],
      ...(costs ? { cost: costs.get(p.id) ?? 0 } : {}),
    };
  }

  function groupsWithModifiers(activeOnly) {
    const mods = db.prepare(`SELECT * FROM modifiers ${activeOnly ? 'WHERE active = 1' : ''} ORDER BY sort, name`).all();
    return db.prepare('SELECT * FROM modifier_groups ORDER BY sort, name').all().map((g) => ({
      id: g.id, name: g.name, min: g.min_qty, max: g.max_qty, sort: g.sort,
      modifiers: mods.filter((m) => m.group_id === g.id).map((m) => ({
        id: m.id, name: m.name, price: m.price, sort: m.sort, active: Boolean(m.active),
      })),
    }));
  }

  function setProductGroups(productId, ids) {
    if (!Array.isArray(ids)) return;
    db.prepare('DELETE FROM product_modifier_groups WHERE product_id = ?').run(productId);
    const ins = db.prepare('INSERT OR IGNORE INTO product_modifier_groups (product_id, group_id) VALUES (?, ?)');
    for (const gid of ids) { group(Number(gid)); ins.run(productId, Number(gid)); }
  }

  const productView = (id, withCost = false) => {
    const gmap = new Map([[id, db.prepare('SELECT group_id FROM product_modifier_groups WHERE product_id = ?').all(id).map((r) => r.group_id)]]);
    const costs = withCost ? new Map(costStmt().all().map((r) => [r.id, r.cost])) : null;
    return toProduct(product(id), gmap, costs);
  };

  return {
    // activeOnly = true — kassa uchun (faqat sotuvdagi taomlar). Stop-listdagilar ham keladi (kulrang ko'rinadi).
    get({ activeOnly = false, withCost = false } = {}) {
      const where = activeOnly ? 'WHERE active = 1' : '';
      const categories = db.prepare(`SELECT * FROM categories ${where} ORDER BY sort, name`).all().map(toCategory);
      const gmap = new Map();
      for (const r of db.prepare('SELECT * FROM product_modifier_groups').all()) {
        if (!gmap.has(r.product_id)) gmap.set(r.product_id, []);
        gmap.get(r.product_id).push(r.group_id);
      }
      const costs = withCost ? new Map(costStmt().all().map((r) => [r.id, r.cost])) : null;
      let products = db.prepare(`SELECT * FROM products ${where} ORDER BY sort, name`).all().map((p) => toProduct(p, gmap, costs));
      if (activeOnly) {
        const ids = new Set(categories.map((c) => c.id));
        products = products.filter((p) => p.categoryId === null || ids.has(p.categoryId));
      }
      return { categories, products, modifierGroups: groupsWithModifiers(activeOnly) };
    },

    createCategory({ name, sort }) {
      const r = db.prepare('INSERT INTO categories (name, sort) VALUES (?, ?)')
        .run(requiredText(name, 'название', 60), sortValue(sort));
      return toCategory(category(r.lastInsertRowid));
    },

    updateCategory(id, { name, sort, active }) {
      const c = category(id);
      db.prepare('UPDATE categories SET name = ?, sort = ?, active = ? WHERE id = ?').run(
        name !== undefined ? requiredText(name, 'название', 60) : c.name,
        sort !== undefined ? sortValue(sort) : c.sort,
        active !== undefined ? (active ? 1 : 0) : c.active,
        id,
      );
      return toCategory(category(id));
    },

    deleteCategory(id) {
      category(id);
      const used = db.prepare('SELECT COUNT(*) AS c FROM products WHERE category_id = ?').get(id).c;
      if (used > 0) throw badRequest('В категории есть блюда. Сначала перенесите или удалите их');
      db.prepare('DELETE FROM categories WHERE id = ?').run(id);
    },

    createProduct(b) {
      if (b.categoryId != null) category(b.categoryId);
      const r = db.prepare(
        `INSERT INTO products (name, price, category_id, vat, sort, barcode, station, cook_minutes, marked, measure, measure_unit, description)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        requiredText(b.name, 'название', 120), kopecks(b.price, 'цена'), b.categoryId ?? null, vatValue(b.vat),
        sortValue(b.sort), barcodeValue(b.barcode), stationValue(b.station ?? 'kitchen'), minutes(b.cookMinutes ?? 10),
        b.marked ? 1 : 0, measureValue(b.measure ?? 0), unitValue(b.measureUnit ?? 'г'), optionalText(b.description, 500),
      );
      setProductGroups(r.lastInsertRowid, b.modifierGroupIds);
      return productView(r.lastInsertRowid);
    },

    updateProduct(id, b) {
      const p = product(id);
      if (b.categoryId != null) category(b.categoryId);
      db.prepare(
        `UPDATE products SET name = ?, price = ?, category_id = ?, vat = ?, sort = ?, active = ?, stop = ?,
           barcode = ?, station = ?, cook_minutes = ?, marked = ?, measure = ?, measure_unit = ?, description = ? WHERE id = ?`,
      ).run(
        b.name !== undefined ? requiredText(b.name, 'название', 120) : p.name,
        b.price !== undefined ? kopecks(b.price, 'цена') : p.price,
        b.categoryId !== undefined ? b.categoryId : p.category_id,
        b.vat !== undefined ? vatValue(b.vat) : p.vat,
        b.sort !== undefined ? sortValue(b.sort) : p.sort,
        b.active !== undefined ? (b.active ? 1 : 0) : p.active,
        b.stop !== undefined ? (b.stop ? 1 : 0) : p.stop,
        b.barcode !== undefined ? barcodeValue(b.barcode, id) : p.barcode,
        b.station !== undefined ? stationValue(b.station) : p.station,
        b.cookMinutes !== undefined ? minutes(b.cookMinutes) : p.cook_minutes,
        b.marked !== undefined ? (b.marked ? 1 : 0) : p.marked,
        b.measure !== undefined ? measureValue(b.measure) : p.measure,
        b.measureUnit !== undefined ? unitValue(b.measureUnit) : p.measure_unit,
        b.description !== undefined ? optionalText(b.description, 500) : p.description,
        id,
      );
      setProductGroups(id, b.modifierGroupIds);
      return productView(id);
    },

    // Stop-list: taom vaqtincha tugadi (kassada kulrang, sotib bo'lmaydi).
    setStop(id, stop) {
      product(id);
      db.prepare('UPDATE products SET stop = ? WHERE id = ?').run(stop ? 1 : 0, id);
      return productView(id);
    },

    // O'chirilgan taom eski buyurtmalarda nomi bilan qoladi (order_items.name).
    deleteProduct(id) {
      product(id);
      db.prepare('UPDATE order_items SET product_id = NULL WHERE product_id = ?').run(id);
      db.prepare('DELETE FROM products WHERE id = ?').run(id);
    },

    productView,

    // --- Modifikatorlar ---
    createGroup({ name, min, max, sort }) {
      const lo = Number(min ?? 0);
      const hi = Number(max ?? 1);
      if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 0 || hi < 1 || lo > hi || hi > 20) {
        throw badRequest('Неверные мин./макс. количества');
      }
      const r = db.prepare('INSERT INTO modifier_groups (name, min_qty, max_qty, sort) VALUES (?, ?, ?, ?)')
        .run(requiredText(name, 'название', 60), lo, hi, sortValue(sort));
      return { id: Number(r.lastInsertRowid) };
    },
    updateGroup(id, { name, min, max, sort }) {
      const g = group(id);
      const lo = min !== undefined ? Number(min) : g.min_qty;
      const hi = max !== undefined ? Number(max) : g.max_qty;
      if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 0 || hi < 1 || lo > hi || hi > 20) {
        throw badRequest('Неверные мин./макс. количества');
      }
      db.prepare('UPDATE modifier_groups SET name = ?, min_qty = ?, max_qty = ?, sort = ? WHERE id = ?').run(
        name !== undefined ? requiredText(name, 'название', 60) : g.name, lo, hi,
        sort !== undefined ? sortValue(sort) : g.sort, id,
      );
      return { id };
    },
    deleteGroup(id) {
      group(id);
      db.prepare('DELETE FROM modifier_groups WHERE id = ?').run(id);
    },
    createModifier({ groupId, name, price, sort }) {
      group(Number(groupId));
      const r = db.prepare('INSERT INTO modifiers (group_id, name, price, sort) VALUES (?, ?, ?, ?)')
        .run(Number(groupId), requiredText(name, 'название', 60), kopecks(price ?? 0, 'цена'), sortValue(sort));
      return { id: Number(r.lastInsertRowid) };
    },
    updateModifier(id, { name, price, sort, active }) {
      const m = modifier(id);
      db.prepare('UPDATE modifiers SET name = ?, price = ?, sort = ?, active = ? WHERE id = ?').run(
        name !== undefined ? requiredText(name, 'название', 60) : m.name,
        price !== undefined ? kopecks(price, 'цена') : m.price,
        sort !== undefined ? sortValue(sort) : m.sort,
        active !== undefined ? (active ? 1 : 0) : m.active, id,
      );
      return { id };
    },
    deleteModifier(id) {
      modifier(id);
      db.prepare('DELETE FROM modifiers WHERE id = ?').run(id);
    },
  };
}
