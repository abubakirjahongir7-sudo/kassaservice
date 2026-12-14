// API: barcha manzillar va ularning ishi. Express'ga bog'liq emas —
// shu fayl ham haqiqiy serverda (app.js), ham brauzerdagi demoda (demo/) ishlatiladi.
import QRCode from 'qrcode';
import { AppError } from './errors.js';
import { EventBus } from './events.js';
import { now } from './sql.js';
import { loadSettings, publicSettings, saveSettings, permsOf, PERMISSIONS } from './services/settings.js';
import { createAuth } from './services/auth.js';
import { createMenu } from './services/menu.js';
import { createShifts } from './services/shifts.js';
import { createOrders } from './services/orders.js';
import { createReports, createExpenses } from './services/reports.js';
import { createCustomers } from './services/customers.js';
import { createDiscounts } from './services/discounts.js';
import { createTables } from './services/tables.js';
import { createStock } from './services/stock.js';
import { createStaff } from './services/staff.js';
import { createFiscal } from './adapters/fiscal/index.js';
import { createTerminal } from './adapters/terminal/index.js';
import { createSbp } from './adapters/sbp/index.js';
import { createYandex } from './adapters/yandex/index.js';
import { createKitchenPrinter } from './adapters/printer/index.js';
import { createTelegram, dailyReportText } from './adapters/telegram/index.js';

// Javob holat kodi 200 dan farq qilsa: return reply(201, body). Matn (CSV) uchun: raw(text, type, filename)
class Reply {
  constructor(status, body, extra = {}) { this.status = status; this.body = body; Object.assign(this, extra); }
}
const reply = (status, body) => new Reply(status, body);
const raw = (text, contentType, filename) => new Reply(200, text, { raw: true, contentType, filename });

// Kim kira oladi. Admin hamma joyga kira oladi.
const ACCESS = {
  public: null,
  cashier: ['cashier'],
  kitchen: ['cashier', 'kitchen'],
  courier: ['cashier', 'courier'],
  staff: ['cashier', 'kitchen', 'courier'],
  admin: [],
};

const todayStr = () => now().slice(0, 10);

/**
 * @param {object} opts
 * @param {object} opts.db  node:sqlite DatabaseSync (yoki shu ko'rinishdagi obyekt), SCHEMA allaqachon yaratilgan
 * @param {object} [opts.backup] { run(), list() } — zaxira nusxa (faqat serverda)
 */
export function createApi({ db, sbpOptions, log = console, backup = null, fetchImpl } = {}) {
  const bus = new EventBus();

  // Sozlamalar o'zgarganda uskuna drayverlari qaytadan yaratiladi.
  let settings = loadSettings(db);
  let adapters = null;
  function buildAdapters() {
    adapters = {
      fiscal: createFiscal(settings),
      terminal: createTerminal(settings),
      sbp: createSbp(settings, sbpOptions),
      yandex: createYandex(settings, { log }),
      kitchenPrinter: createKitchenPrinter(settings, { log }),
      telegram: createTelegram(settings, { fetchImpl }),
    };
  }
  buildAdapters();

  const ctx = { db, bus, log, settings: () => settings, adapters: () => adapters };
  const auth = createAuth(db);
  const menu = createMenu(db);
  const shifts = createShifts(ctx);
  const customers = createCustomers(db);
  const discounts = createDiscounts(db);
  const tables = createTables(db);
  const stock = createStock(ctx);
  const staff = createStaff(db);
  const orders = createOrders(ctx, { customers, discounts, stock });
  const reports = createReports(db);
  const expenses = createExpenses(db);
  const defaultPin = auth.ensureDefaultAdmin();

  const id = (req, key = 'id') => {
    const n = Number(req.params[key]);
    if (!Number.isInteger(n) || n <= 0) throw new AppError(400, 'Неверный id');
    return n;
  };
  const body = (req) => req.body ?? {};
  const hasPerm = (user, p) => permsOf(settings, user.role).includes(p);

  // Huquqni tekshirish. Yo'q bo'lsa — kassa "X-Override-Pin" (admin yoki huquqi bor xodim PIN-kodi) bilan qayta yuboradi.
  function perm(req, p) {
    if (hasPerm(req.user, p)) return req.user;
    const pin = req.get('x-override-pin');
    if (pin) {
      const u = auth.byPin(pin);
      if (u && hasPerm(u, p)) return u;
      throw new AppError(403, 'Этот PIN не даёт такого права', { code: 'need_permission', perm: p, title: PERMISSIONS[p] });
    }
    throw new AppError(403, `Нужно разрешение: ${PERMISSIONS[p]}`, { code: 'need_permission', perm: p, title: PERMISSIONS[p] });
  }

  const routes = [];
  const route = (method, path, access, handler) => {
    const keys = [];
    const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, path, access, handler, re, keys });
  };

  // --- Kirish ---
  route('POST', '/auth/login', 'public', (req) => {
    const r = auth.login(body(req).pin, req.ip);
    return { ...r, perms: permsOf(settings, r.user.role) };
  });
  route('POST', '/auth/logout', 'staff', (req) => { auth.logout(req.token); return { ok: true }; });
  route('GET', '/auth/me', 'staff', (req) => ({ user: req.user, perms: permsOf(settings, req.user.role) }));
  route('POST', '/auth/check-pin', 'staff', (req) => {
    const u = auth.byPin(body(req).pin);
    if (!u) throw new AppError(401, 'Неверный PIN');
    return { user: u, perms: permsOf(settings, u.role) };
  });

  // --- Menyu ---
  route('GET', '/menu', 'staff', (req) => {
    const all = req.query.all === '1' && req.user.role === 'admin';
    return menu.get({ activeOnly: !all, withCost: all });
  });
  route('POST', '/categories', 'cashier', (req) => { perm(req, 'menu_edit'); return reply(201, menu.createCategory(body(req))); });
  route('PATCH', '/categories/:id', 'cashier', (req) => { perm(req, 'menu_edit'); return menu.updateCategory(id(req), body(req)); });
  route('DELETE', '/categories/:id', 'cashier', (req) => { perm(req, 'menu_edit'); menu.deleteCategory(id(req)); return { ok: true }; });
  route('POST', '/products', 'cashier', (req) => { perm(req, 'menu_edit'); return reply(201, menu.createProduct(body(req))); });
  route('PATCH', '/products/:id', 'cashier', (req) => { perm(req, 'menu_edit'); return menu.updateProduct(id(req), body(req)); });
  route('DELETE', '/products/:id', 'cashier', (req) => { perm(req, 'menu_edit'); menu.deleteProduct(id(req)); return { ok: true }; });
  route('PATCH', '/products/:id/stop', 'kitchen', (req) => {
    perm(req, 'stoplist');
    const p = menu.setStop(id(req), Boolean(body(req).stop));
    bus.emit('menu', { productId: p.id, stop: p.stop });
    return p;
  });
  route('POST', '/modifier-groups', 'cashier', (req) => { perm(req, 'menu_edit'); return reply(201, menu.createGroup(body(req))); });
  route('PATCH', '/modifier-groups/:id', 'cashier', (req) => { perm(req, 'menu_edit'); return menu.updateGroup(id(req), body(req)); });
  route('DELETE', '/modifier-groups/:id', 'cashier', (req) => { perm(req, 'menu_edit'); menu.deleteGroup(id(req)); return { ok: true }; });
  route('POST', '/modifiers', 'cashier', (req) => { perm(req, 'menu_edit'); return reply(201, menu.createModifier(body(req))); });
  route('PATCH', '/modifiers/:id', 'cashier', (req) => { perm(req, 'menu_edit'); return menu.updateModifier(id(req), body(req)); });
  route('DELETE', '/modifiers/:id', 'cashier', (req) => { perm(req, 'menu_edit'); menu.deleteModifier(id(req)); return { ok: true }; });

  // --- Zallar va stollar ---
  route('GET', '/tables', 'courier', (req) => tables.list({ all: req.query.all === '1' }));
  route('POST', '/halls', 'admin', (req) => reply(201, tables.createHall(body(req))));
  route('PATCH', '/halls/:id', 'admin', (req) => tables.updateHall(id(req), body(req)));
  route('DELETE', '/halls/:id', 'admin', (req) => { tables.deleteHall(id(req)); return { ok: true }; });
  route('POST', '/tables', 'admin', (req) => reply(201, tables.createTable(body(req))));
  route('PATCH', '/tables/:id', 'admin', (req) => tables.updateTable(id(req), body(req)));
  route('DELETE', '/tables/:id', 'admin', (req) => { tables.deleteTable(id(req)); return { ok: true }; });

  // --- Smena ---
  route('GET', '/shifts/current', 'cashier', () => ({ shift: shifts.currentView() }));
  route('POST', '/shifts/open', 'cashier', (req) => shifts.open(body(req), req.user));
  route('POST', '/shifts/x-report', 'cashier', (req) => shifts.xReport(req.user));
  route('POST', '/shifts/close', 'cashier', (req) => {
    const open = orders.open().filter((o) => o.source === 'pos');
    if (open.length && !body(req).force) {
      throw new AppError(409, `Есть неоплаченные заказы (${open.length}). Оплатите или отмените их`, { code: 'open_orders' });
    }
    return shifts.close(req.user);
  });
  route('POST', '/shifts/cash', 'cashier', (req) => shifts.cashOp(body(req), perm(req, 'cash_ops')));
  route('GET', '/shifts', 'admin', () => shifts.list());
  route('GET', '/shifts/:id', 'admin', (req) => {
    const s = shifts.get(id(req));
    if (!s) throw new AppError(404, 'Смена не найдена');
    return { ...s, cashOps: shifts.cashOps(s.shiftId) };
  });

  // --- To'lov sozlamalari (kassa ekrani uchun) ---
  route('GET', '/payments/config', 'cashier', () => ({
    terminal: { driver: adapters.terminal.name, requiresConfirmation: adapters.terminal.requiresConfirmation },
    sbp: { driver: adapters.sbp.name },
    fiscal: { driver: adapters.fiscal.name },
  }));
  // --- QR (SBP) ---
  route('POST', '/payments/sbp', 'cashier', async (req) => {
    const amount = Number(body(req).amount);
    if (!Number.isInteger(amount) || amount <= 0) throw new AppError(400, 'Неверная сумма');
    const payment = await adapters.sbp.create({ amount, description: settings.company_name });
    const qrSvg = await QRCode.toString(payment.qrPayload, { type: 'svg', margin: 1 });
    bus.emit('display', { qr: qrSvg, amount });
    return { ...payment, qrSvg };
  });
  route('GET', '/payments/sbp/:pid', 'cashier', (req) => adapters.sbp.status(req.params.pid));
  route('POST', '/payments/sbp/:pid/cancel', 'cashier', (req) => adapters.sbp.cancel(req.params.pid));

  // --- Chegirmalar ---
  route('GET', '/discounts', 'cashier', (req) => (req.query.all === '1' && req.user.role === 'admin' ? discounts.list({ all: true }) : discounts.manualNow()));
  route('POST', '/discounts', 'admin', (req) => reply(201, discounts.create(body(req))));
  route('PATCH', '/discounts/:id', 'admin', (req) => discounts.update(id(req), body(req)));
  route('DELETE', '/discounts/:id', 'admin', (req) => { discounts.remove(id(req)); return { ok: true }; });

  // --- Mijozlar ---
  route('GET', '/customers', 'courier', (req) => customers.search(req.query.q));
  route('POST', '/customers', 'cashier', (req) => reply(201, customers.create(body(req))));
  route('GET', '/customers/:id', 'cashier', (req) => customers.get(id(req)));
  route('PATCH', '/customers/:id', 'cashier', (req) => {
    const b = body(req);
    if (b.bonusAdjust && req.user.role !== 'admin') throw new AppError(403, 'Бонусы меняет только администратор');
    return customers.update(id(req), b);
  });

  // --- Buyurtmalar ---
  // Chegirma (qo'lda) huquq talab qiladi; promokod va avtomatik chegirmalar — yo'q.
  const discountOk = (req) => { if (body(req).discountId) perm(req, 'discount'); return { canDiscount: true }; };
  route('POST', '/orders/quote', 'cashier', (req) => orders.quote(body(req), discountOk(req)));
  route('POST', '/orders', 'cashier', async (req) => reply(201, await orders.createPos(body(req), req.user, discountOk(req))));
  route('GET', '/orders', 'courier', (req) => {
    // Kassir faqat joriy smenani va ochiq buyurtmalarni ko'radi, admin — hammasini.
    if (req.user.role !== 'admin') {
      const s = shifts.current();
      return s ? orders.list({ shiftId: s.id, limit: 500 }) : [];
    }
    return orders.list(req.query);
  });
  route('GET', '/orders/open', 'courier', () => orders.open());
  route('GET', '/orders/:id', 'courier', (req) => orders.get(id(req)));
  route('PATCH', '/orders/:id', 'cashier', (req) => orders.update(id(req), body(req)));
  route('POST', '/orders/:id/pay', 'cashier', async (req) => orders.pay(id(req), body(req), req.user, discountOk(req)));
  route('POST', '/orders/:id/items', 'cashier', (req) => orders.addItems(id(req), body(req).items));
  route('POST', '/orders/:id/items/:itemId/remove', 'cashier', (req) => {
    perm(req, 'cancel');
    return orders.removeItem(id(req), id(req, 'itemId'), body(req));
  });
  route('POST', '/orders/:id/split', 'cashier', (req) => orders.split(id(req), body(req), req.user));
  route('POST', '/orders/:id/cancel', 'cashier', (req) => { perm(req, 'cancel'); return orders.cancel(id(req), body(req)); });
  route('POST', '/orders/:id/fiscal-retry', 'cashier', (req) => orders.retryFiscal(id(req), req.user));
  route('POST', '/orders/:id/refund', 'cashier', (req) => orders.refund(id(req), body(req), perm(req, 'refund')));

  // --- Mijoz ekrani (ikkinchi monitor): kassa savatini ko'rsatadi ---
  route('POST', '/display', 'cashier', (req) => {
    const b = body(req);
    bus.emit('display', {
      items: Array.isArray(b.items) ? b.items.slice(0, 50).map((i) => ({ name: String(i.name ?? '').slice(0, 80), qty: Number(i.qty) || 0, sum: Number(i.sum) || 0 })) : [],
      subtotal: Number(b.subtotal) || 0, discount: Number(b.discount) || 0, total: Number(b.total) || 0,
      message: b.message ? String(b.message).slice(0, 120) : null,
    });
    return { ok: true };
  });

  // --- Oshxona ---
  route('GET', '/kitchen/orders', 'kitchen', () => orders.kitchen());
  route('PATCH', '/kitchen/orders/:id', 'kitchen', (req) => orders.setStatus(id(req), body(req).status));

  // --- Yetkazib berish ---
  route('GET', '/delivery', 'courier', (req) => orders.deliveries({ courierId: req.user.role === 'courier' ? req.user.id : null }));
  route('PATCH', '/delivery/:id', 'courier', (req) => {
    const b = body(req);
    if (req.user.role === 'courier') {
      const o = orders.get(id(req));
      if (o.courierId && o.courierId !== req.user.id) throw new AppError(403, 'Это заказ другого курьера');
      return orders.setDelivery(id(req), { status: b.status, courierId: b.status ? req.user.id : undefined });
    }
    return orders.setDelivery(id(req), b);
  });
  route('GET', '/couriers', 'cashier', () => auth.listUsers().filter((u) => u.active && u.role === 'courier'));

  // --- Sayt orqali buyurtma (ochiq, kirishsiz) ---
  const siteHits = new Map();
  const siteOn = () => { if (settings.site_orders !== '1') throw new AppError(404, 'Онлайн-заказ выключен'); };
  route('GET', '/public/menu', 'public', () => {
    siteOn();
    const m = menu.get({ activeOnly: true });
    return {
      company: settings.company_name,
      deliveryFee: Number(settings.delivery_fee) || 0,
      categories: m.categories,
      products: m.products.filter((p) => !p.stop).map(({ id: pid, categoryId, name, price, modifierGroupIds }) => ({ id: pid, categoryId, name, price, modifierGroupIds })),
      modifierGroups: m.modifierGroups,
    };
  });
  route('POST', '/public/orders', 'public', async (req) => {
    siteOn();
    const key = req.ip ?? 'x';
    const hits = (siteHits.get(key) ?? []).filter((t) => Date.now() - t < 600000);
    if (hits.length >= 10) throw new AppError(429, 'Слишком много заказов. Позвоните нам');
    siteHits.set(key, [...hits, Date.now()]);
    const o = await orders.createSite(body(req));
    return reply(201, { ok: true, number: o.number, total: o.total });
  });

  // --- Yandex ---
  // Yandex serveri shu manzilga buyurtma yuboradi (kalit sozlamalarda).
  route('POST', '/integrations/yandex/orders', 'public', async (req) => {
    if (!adapters.yandex.verify(req)) throw new AppError(401, 'Unauthorized');
    const result = await orders.createExternal('yandex', adapters.yandex.toOrder(body(req)));
    return reply(result.duplicate ? 200 : 201, { ok: true, orderId: result.order.id });
  });
  // Sinov uchun: admin panelda "Тестовый заказ Яндекса" tugmasi.
  route('POST', '/integrations/yandex/test-order', 'admin', async () => {
    const products = db.prepare('SELECT * FROM products WHERE active = 1 ORDER BY RANDOM() LIMIT 2').all();
    if (products.length === 0) throw new AppError(400, 'Сначала добавьте блюда в меню');
    const result = await orders.createExternal('yandex', {
      externalId: `TEST-${Date.now()}`,
      comment: 'Тестовый заказ',
      items: products.map((p, i) => ({ name: p.name, price: p.price, qty: i + 1 })),
    });
    return reply(201, result.order);
  });

  // --- Telegram hisobot ---
  async function sendDailyReport(date = todayStr()) {
    const text = dailyReportText(settings.company_name, reports.daily(date));
    await adapters.telegram.send(text);
    return { ok: true, text };
  }
  route('POST', '/integrations/telegram/test', 'admin', async () => {
    try { return await sendDailyReport(); } catch (e) { throw new AppError(502, e.message); }
  });

  // --- Ombor ---
  route('GET', '/ingredients', 'admin', (req) => stock.list({ all: req.query.all === '1' }));
  route('POST', '/ingredients', 'admin', (req) => reply(201, stock.create(body(req))));
  route('PATCH', '/ingredients/:id', 'admin', (req) => stock.update(id(req), body(req)));
  route('DELETE', '/ingredients/:id', 'admin', (req) => { stock.remove(id(req)); return { ok: true }; });
  route('GET', '/recipes/:kind/:id', 'admin', (req) => stock.recipe(req.params.kind, id(req)));
  route('PUT', '/recipes/:kind/:id', 'admin', (req) => stock.setRecipe(req.params.kind, id(req), body(req).lines));
  route('GET', '/supplies', 'admin', () => stock.supplies());
  route('POST', '/supplies', 'admin', (req) => reply(201, stock.supply(body(req), req.user)));
  route('POST', '/stock/writeoff', 'admin', (req) => stock.writeoff(body(req), req.user));
  route('POST', '/stock/inventory', 'admin', (req) => stock.inventory(body(req), req.user));
  route('GET', '/stock/moves', 'admin', (req) => stock.moves(req.query));

  // --- Hisobotlar va xarajatlar ---
  route('GET', '/reports/daily', 'admin', (req) => reports.daily(req.query.date));
  route('GET', '/reports/monthly', 'admin', (req) => reports.monthly(req.query.month));
  route('GET', '/reports/range', 'admin', (req) => reports.range(req.query.from, req.query.to));
  route('GET', '/reports/export', 'admin', (req) => {
    const { kind, from, to } = req.query;
    return raw(reports.exportCsv(kind, from, to), 'text/csv; charset=utf-8', `kassapro-${kind}-${from}-${to}.csv`);
  });
  route('GET', '/reports/payroll', 'admin', (req) => staff.payroll(req.query.from, req.query.to));
  route('GET', '/expenses', 'admin', (req) => expenses.list(req.query));
  route('GET', '/expenses/categories', 'admin', () => expenses.categories());
  route('POST', '/expenses', 'admin', (req) => reply(201, expenses.create(body(req))));
  route('PATCH', '/expenses/:id', 'admin', (req) => expenses.update(id(req), body(req)));
  route('DELETE', '/expenses/:id', 'admin', (req) => { expenses.remove(id(req)); return { ok: true }; });

  // --- Ish vaqti: har qanday ekranda PIN bilan "Пришёл / Ушёл" ---
  route('POST', '/timeclock/punch', 'staff', (req) => {
    const u = body(req).pin ? auth.byPin(body(req).pin) : req.user;
    if (!u) throw new AppError(401, 'Неверный PIN');
    return staff.punch(u);
  });
  route('GET', '/timeclock', 'admin', () => staff.onShiftNow());

  // --- Xodimlar va sozlamalar ---
  route('GET', '/users', 'admin', () => auth.listUsers());
  route('POST', '/users', 'admin', (req) => reply(201, auth.createUser(body(req))));
  route('PATCH', '/users/:id', 'admin', (req) => auth.updateUser(id(req), body(req)));
  route('GET', '/permissions', 'admin', () => PERMISSIONS);
  route('GET', '/settings', 'staff', (req) => {
    const pub = publicSettings(settings);
    if (req.user.role === 'admin') return pub;
    return {
      company_name: pub.company_name, delivery_fee: pub.delivery_fee, bonus_percent: pub.bonus_percent,
      bonus_max_percent: pub.bonus_max_percent, site_orders: pub.site_orders,
    };
  });
  route('PATCH', '/settings', 'admin', (req) => {
    settings = saveSettings(db, req.body);
    buildAdapters();
    return publicSettings(settings);
  });
  route('GET', '/devices/fiscal', 'admin', async () => {
    try { return await adapters.fiscal.status(); } catch (e) { return { ok: false, error: e.message }; }
  });
  route('GET', '/devices/kitchen-printer/test', 'admin', async () => {
    if (!adapters.kitchenPrinter) return { ok: false, error: 'Принтер кухни не выбран' };
    try {
      return await adapters.kitchenPrinter.print({
        station: 'kitchen',
        order: { number: 0, orderType: 'takeaway', comment: 'Тестовая печать' },
        items: [{ qty: 1, name: 'Проверка принтера', modifiers: [] }],
      });
    } catch (e) { return { ok: false, error: e.message }; }
  });
  route('GET', '/backups', 'admin', () => (backup ? backup.list() : { supported: false, files: [] }));
  route('POST', '/backups', 'admin', async () => {
    if (!backup) throw new AppError(501, 'Резервные копии делаются только на сервере (в демо недоступно)');
    return backup.run();
  });

  // Token: "Authorization: Bearer ..." sarlavhasidan yoki ?token= dan (real vaqt oqimi uchun).
  function tokenOf(req) {
    const header = req.get('authorization') ?? '';
    return header.startsWith('Bearer ') ? header.slice(7) : req.query.token;
  }

  function checkAccess(req, access) {
    const roles = ACCESS[access];
    if (roles === null) return null;
    const user = auth.userByToken(tokenOf(req));
    if (!user) throw new AppError(401, 'Войдите в систему');
    if (user.role !== 'admin' && !roles.includes(user.role)) throw new AppError(403, 'Нет доступа');
    return user;
  }

  /**
   * So'rovni bajarish. req: { method, path, query, body, ip, get(headerName) }
   * Qaytaradi: { status, body } (matnli javobda yana raw, contentType, filename). Xatolar ham shu ko'rinishda.
   */
  async function handle(req) {
    try {
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = r.re.exec(req.path);
        if (!m) continue;
        const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
        const full = { ...req, params, query: req.query ?? {}, token: tokenOf(req) };
        full.user = checkAccess(full, r.access);
        const out = await r.handler(full);
        if (out instanceof Reply) {
          return out.raw
            ? { status: out.status, body: out.body, raw: true, contentType: out.contentType, filename: out.filename }
            : { status: out.status, body: out.body };
        }
        return { status: 200, body: out };
      }
      return { status: 404, body: { error: 'Не найдено' } };
    } catch (err) {
      if (err instanceof AppError) return { status: err.status, body: { error: err.message, ...(err.extra ?? {}) } };
      log.error?.(err);
      return { status: 500, body: { error: 'Внутренняя ошибка: ' + err.message } };
    }
  }

  // Real vaqt hodisalariga ulanishdan oldin tekshiruv (oshxona, kassa, mijoz ekrani).
  const canListen = (req) => {
    checkAccess({ ...req, query: req.query ?? {} }, 'staff');
    return true;
  };

  // Har daqiqada chaqiriladi (server.js): kunlik Telegram hisobot.
  async function tick(date = new Date()) {
    if (settings.telegram_report !== '1' || !adapters.telegram.configured) return null;
    const hhmm = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    const day = now(date).slice(0, 10);
    const last = db.prepare("SELECT value FROM settings WHERE key = 'telegram_last_sent'").get()?.value;
    if (hhmm < settings.telegram_report_time || last === day) return null;
    db.prepare("INSERT INTO settings (key, value) VALUES ('telegram_last_sent', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(day);
    try { return await sendDailyReport(day); } catch (e) { log.error?.(`Telegram: ${e.message}`); return { ok: false, error: e.message }; }
  }

  return { handle, canListen, bus, ctx, defaultPin, routes, tick };
}
