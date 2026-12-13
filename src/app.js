// HTTP server: API (/api/...) va ekranlar (public/ papkasi).
import express from 'express';
import QRCode from 'qrcode';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDb } from './db.js';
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

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

export function createApp({ dbFile = 'data/kassa.db', sbpOptions, log = console } = {}) {
  const db = openDb(dbFile);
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

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  const api = express.Router();
  const id = (req) => {
    const n = Number(req.params.id);
    if (!Number.isInteger(n) || n <= 0) throw new AppError(400, 'Неверный id');
    return n;
  };

  // --- Kirish ---
  function authenticate(req) {
    const header = req.get('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : req.query.token;
    return auth.userByToken(token);
  }
  // roles: kim kira oladi. Admin hamma joyga kira oladi.
  const allow = (...roles) => (req, res, next) => {
    const user = authenticate(req);
    if (!user) return next(new AppError(401, 'Войдите в систему'));
    if (user.role !== 'admin' && !roles.includes(user.role)) return next(new AppError(403, 'Нет доступа'));
    req.user = user;
    next();
  };
  const CASHIER = allow('cashier');
  const KITCHEN = allow('cashier', 'kitchen');
  const ADMIN = allow();

  api.post('/auth/login', (req, res) => res.json(auth.login(req.body?.pin, req.ip)));
  api.post('/auth/logout', KITCHEN, (req, res) => {
    auth.logout((req.get('authorization') ?? '').slice(7));
    res.json({ ok: true });
  });
  api.get('/auth/me', KITCHEN, (req, res) => res.json({ user: req.user }));

  // --- Real vaqt hodisalari ---
  api.get('/events', KITCHEN, (req, res) => bus.subscribe(res));

  // --- Menyu ---
  api.get('/menu', KITCHEN, (req, res) => res.json(menu.get({ activeOnly: req.query.all !== '1' || req.user.role !== 'admin' })));
  api.post('/categories', ADMIN, (req, res) => res.status(201).json(menu.createCategory(req.body ?? {})));
  api.patch('/categories/:id', ADMIN, (req, res) => res.json(menu.updateCategory(id(req), req.body ?? {})));
  api.delete('/categories/:id', ADMIN, (req, res) => { menu.deleteCategory(id(req)); res.json({ ok: true }); });
  api.post('/products', ADMIN, (req, res) => res.status(201).json(menu.createProduct(req.body ?? {})));
  api.patch('/products/:id', ADMIN, (req, res) => res.json(menu.updateProduct(id(req), req.body ?? {})));
  api.delete('/products/:id', ADMIN, (req, res) => { menu.deleteProduct(id(req)); res.json({ ok: true }); });

  // --- Smena ---
  api.get('/shifts/current', CASHIER, (req, res) => res.json({ shift: shifts.currentView() }));
  api.post('/shifts/open', CASHIER, async (req, res) => res.json(await shifts.open(req.body ?? {}, req.user)));
  api.post('/shifts/x-report', CASHIER, async (req, res) => res.json(await shifts.xReport(req.user)));
  api.post('/shifts/close', CASHIER, async (req, res) => res.json(await shifts.close(req.user)));
  api.get('/shifts', ADMIN, (req, res) => res.json(shifts.list()));
  api.get('/shifts/:id', ADMIN, (req, res) => {
    const s = shifts.get(id(req));
    if (!s) throw new AppError(404, 'Смена не найдена');
    res.json(s);
  });

  // --- To'lov sozlamalari (kassa ekrani uchun) ---
  api.get('/payments/config', CASHIER, (req, res) => res.json({
    terminal: { driver: adapters.terminal.name, requiresConfirmation: adapters.terminal.requiresConfirmation },
    sbp: { driver: adapters.sbp.name },
    fiscal: { driver: adapters.fiscal.name },
  }));
  // --- QR (SBP) ---
  api.post('/payments/sbp', CASHIER, async (req, res) => {
    const amount = Number(req.body?.amount);
    if (!Number.isInteger(amount) || amount <= 0) throw new AppError(400, 'Неверная сумма');
    const payment = await adapters.sbp.create({ amount, description: ctx.settings().company_name });
    const qrSvg = await QRCode.toString(payment.qrPayload, { type: 'svg', margin: 1 });
    res.json({ ...payment, qrSvg });
  });
  api.get('/payments/sbp/:pid', CASHIER, async (req, res) => res.json(await adapters.sbp.status(req.params.pid)));
  api.post('/payments/sbp/:pid/cancel', CASHIER, async (req, res) => res.json(await adapters.sbp.cancel(req.params.pid)));

  // --- Buyurtmalar ---
  api.post('/orders', CASHIER, async (req, res) => res.status(201).json(await orders.createPos(req.body ?? {}, req.user)));
  api.get('/orders', CASHIER, (req, res) => {
    // Kassir faqat joriy smenani ko'radi, admin — hammasini.
    if (req.user.role !== 'admin') {
      const s = shifts.current();
      return res.json(s ? orders.list({ limit: 300 }).filter((o) => o.shiftId === s.id) : []);
    }
    res.json(orders.list(req.query));
  });
  api.get('/orders/:id', CASHIER, (req, res) => res.json(orders.get(id(req))));
  api.post('/orders/:id/fiscal-retry', CASHIER, async (req, res) => res.json(await orders.retryFiscal(id(req), req.user)));
  api.post('/orders/:id/refund', ADMIN, async (req, res) => res.json(await orders.refund(id(req), req.body ?? {}, req.user)));

  // --- Oshxona ---
  api.get('/kitchen/orders', KITCHEN, (req, res) => res.json(orders.kitchen()));
  api.patch('/kitchen/orders/:id', KITCHEN, async (req, res) => res.json(await orders.setStatus(id(req), req.body?.status)));

  // --- Yandex ---
  // Yandex serveri shu manzilga buyurtma yuboradi (kalit sozlamalarda).
  api.post('/integrations/yandex/orders', async (req, res) => {
    if (!adapters.yandex.verify(req)) throw new AppError(401, 'Unauthorized');
    const result = await orders.createExternal('yandex', adapters.yandex.toOrder(req.body ?? {}));
    res.status(result.duplicate ? 200 : 201).json({ ok: true, orderId: result.order.id });
  });
  // Sinov uchun: admin panelda "Тестовый заказ Яндекс" tugmasi.
  api.post('/integrations/yandex/test-order', ADMIN, async (req, res) => {
    const products = db.prepare('SELECT * FROM products WHERE active = 1 ORDER BY RANDOM() LIMIT 2').all();
    if (products.length === 0) throw new AppError(400, 'Сначала добавьте блюда в меню');
    const result = await orders.createExternal('yandex', {
      externalId: `TEST-${Date.now()}`,
      comment: 'Тестовый заказ',
      items: products.map((p, i) => ({ name: p.name, price: p.price, qty: i + 1 })),
    });
    res.status(201).json(result.order);
  });

  // --- Hisobotlar va xarajatlar ---
  api.get('/reports/daily', ADMIN, (req, res) => res.json(reports.daily(req.query.date)));
  api.get('/reports/monthly', ADMIN, (req, res) => res.json(reports.monthly(req.query.month)));
  api.get('/reports/range', ADMIN, (req, res) => res.json(reports.range(req.query.from, req.query.to)));
  api.get('/expenses', ADMIN, (req, res) => res.json(expenses.list(req.query)));
  api.get('/expenses/categories', ADMIN, (req, res) => res.json(expenses.categories()));
  api.post('/expenses', ADMIN, (req, res) => res.status(201).json(expenses.create(req.body ?? {})));
  api.patch('/expenses/:id', ADMIN, (req, res) => res.json(expenses.update(id(req), req.body ?? {})));
  api.delete('/expenses/:id', ADMIN, (req, res) => { expenses.remove(id(req)); res.json({ ok: true }); });

  // --- Xodimlar va sozlamalar ---
  api.get('/users', ADMIN, (req, res) => res.json(auth.listUsers()));
  api.post('/users', ADMIN, (req, res) => res.status(201).json(auth.createUser(req.body ?? {})));
  api.patch('/users/:id', ADMIN, (req, res) => res.json(auth.updateUser(id(req), req.body ?? {})));
  api.get('/settings', KITCHEN, (req, res) => {
    const pub = publicSettings(settings);
    res.json(req.user.role === 'admin' ? pub : { company_name: pub.company_name });
  });
  api.patch('/settings', ADMIN, (req, res) => {
    settings = saveSettings(db, req.body);
    buildAdapters();
    res.json(publicSettings(settings));
  });
  api.get('/devices/fiscal', ADMIN, async (req, res) => {
    try { res.json(await adapters.fiscal.status()); } catch (e) { res.json({ ok: false, error: e.message }); }
  });

  api.use((req, res) => res.status(404).json({ error: 'Не найдено' }));

  app.use('/api', api);
  app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));

  // Xatolar: foydalanuvchiga tushunarli matn, kutilmagan xato — logga.
  app.use((err, req, res, next) => {
    if (err instanceof AppError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Неверный JSON' });
    log.error?.(err);
    res.status(500).json({ error: 'Внутренняя ошибка: ' + err.message });
  });

  return { app, db, bus, defaultPin, ctx };
}
