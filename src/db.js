// Ma'lumotlar bazasi (SQLite, Node.js ichidagi node:sqlite).
// Barcha pul summalari KOPEYKADA butun son sifatida saqlanadi (100 = 1 ₽).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  role       TEXT NOT NULL CHECK (role IN ('cashier','admin','kitchen')),
  pin_hash   TEXT NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS categories (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  name   TEXT NOT NULL,
  sort   INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS products (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER REFERENCES categories(id),
  name        TEXT NOT NULL,
  price       INTEGER NOT NULL CHECK (price >= 0),
  vat         TEXT NOT NULL DEFAULT 'none',
  sort        INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS shifts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  number      INTEGER NOT NULL,
  opened_at   TEXT NOT NULL,
  opened_by   INTEGER REFERENCES users(id),
  cash_start  INTEGER NOT NULL DEFAULT 0,
  closed_at   TEXT,
  closed_by   INTEGER REFERENCES users(id),
  z_report    TEXT
);

CREATE TABLE IF NOT EXISTS orders (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  number         INTEGER NOT NULL,
  shift_id       INTEGER REFERENCES shifts(id),
  source         TEXT NOT NULL DEFAULT 'pos' CHECK (source IN ('pos','yandex')),
  external_id    TEXT,
  status         TEXT NOT NULL DEFAULT 'new'
                 CHECK (status IN ('new','cooking','ready','done','cancelled')),
  payment_status TEXT NOT NULL DEFAULT 'unpaid'
                 CHECK (payment_status IN ('unpaid','paid','refunded')),
  payment_method TEXT CHECK (payment_method IN ('cash','card','sbp','yandex')),
  total          INTEGER NOT NULL DEFAULT 0,
  cash_received  INTEGER,
  change_given   INTEGER,
  payment_ref    TEXT,
  fiscal         TEXT,
  refund_fiscal  TEXT,
  comment        TEXT,
  cashier_id     INTEGER REFERENCES users(id),
  created_at     TEXT NOT NULL,
  paid_at        TEXT,
  ready_at       TEXT,
  refunded_at    TEXT,
  refund_shift_id INTEGER REFERENCES shifts(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS orders_external ON orders(source, external_id)
  WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_created ON orders(created_at);

CREATE TABLE IF NOT EXISTS order_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id),
  name       TEXT NOT NULL,
  price      INTEGER NOT NULL,
  qty        INTEGER NOT NULL CHECK (qty > 0),
  sum        INTEGER NOT NULL,
  vat        TEXT NOT NULL DEFAULT 'none'
);

CREATE TABLE IF NOT EXISTS expenses (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  date       TEXT NOT NULL,
  category   TEXT NOT NULL,
  amount     INTEGER NOT NULL CHECK (amount > 0),
  comment    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
`;

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

// Bir nechta so'rovni bitta tranzaksiyada bajarish.
export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Mahalliy vaqt "YYYY-MM-DD HH:MM:SS" ko'rinishida (hisobotlar kun bo'yicha shu bilan guruhlanadi).
export function now(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ` +
    `${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
}
