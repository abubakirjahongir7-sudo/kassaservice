// Yandex Eda bilan integratsiya ("API для интеграции сервиса Яндекс Еда", v1.0, pull-model).
// Yandex O'ZI bizning serverga murojaat qiladi: token oladi, menyu va stop-listni o'qiydi,
// buyurtma yaratadi, holatini so'raydi, bekor qiladi. Shuning uchun kassa serveri internetdan
// HTTPS orqali ochiq bo'lishi kerak (domen + Cloudflare Tunnel yoki server).
// Manzil: https://<domen>/api/yandex-eda  — shu manzilni Yandex menejeriga beriladi.
// Format Yandex'ning rasmiy Postman to'plami (Rest_for_partners) bo'yicha tekshirilgan.
import { randomBytes } from './random.js';
import { now } from '../sql.js';

const JSON_TYPE = 'application/json';
const T_COMPOSITION = 'application/vnd.eats.menu.composition.v2+json';
const T_AVAILABILITY = 'application/vnd.eats.menu.availability.v2+json';
const T_ORDER = 'application/vnd.eats.order.v2+json';

// Holatlar faqat oldinga yuradi; CANCELLED — istalgan holatdan
const FLOW = ['NEW', 'ACCEPTED_BY_RESTAURANT', 'COOKING', 'READY', 'TAKEN_BY_COURIER', 'DELIVERED'];
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const VAT = { vat0: 0, vat5: 5, vat7: 7, vat10: 10, vat20: 20, vat22: 22 };

// RFC 3339, mahalliy vaqt, soniya ulushlari bilan: 2026-10-27T12:00:27.870000+03:00
export function rfc3339(date = new Date()) {
  const p = (n, l = 2) => String(Math.abs(n)).padStart(l, '0');
  const off = -date.getTimezoneOffset();
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}:` +
    `${p(date.getSeconds())}.${p(date.getMilliseconds(), 3)}000${off >= 0 ? '+' : '-'}${p(Math.trunc(off / 60))}:${p(off % 60)}`;
}
const localToDate = (s) => new Date(String(s).replace(' ', 'T'));

const err = (status, description, code = status) => ({ status, body: [{ code, description }], contentType: JSON_TYPE });
const ok = (body, contentType = JSON_TYPE, status = 200) => ({ status, body, contentType });

export function createYandexEda(ctx, { orders }) {
  const { db } = ctx;
  const settings = () => ctx.settings();

  function log(req, out) {
    try {
      db.prepare('INSERT INTO integration_log (channel, method, path, status, request, response, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run('yandex', req.method, req.path, out.status, req.body ? JSON.stringify(req.body).slice(0, 20000) : null,
          out.body !== undefined ? JSON.stringify(out.body).slice(0, 20000) : null, now());
      db.prepare('DELETE FROM integration_log WHERE id <= (SELECT MAX(id) - 500 FROM integration_log)').run();
    } catch { /* jurnal ixtiyoriy */ }
  }

  // --- Kirish (OAuth 2.0 client credentials) ---
  function issueToken(body) {
    const s = settings();
    const id = String(body?.client_id ?? '');
    const secret = String(body?.client_secret ?? '');
    if (!s.yandex_client_id || !s.yandex_client_secret) return err(400, 'Интеграция с Яндекс Едой не настроена');
    if (id !== s.yandex_client_id || secret !== s.yandex_client_secret) return { status: 401, body: { reason: 'invalid client credentials' }, contentType: JSON_TYPE };
    const token = randomBytes(32);
    const expires = new Date(Date.now() + 24 * 3600 * 1000);
    db.prepare("DELETE FROM api_tokens WHERE client = 'yandex' AND expires_at < ?").run(now());
    db.prepare("INSERT INTO api_tokens (token, client, expires_at) VALUES (?, 'yandex', ?)").run(token, now(expires));
    return ok({ access_token: token, token_type: 'bearer', expires_in: 86400 });
  }
  function authorized(req) {
    const h = req.get('authorization') ?? '';
    const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
    if (!token) return false;
    return Boolean(db.prepare("SELECT 1 FROM api_tokens WHERE token = ? AND client = 'yandex' AND expires_at > ?").get(token, now()));
  }

  const rid = () => settings().yandex_restaurant_id;
  const rubles = (kop) => Math.round(kop / 100);

  // --- Menyu ---
  function composition() {
    const cats = db.prepare('SELECT * FROM categories WHERE active = 1 ORDER BY sort, id').all();
    const prods = db.prepare('SELECT * FROM products WHERE active = 1 AND price > 0 ORDER BY sort, id').all();
    const groupsOf = db.prepare(
      `SELECT g.* FROM product_modifier_groups pg JOIN modifier_groups g ON g.id = pg.group_id
       WHERE pg.product_id = ? ORDER BY g.sort, g.id`,
    );
    const modsOf = db.prepare('SELECT * FROM modifiers WHERE group_id = ? AND active = 1 ORDER BY sort, id');
    return {
      categories: cats.map((c, i) => ({ id: String(c.id), name: c.name, sortOrder: c.sort || i + 1 })),
      items: prods.filter((p) => cats.some((c) => c.id === p.category_id)).map((p, i) => {
        const item = {
          id: String(p.id),
          categoryId: String(p.category_id),
          name: p.name,
          price: rubles(p.price),
          measure: p.measure > 0 ? p.measure : 1,
          measureUnit: p.measure_unit === 'мл' ? 'мл' : 'г',
          sortOrder: p.sort || i + 1,
          modifierGroups: groupsOf.all(p.id).map((g) => ({
            id: `g${g.id}`,
            name: g.name,
            minSelectedModifiers: g.min_qty,
            maxSelectedModifiers: Math.min(255, g.max_qty),
            sortOrder: g.sort || 100,
            modifiers: modsOf.all(g.id).map((m) => ({
              id: `m${m.id}`, name: m.name, price: rubles(m.price), minAmount: 0, maxAmount: Math.min(255, g.max_qty),
            })),
          })),
        };
        if (p.description) item.description = p.description;
        // Rasm: internetdan ochiladigan to'liq manzil kerak (Sozlamalar → public_url)
        if (p.image && settings().public_url) item.images = [{ hash: p.image.replace(/\.\w+$/, ''), url: `${settings().public_url}/img/${p.image}` }];
        if (VAT[p.vat]) item.vat = VAT[p.vat];
        return item;
      }),
      lastChange: rfc3339(),
    };
  }
  function availability() {
    return {
      items: db.prepare('SELECT id FROM products WHERE active = 1 AND stop = 1').all().map((p) => ({ itemId: String(p.id), stock: 0 })),
      modifiers: [],
    };
  }

  // --- Buyurtma ---
  const findOrder = (orderId) => {
    const n = Number(orderId);
    if (!Number.isInteger(n) || n <= 0) return null;
    return db.prepare("SELECT * FROM orders WHERE id = ? AND source = 'yandex'").get(n) ?? null;
  };

  async function createOrder(b) {
    if (!b || typeof b !== 'object') return err(400, 'Пустой заказ');
    if (!b.eatsId) return err(400, 'Нет eatsId');
    if (String(b.restaurantId) !== rid()) return err(400, `Неизвестный ресторан ${b.restaurantId}`);
    if (!Array.isArray(b.items) || b.items.length === 0) return err(400, 'В заказе нет позиций');
    const discriminator = ['yandex', 'marketplace', 'pickup'].includes(b.discriminator) ? b.discriminator : 'yandex';

    // Takroriy buyurtma (idempotentlik eatsId bo'yicha)
    const dup = db.prepare("SELECT id FROM orders WHERE source = 'yandex' AND external_id = ?").get(String(b.eatsId));
    if (dup) return ok({ result: 'OK', orderId: String(dup.id) });

    const unavailable = {};
    const items = [];
    for (const it of b.items) {
      const p = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(it.id));
      if (!p || !p.active) return err(400, `Блюдо ${it.id} не найдено в меню`);
      if (p.stop) { unavailable[String(p.id)] = p.name; continue; }
      const modifiers = (Array.isArray(it.modifications) ? it.modifications : []).map((m) => {
        const mod = db.prepare('SELECT * FROM modifiers WHERE id = ?').get(Number(String(m.id).replace(/^m/, '')));
        return { id: mod?.id ?? null, name: String(m.name ?? mod?.name ?? ''), price: Math.round(Number(m.price || 0) * 100), qty: Number(m.quantity) || 1 };
      });
      items.push({
        productId: p.id,
        name: p.name,
        // Yandex narxi — modifikatorlar bilan, bitta pozitsiya uchun, rublda
        price: Math.round(Number(it.price || 0) * 100),
        qty: Math.max(1, Math.round(Number(it.quantity) || 1)),
        modifiers,
      });
    }
    if (Object.keys(unavailable).length) {
      return ok({
        type: 'unavailable_goods',
        message: `На данный момент товар недоступен для заказа: ${Object.values(unavailable).join(', ')}`,
        goods: unavailable,
      }, JSON_TYPE, 406);
    }
    const d = b.deliveryInfo ?? {};
    const pay = b.paymentInfo ?? {};
    const subtotal = items.reduce((a, l) => a + l.price * l.qty, 0);
    const itemsCost = Math.round(Number(pay.itemsCost ?? subtotal / 100) * 100);
    const when = d.courierArrivementDate || d.deliveryDate || d.clientArrivementDate;
    const notes = [
      b.comment,
      discriminator === 'yandex' ? 'Курьер Яндекса' : discriminator === 'pickup' ? 'Самовывоз' : 'Наша доставка',
      when ? `к ${new Date(when).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : null,
      d.pickupCode ? `Код курьера: ${d.pickupCode}` : null,
      pay.paymentType === 'CASH' ? `Оплата наличными${pay.change ? `, сдача с ${pay.change} ₽` : ''}` : null,
      b.persons ? `Приборов: ${b.persons}` : null,
    ].filter(Boolean).join(' · ');

    const auto = settings().yandex_auto_accept === '1';
    const { order } = await orders.createExternal('yandex', {
      externalId: String(b.eatsId),
      items,
      paid: pay.paymentType !== 'CASH',
      orderType: discriminator === 'pickup' ? 'takeaway' : 'delivery',
      ourCourier: discriminator === 'marketplace',
      comment: notes,
      clientName: d.clientName,
      clientPhone: d.realPhoneNumber || d.phoneNumber,
      address: d.deliveryAddress?.full,
      discount: Math.max(0, subtotal - itemsCost),
      extStatus: auto ? 'ACCEPTED_BY_RESTAURANT' : 'NEW',
      extData: b,
    });
    return ok({ result: 'OK', orderId: String(order.id) });
  }

  // Bizning holatdan Yandex holatiga
  function statusOf(o) {
    if (o.status === 'cancelled') return 'CANCELLED';
    const data = o.ext_data ? JSON.parse(o.ext_data) : {};
    let s = o.ext_status || 'NEW';
    const kitchen = { cooking: 'COOKING', ready: 'READY' }[o.status];
    if (o.status === 'done') {
      if (data.discriminator === 'yandex') s = maxStatus(s, 'TAKEN_BY_COURIER');
      else s = maxStatus(s, data.discriminator === 'marketplace' && o.delivery_status !== 'delivered' ? 'TAKEN_BY_COURIER' : 'DELIVERED');
    }
    if (o.delivery_status === 'on_way') s = maxStatus(s, 'TAKEN_BY_COURIER');
    if (o.delivery_status === 'delivered') s = maxStatus(s, 'DELIVERED');
    if (kitchen && s !== 'NEW') s = maxStatus(s, kitchen);
    return s;
  }
  const maxStatus = (a, b) => (FLOW.indexOf(b) > FLOW.indexOf(a) ? b : a);

  function schedule() {
    const [start, end] = settings().yandex_schedule.split('-');
    return Object.fromEntries(DAYS.map((d) => [d, [{ start, end }]]));
  }

  // --- So'rovlarni yo'naltirish ---
  async function route(req) {
    const path = req.path.replace(/^\/yandex-eda/, '') || '/';
    const m = req.method;
    if (m === 'POST' && path === '/security/oauth/token') return issueToken(req.body);
    if (!authorized(req)) return { status: 401, body: { reason: 'invalid or expired token' }, contentType: JSON_TYPE };

    let r;
    if (m === 'GET' && path === '/restaurants') {
      const s = settings();
      return ok({ places: [{ id: rid(), title: s.company_name, address: s.yandex_address || s.company_name }] });
    }
    if (m === 'GET' && path === '/restaurants/availability') return ok({ places: [{ id: rid(), enabled: true }] });
    if ((r = /^\/menu\/([^/]+)\/(composition|availability)$/.exec(path)) && m === 'GET') {
      if (decodeURIComponent(r[1]) !== rid()) return err(404, 'Ресторан не найден');
      return r[2] === 'composition' ? ok(composition(), T_COMPOSITION) : ok(availability(), T_AVAILABILITY);
    }
    if ((r = /^\/places\/([^/]+)\/schedule$/.exec(path)) && m === 'GET') {
      if (decodeURIComponent(r[1]) !== rid()) return err(404, 'Ресторан не найден');
      return ok(schedule());
    }
    if (m === 'POST' && path === '/order') return createOrder(req.body);

    if ((r = /^\/order\/([^/]+)(\/status|\/courier)?$/.exec(path))) {
      const o = findOrder(decodeURIComponent(r[1]));
      if (!o) return err(404, 'Заказ не найден');
      const sub = r[2];
      if (!sub && m === 'GET') return ok(o.ext_data ? JSON.parse(o.ext_data) : {}, T_ORDER);
      if (!sub && m === 'PUT') return err(422, 'Изменение заказа не поддерживается — отмените и создайте заново');
      if (!sub && m === 'DELETE') {
        await orders.cancelExternal(o.id, `Яндекс: ${String(req.body?.comment || 'отмена').slice(0, 180)}`);
        return { status: 200, body: undefined, contentType: JSON_TYPE };
      }
      if (sub === '/status' && m === 'GET') {
        return ok({ status: statusOf(o), comment: '', updatedAt: rfc3339(localToDate(o.ready_at || o.paid_at || o.created_at)) });
      }
      if (sub === '/status' && m === 'PUT') {
        const st = req.body?.status;
        if (st === 'CANCELLED') await orders.cancelExternal(o.id, `Яндекс: ${String(req.body?.reason || req.body?.comment || 'отмена').slice(0, 180)}`);
        else if (st === 'TAKEN_BY_COURIER' || st === 'DELIVERED') {
          orders.setExtStatus(o.id, maxStatus(o.ext_status || 'NEW', st));
          if (o.status !== 'done' && o.status !== 'cancelled') await orders.setStatus(o.id, 'done');
        } else return err(400, 'Неизвестный статус');
        return { status: 204, body: undefined, contentType: JSON_TYPE };
      }
      if (sub === '/courier' && m === 'PUT') {
        const data = o.ext_data ? JSON.parse(o.ext_data) : {};
        data.courier = req.body ?? null;
        db.prepare('UPDATE orders SET ext_data = ? WHERE id = ?').run(JSON.stringify(data), o.id);
        ctx.bus.emit('order', orders.get(o.id));
        return { status: 204, body: undefined, contentType: JSON_TYPE };
      }
    }
    return err(404, 'Метод не найден');
  }

  return {
    composition,
    availability,
    statusOf,
    async handle(req) {
      let out;
      try {
        out = await route(req);
      } catch (e) {
        ctx.log?.error?.(e);
        out = e.status && e.status < 500 ? err(e.status, e.message) : err(500, `Внутренняя ошибка: ${e.message}`);
      }
      log(req, out);
      return out;
    },
    // Admin panel uchun: Yandex buyurtmasini qo'lda qabul qilish
    accept(id) {
      const o = findOrder(id);
      if (!o) return null;
      return orders.setExtStatus(o.id, maxStatus(o.ext_status || 'NEW', 'ACCEPTED_BY_RESTAURANT'));
    },
    journal(limit = 100) {
      return db.prepare("SELECT * FROM integration_log WHERE channel = 'yandex' ORDER BY id DESC LIMIT ?").all(limit);
    },
  };
}
