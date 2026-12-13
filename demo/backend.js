// Brauzerdagi demo uchun "server": haqiqiy API kodi (src/api.js) + brauzerdagi SQLite (sql.js).
import initSqlJs from 'sql.js/dist/sql-wasm.js';
import wasmBinary from 'sql.js/dist/sql-wasm.wasm';
import { SCHEMA, now } from '../src/sql.js';
import { createApi } from '../src/api.js';

// sql.js bazasini node:sqlite (DatabaseSync) ko'rinishiga keltirish
class BrowserDb {
  constructor(SQL) { this.d = new SQL.Database(); }
  exec(sql) { this.d.exec(sql); }
  prepare(sql) {
    const d = this.d;
    const norm = (args) => args.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v));
    const all = (...args) => {
      const st = d.prepare(sql);
      try {
        st.bind(norm(args));
        const rows = [];
        while (st.step()) rows.push(st.getAsObject());
        return rows;
      } finally { st.free(); }
    };
    return {
      all,
      get: (...args) => all(...args)[0],
      run: (...args) => {
        const st = d.prepare(sql);
        try { st.bind(norm(args)); st.step(); } finally { st.free(); }
        const [row] = d.exec('SELECT last_insert_rowid(), changes()')[0].values;
        return { lastInsertRowid: row[0], changes: row[1] };
      },
    };
  }
}

const MENU = [
  ['Шаверма', [['Шаверма классика', 350], ['Шаверма сырная', 390], ['Шаверма острая', 370], ['Шаверма XL', 490], ['Шаверма с говядиной', 450], ['Шаверма в пите', 360]]],
  ['Напитки', [['Кола 0,5', 120], ['Чай', 80], ['Айран', 100], ['Морс', 110]]],
  ['Добавки', [['Картофель фри', 150], ['Соус чесночный', 40], ['Соус острый', 40], ['Сыр дополнительно', 60]]],
];

function fmtDate(d) {
  return now(d);
}

// Oxirgi 2 haftalik "tarix": hisobotlar bo'sh bo'lmasligi uchun.
function seedHistory(db) {
  const products = db.prepare('SELECT * FROM products').all();
  const shaverma = products.filter((p) => p.name.startsWith('Шаверма'));
  const others = products.filter((p) => !p.name.startsWith('Шаверма'));
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const methods = ['cash', 'cash', 'card', 'card', 'card', 'sbp', 'yandex'];
  const insShift = db.prepare('INSERT INTO shifts (number, opened_at, opened_by, cash_start, closed_at, closed_by, z_report) VALUES (?, ?, 2, 500000, ?, 2, ?)');
  const insOrder = db.prepare(`INSERT INTO orders (number, shift_id, source, external_id, status, payment_status, payment_method, total, cash_received, change_given, cashier_id, created_at, paid_at, fiscal)
    VALUES (?, ?, ?, ?, 'done', 'paid', ?, ?, ?, 0, 2, ?, ?, '{"ok":true,"mock":true}')`);
  const insItem = db.prepare('INSERT INTO order_items (order_id, product_id, name, price, qty, sum, vat) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const insExp = db.prepare('INSERT INTO expenses (date, category, amount, comment) VALUES (?, ?, ?, ?)');

  db.exec('BEGIN');
  let shiftNo = 0;
  for (let back = 13; back >= 1; back--) {
    const day = new Date();
    day.setDate(day.getDate() - back);
    const open = new Date(day); open.setHours(10, 0, 0);
    const close = new Date(day); close.setHours(22, 5, 0);
    shiftNo += 1;
    const shiftId = insShift.run(shiftNo, fmtDate(open), fmtDate(close), JSON.stringify({ demo: true })).lastInsertRowid;
    const weekend = [0, 6].includes(day.getDay());
    const count = (weekend ? 38 : 24) + Math.floor(Math.random() * 12);
    for (let n = 1; n <= count; n++) {
      const t = new Date(day);
      const hour = 11 + Math.floor(Math.random() * 11);
      t.setHours(hour, Math.floor(Math.random() * 60), Math.floor(Math.random() * 60));
      const lines = [{ p: pick(shaverma), q: Math.random() < 0.25 ? 2 : 1 }];
      if (Math.random() < 0.6) lines.push({ p: pick(others), q: 1 });
      const total = lines.reduce((a, l) => a + l.p.price * l.q, 0);
      const method = pick(methods);
      const ts = fmtDate(t);
      const oid = insOrder.run(n, shiftId, method === 'yandex' ? 'yandex' : 'pos', method === 'yandex' ? `HIST-${shiftNo}-${n}` : null,
        method, total, method === 'cash' ? total : null, ts, ts).lastInsertRowid;
      for (const l of lines) insItem.run(oid, l.p.id, l.p.name, l.p.price, l.q, l.p.price * l.q, l.p.vat);
    }
    const d = fmtDate(day).slice(0, 10);
    insExp.run(d, 'Продукты', (6000 + Math.floor(Math.random() * 3000)) * 100, 'Закупка');
    if (back === 10) insExp.run(d, 'Аренда', 6000000, 'Аренда точки за месяц');
    if (back === 7) insExp.run(d, 'Упаковка', 450000, null);
  }
  db.exec('COMMIT');
}

export async function createDemoBackend() {
  const SQL = await initSqlJs({ wasmBinary });
  const db = new BrowserDb(SQL);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const api = createApi({ db, sbpOptions: { autoPayMs: 4000 }, log: { info() {}, error: console.error } });

  const call = async (method, path, body, token) => {
    const out = await api.handle({
      method, path, query: {}, body, ip: 'demo',
      get: (name) => (name.toLowerCase() === 'authorization' && token ? `Bearer ${token}` : undefined),
    });
    if (out.status >= 400) throw new Error(`${path}: ${out.body.error}`);
    return out.body;
  };

  // Boshlang'ich ma'lumotlar
  const admin = (await call('POST', '/auth/login', { pin: '1234' })).token;
  await call('PATCH', '/settings', { company_name: 'Шаверма (демо)' }, admin);
  let sort = 0;
  for (const [cat, items] of MENU) {
    const c = await call('POST', '/categories', { name: cat, sort: ++sort }, admin);
    for (const [name, rub] of items) await call('POST', '/products', { name, price: rub * 100, categoryId: c.id }, admin);
  }
  await call('POST', '/users', { name: 'Анна (кассир)', role: 'cashier', pin: '1111' }, admin);
  await call('POST', '/users', { name: 'Повар', role: 'kitchen', pin: '2222' }, admin);
  seedHistory(db);

  const tokens = {
    admin,
    cashier: (await call('POST', '/auth/login', { pin: '1111' })).token,
    kitchen: (await call('POST', '/auth/login', { pin: '2222' })).token,
  };
  const users = Object.fromEntries(await Promise.all(Object.entries(tokens).map(async ([role, t]) => [role, (await call('GET', '/auth/me', null, t)).user])));

  return { handle: api.handle, canListen: api.canListen, bus: api.bus, tokens, users };
}
