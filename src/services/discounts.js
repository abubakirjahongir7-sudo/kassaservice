// Chegirmalar: qo'lda tanlanadigan, avtomatik (masalan "Happy hour" 15:00–17:00) va promokod.
import { badRequest, notFound } from '../errors.js';
import { kopecks, optionalText, requiredText } from '../money.js';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const view = (d) => ({
  id: d.id, name: d.name, kind: d.kind, value: d.value, mode: d.mode, promoCode: d.promo_code,
  days: d.days, timeFrom: d.time_from, timeTo: d.time_to, minTotal: d.min_total, active: Boolean(d.active),
});

// Hozir amal qiladimi (hafta kuni va vaqt oralig'i)
export function discountValidNow(d, date = new Date()) {
  if (!d.active) return false;
  const day = String(((date.getDay() + 6) % 7) + 1); // 1 = dushanba ... 7 = yakshanba
  if (!d.days.includes(day)) return false;
  if (d.time_from && d.time_to) {
    const t = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    const inside = d.time_from <= d.time_to ? t >= d.time_from && t < d.time_to : t >= d.time_from || t < d.time_to;
    if (!inside) return false;
  }
  return true;
}

export function discountAmount(d, subtotal) {
  if (subtotal < d.min_total) return 0;
  return d.kind === 'percent' ? Math.round((subtotal * Math.min(d.value, 100)) / 100) : Math.min(d.value, subtotal);
}

export function createDiscounts(db) {
  function row(id) {
    const d = db.prepare('SELECT * FROM discounts WHERE id = ?').get(id);
    if (!d) throw notFound('Скидка не найдена');
    return d;
  }
  function fields(b, prev = {}) {
    const f = {
      name: b.name !== undefined ? requiredText(b.name, 'название', 60) : prev.name,
      kind: b.kind ?? prev.kind,
      value: b.value !== undefined ? Number(b.value) : prev.value,
      mode: b.mode ?? prev.mode ?? 'manual',
      promo_code: b.promoCode !== undefined ? optionalText(b.promoCode, 30)?.toUpperCase() ?? null : prev.promo_code ?? null,
      days: b.days !== undefined ? String(b.days) : prev.days ?? '1234567',
      time_from: b.timeFrom !== undefined ? optionalText(b.timeFrom, 5) : prev.time_from ?? null,
      time_to: b.timeTo !== undefined ? optionalText(b.timeTo, 5) : prev.time_to ?? null,
      min_total: b.minTotal !== undefined ? kopecks(b.minTotal, 'мин. сумма') : prev.min_total ?? 0,
      active: b.active !== undefined ? (b.active ? 1 : 0) : prev.active ?? 1,
    };
    if (!['percent', 'amount'].includes(f.kind)) throw badRequest('Тип скидки: процент или сумма');
    if (!Number.isInteger(f.value) || f.value <= 0 || (f.kind === 'percent' && f.value > 100)) throw badRequest('Неверный размер скидки');
    if (!['manual', 'auto', 'promo'].includes(f.mode)) throw badRequest('Неверный вид скидки');
    if (f.mode === 'promo' && !f.promo_code) throw badRequest('Укажите промокод');
    if (f.promo_code && !/^[A-Z0-9А-ЯЁ_-]{2,30}$/.test(f.promo_code)) throw badRequest('Промокод: буквы и цифры');
    if (!/^[1-7]{1,7}$/.test(f.days)) throw badRequest('Неверные дни недели');
    if ((f.time_from && !TIME_RE.test(f.time_from)) || (f.time_to && !TIME_RE.test(f.time_to))) throw badRequest('Время — в формате ЧЧ:ММ');
    if (Boolean(f.time_from) !== Boolean(f.time_to)) throw badRequest('Укажите время «с» и «по»');
    if (f.promo_code && db.prepare('SELECT id FROM discounts WHERE promo_code = ? AND id <> ?').get(f.promo_code, prev.id ?? 0)) {
      throw badRequest('Такой промокод уже есть');
    }
    return f;
  }

  return {
    row,
    list({ all = false } = {}) {
      return db.prepare(`SELECT * FROM discounts ${all ? '' : 'WHERE active = 1'} ORDER BY mode, name`).all().map(view);
    },
    // Kassa uchun: hozir qo'lda berish mumkin bo'lgan chegirmalar
    manualNow() {
      return db.prepare("SELECT * FROM discounts WHERE mode = 'manual' AND active = 1").all().filter((d) => discountValidNow(d)).map(view);
    },
    autoNow() {
      return db.prepare("SELECT * FROM discounts WHERE mode = 'auto' AND active = 1").all().filter((d) => discountValidNow(d));
    },
    byPromo(code) {
      const c = String(code ?? '').trim().toUpperCase();
      const d = c && db.prepare("SELECT * FROM discounts WHERE mode = 'promo' AND promo_code = ?").get(c);
      if (!d || !discountValidNow(d)) throw badRequest('Промокод не найден или не действует');
      return d;
    },
    create(b) {
      const f = fields(b);
      const r = db.prepare(
        `INSERT INTO discounts (name, kind, value, mode, promo_code, days, time_from, time_to, min_total, active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(f.name, f.kind, f.value, f.mode, f.promo_code, f.days, f.time_from, f.time_to, f.min_total, f.active);
      return view(row(r.lastInsertRowid));
    },
    update(id, b) {
      const f = fields(b, row(id));
      db.prepare(
        `UPDATE discounts SET name = ?, kind = ?, value = ?, mode = ?, promo_code = ?, days = ?, time_from = ?,
           time_to = ?, min_total = ?, active = ? WHERE id = ?`,
      ).run(f.name, f.kind, f.value, f.mode, f.promo_code, f.days, f.time_from, f.time_to, f.min_total, f.active, id);
      return view(row(id));
    },
    remove(id) {
      row(id);
      db.prepare('DELETE FROM discounts WHERE id = ?').run(id);
    },
  };
}
