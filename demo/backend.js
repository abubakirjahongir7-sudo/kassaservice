// Brauzerdagi demo uchun "server": haqiqiy API kodi (src/api.js) + brauzerdagi SQLite (sql.js).
import initSqlJs from 'sql.js/dist/sql-wasm.js';
import { SCHEMA } from '../src/sql.js';
import { seedDemo } from '../src/seed.js';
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

export async function createDemoBackend({ wasmBinary }) {
  const SQL = await initSqlJs({ wasmBinary });
  const db = new BrowserDb(SQL);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  // Demoda taom rasmlari brauzer xotirasida saqlanadi (fayl serveri yo'q)
  const pics = new Map();
  const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
  const images = {
    save(name, bytes) {
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      pics.set(name, `data:${MIME[name.split('.').pop()]};base64,${btoa(bin)}`);
    },
    remove(name) { pics.delete(name); },
    url: (name) => pics.get(name) ?? null,
  };
  const api = createApi({ db, images, ownerUrl: 'https://abubakirjahongir7-sudo.github.io/kassaservice/#owner', sbpOptions: { autoPayMs: 4000 }, log: { info() {}, error: console.error } });

  const call = async (method, path, body, token) => {
    const out = await api.handle({
      method, path, query: {}, body, ip: 'demo',
      get: (name) => (name.toLowerCase() === 'authorization' && token ? `Bearer ${token}` : undefined),
    });
    if (out.status >= 400) throw new Error(`${path}: ${out.body.error}`);
    return out.body;
  };

  // Boshlang'ich ma'lumotlar: stollar, ombor, chegirmalar, xodimlar. Menyu — faqat 6 ta sinov taomi
  const admin = (await call('POST', '/auth/login', { pin: '1234' })).token;
  await seedDemo(call, admin, { db, menu: false });
  // Sinov uchun oddiy menyu (faqat demoda)
  const testCat = await call('POST', '/categories', { name: 'Тест', sort: 1 }, admin);
  for (const [name, rub] of [['Тест 1', 150], ['Тест 2', 250], ['Тест 3', 300], ['Тест 4', 200], ['Тест 5', 500], ['Тест 6', 450]]) {
    await call('POST', '/products', { name, price: rub * 100, categoryId: testCat.id }, admin);
  }

  const tokens = {
    admin,
    cashier: (await call('POST', '/auth/login', { pin: '1111' })).token,
    kitchen: (await call('POST', '/auth/login', { pin: '2222' })).token,
    courier: (await call('POST', '/auth/login', { pin: '3333' })).token,
  };
  const users = Object.fromEntries(await Promise.all(Object.entries(tokens).map(async ([role, t]) => [role, (await call('GET', '/auth/me', null, t)).user])));

  return { handle: api.handle, canListen: api.canListen, bus: api.bus, tokens, users };
}
