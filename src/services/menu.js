// Menyu: kategoriyalar va taomlar (nomi, narxi, QQS).
import { badRequest, notFound } from '../errors.js';
import { kopecks, requiredText, VAT_TYPES } from '../money.js';

const toCategory = (c) => ({ id: c.id, name: c.name, sort: c.sort, active: Boolean(c.active) });
const toProduct = (p) => ({
  id: p.id, categoryId: p.category_id, name: p.name, price: p.price,
  vat: p.vat, sort: p.sort, active: Boolean(p.active),
});

export function createMenu(db) {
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
  const sortValue = (v) => (v === undefined || v === null || v === '' ? 0 : Number.parseInt(v, 10) || 0);
  function vatValue(v) {
    if (v === undefined) return 'none';
    if (!VAT_TYPES.includes(v)) throw badRequest('Неверная ставка НДС');
    return v;
  }

  return {
    // activeOnly = true — kassa uchun (faqat sotuvdagi taomlar)
    get({ activeOnly = false } = {}) {
      const where = activeOnly ? 'WHERE active = 1' : '';
      const categories = db.prepare(`SELECT * FROM categories ${where} ORDER BY sort, name`).all().map(toCategory);
      let products = db.prepare(`SELECT * FROM products ${where} ORDER BY sort, name`).all().map(toProduct);
      if (activeOnly) {
        const ids = new Set(categories.map((c) => c.id));
        products = products.filter((p) => p.categoryId === null || ids.has(p.categoryId));
      }
      return { categories, products };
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

    createProduct({ name, price, categoryId, vat, sort }) {
      if (categoryId != null) category(categoryId);
      const r = db.prepare(
        'INSERT INTO products (name, price, category_id, vat, sort) VALUES (?, ?, ?, ?, ?)',
      ).run(requiredText(name, 'название', 120), kopecks(price, 'цена'), categoryId ?? null, vatValue(vat), sortValue(sort));
      return toProduct(product(r.lastInsertRowid));
    },

    updateProduct(id, { name, price, categoryId, vat, sort, active }) {
      const p = product(id);
      if (categoryId != null) category(categoryId);
      db.prepare(
        'UPDATE products SET name = ?, price = ?, category_id = ?, vat = ?, sort = ?, active = ? WHERE id = ?',
      ).run(
        name !== undefined ? requiredText(name, 'название', 120) : p.name,
        price !== undefined ? kopecks(price, 'цена') : p.price,
        categoryId !== undefined ? categoryId : p.category_id,
        vat !== undefined ? vatValue(vat) : p.vat,
        sort !== undefined ? sortValue(sort) : p.sort,
        active !== undefined ? (active ? 1 : 0) : p.active,
        id,
      );
      return toProduct(product(id));
    },

    // O'chirilgan taom eski buyurtmalarda nomi bilan qoladi (order_items.name).
    deleteProduct(id) {
      product(id);
      db.prepare('UPDATE order_items SET product_id = NULL WHERE product_id = ?').run(id);
      db.prepare('DELETE FROM products WHERE id = ?').run(id);
    },
  };
}
