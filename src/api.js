// API: barcha manzillar va ularning ishi. Express'ga bog'liq emas —
// shu fayl ham haqiqiy serverda (app.js), ham brauzerdagi demoda (demo/) ishlatiladi.
import QRCode from 'qrcode';
import { AppError } from './errors.js';
import { EventBus } from './events.js';
import { loadSettings, publicSettings, saveSettings } from './services/settings.js';
import { createAuth } from './services/auth.js';
import { createMenu } from './services/menu.js';
import { createShifts } from './services/shifts.js';
import { createOrders } from './services/orders.js';
import { createReports, createExpenses } from './services/reports.js';
import { createFiscal } from './adapters/fiscal/index.js';
import { createTerminal } from './adapters/terminal/index.js';
import { createSbp } from './adapters/sbp/index.js';
import { createYandex } from './adapters/yandex/index.js';

// Javob holat kodi 200 dan farq qilsa: return reply(201, body)
class Reply {
  constructor(status, body) { this.status = status; this.body = body; }
}
const reply = (status, body) => new Reply(status, body);

// Kim kira oladi. Admin hamma joyga kira oladi.
const ACCESS = {
  public: null,
  cashier: ['cashier'],
  kitchen: ['cashier', 'kitchen'],
  admin: [],
};

/**
 * @param {object} opts
 * @param {object} opts.db  node:sqlite DatabaseSync (yoki shu ko'rinishdagi obyekt), SCHEMA allaqachon yaratilgan
 */
export function createApi({ db, sbpOptions, log = console }) {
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
    };
  }
  buildAdapters();

  const ctx = { db, bus, settings: () => settings, adapters: () => adapters };
  const auth = createAuth(db);
  const menu = createMenu(db);
  const shifts = createShifts(ctx);
  const orders = createOrders(ctx);
  const reports = createReports(db);
  const expenses = createExpenses(db);
  const defaultPin = auth.ensureDefaultAdmin();

  const id = (req) => {
    const n = Number(req.params.id);
    if (!Number.isInteger(n) || n <= 0) throw new AppError(400, 'Неверный id');
    return n;
  };
  const body = (req) => req.body ?? {};

  const routes = [];
  const route = (method, path, access, handler) => {
    const keys = [];
    const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, path, access, handler, re, keys });
  };

  // --- Kirish ---
  route('POST', '/auth/login', 'public', (req) => auth.login(body(req).pin, req.ip));
  route('POST', '/auth/logout', 'kitchen', (req) => { auth.logout(req.token); return { ok: true }; });
  route('GET', '/auth/me', 'kitchen', (req) => ({ user: req.user }));

  // --- Menyu ---
  route('GET', '/menu', 'kitchen', (req) => menu.get({ activeOnly: req.query.all !== '1' || req.user.role !== 'admin' }));
  route('POST', '/categories', 'admin', (req) => reply(201, menu.createCategory(body(req))));
  route('PATCH', '/categories/:id', 'admin', (req) => menu.updateCategory(id(req), body(req)));
  route('DELETE', '/categories/:id', 'admin', (req) => { menu.deleteCategory(id(req)); return { ok: true }; });
  route('POST', '/products', 'admin', (req) => reply(201, menu.createProduct(body(req))));
  route('PATCH', '/products/:id', 'admin', (req) => menu.updateProduct(id(req), body(req)));
  route('DELETE', '/products/:id', 'admin', (req) => { menu.deleteProduct(id(req)); return { ok: true }; });

  // --- Smena ---
  route('GET', '/shifts/current', 'cashier', () => ({ shift: shifts.currentView() }));
  route('POST', '/shifts/open', 'cashier', (req) => shifts.open(body(req), req.user));
  route('POST', '/shifts/x-report', 'cashier', (req) => shifts.xReport(req.user));
  route('POST', '/shifts/close', 'cashier', (req) => shifts.close(req.user));
  route('GET', '/shifts', 'admin', () => shifts.list());
  route('GET', '/shifts/:id', 'admin', (req) => {
    const s = shifts.get(id(req));
    if (!s) throw new AppError(404, 'Смена не найдена');
    return s;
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
    return { ...payment, qrSvg };
  });
  route('GET', '/payments/sbp/:pid', 'cashier', (req) => adapters.sbp.status(req.params.pid));
  route('POST', '/payments/sbp/:pid/cancel', 'cashier', (req) => adapters.sbp.cancel(req.params.pid));

  // --- Buyurtmalar ---
  route('POST', '/orders', 'cashier', async (req) => reply(201, await orders.createPos(body(req), req.user)));
  route('GET', '/orders', 'cashier', (req) => {
    // Kassir faqat joriy smenani ko'radi, admin — hammasini.
    if (req.user.role !== 'admin') {
      const s = shifts.current();
      return s ? orders.list({ limit: 300 }).filter((o) => o.shiftId === s.id) : [];
    }
    return orders.list(req.query);
  });
  route('GET', '/orders/:id', 'cashier', (req) => orders.get(id(req)));
  route('POST', '/orders/:id/fiscal-retry', 'cashier', (req) => orders.retryFiscal(id(req), req.user));
  route('POST', '/orders/:id/refund', 'admin', (req) => orders.refund(id(req), body(req), req.user));

  // --- Oshxona ---
  route('GET', '/kitchen/orders', 'kitchen', () => orders.kitchen());
  route('PATCH', '/kitchen/orders/:id', 'kitchen', (req) => orders.setStatus(id(req), body(req).status));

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

  // --- Hisobotlar va xarajatlar ---
  route('GET', '/reports/daily', 'admin', (req) => reports.daily(req.query.date));
  route('GET', '/reports/monthly', 'admin', (req) => reports.monthly(req.query.month));
  route('GET', '/reports/range', 'admin', (req) => reports.range(req.query.from, req.query.to));
  route('GET', '/expenses', 'admin', (req) => expenses.list(req.query));
  route('GET', '/expenses/categories', 'admin', () => expenses.categories());
  route('POST', '/expenses', 'admin', (req) => reply(201, expenses.create(body(req))));
  route('PATCH', '/expenses/:id', 'admin', (req) => expenses.update(id(req), body(req)));
  route('DELETE', '/expenses/:id', 'admin', (req) => { expenses.remove(id(req)); return { ok: true }; });

  // --- Xodimlar va sozlamalar ---
  route('GET', '/users', 'admin', () => auth.listUsers());
  route('POST', '/users', 'admin', (req) => reply(201, auth.createUser(body(req))));
  route('PATCH', '/users/:id', 'admin', (req) => auth.updateUser(id(req), body(req)));
  route('GET', '/settings', 'kitchen', (req) => {
    const pub = publicSettings(settings);
    return req.user.role === 'admin' ? pub : { company_name: pub.company_name };
  });
  route('PATCH', '/settings', 'admin', (req) => {
    settings = saveSettings(db, req.body);
    buildAdapters();
    return publicSettings(settings);
  });
  route('GET', '/devices/fiscal', 'admin', async () => {
    try { return await adapters.fiscal.status(); } catch (e) { return { ok: false, error: e.message }; }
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
   * Qaytaradi: { status, body }. Xatolar ham shu ko'rinishda qaytadi.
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
        return out instanceof Reply ? { status: out.status, body: out.body } : { status: 200, body: out };
      }
      return { status: 404, body: { error: 'Не найдено' } };
    } catch (err) {
      if (err instanceof AppError) return { status: err.status, body: { error: err.message } };
      log.error?.(err);
      return { status: 500, body: { error: 'Внутренняя ошибка: ' + err.message } };
    }
  }

  // Real vaqt hodisalariga ulanishdan oldin tekshiruv (oshxona va kassa ekranlari).
  const canListen = (req) => {
    checkAccess({ ...req, query: req.query ?? {} }, 'kitchen');
    return true;
  };

  return { handle, canListen, bus, ctx, defaultPin, routes };
}
