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
  const api = createApi({ db, images, sbpOptions: { autoPayMs: 4000 }, log: { info() {}, error: console.error } });

  const call = async (method, path, body, token) => {
    const out = await api.handle({
      method, path, query: {}, body, ip: 'demo',
      get: (name) => (name.toLowerCase() === 'authorization' && token ? `Bearer ${token}` : undefined),
    });
    if (out.status >= 400) throw new Error(`${path}: ${out.body.error}`);
    return out.body;
  };

  // Boshlang'ich ma'lumotlar: stollar, ombor, chegirmalar, xodimlar. Menyu bo'sh — taomlarni foydalanuvchi o'zi qo'shadi
  const admin = (await call('POST', '/auth/login', { pin: '1234' })).token;
  await seedDemo(call, admin, { db, menu: false });

  const tokens = {
    admin,
    cashier: (await call('POST', '/auth/login', { pin: '1111' })).token,
    kitchen: (await call('POST', '/auth/login', { pin: '2222' })).token,
    courier: (await call('POST', '/auth/login', { pin: '3333' })).token,
  };
  const users = Object.fromEntries(await Promise.all(Object.entries(tokens).map(async ([role, t]) => [role, (await call('GET', '/auth/me', null, t)).user])));

  return { handle: api.handle, canListen: api.canListen, bus: api.bus, tokens, users };
}
