// Baza tuzilmasi va yordamchilar (Node.js'ga bog'liq emas — brauzerdagi demoda ham ishlaydi).
// Barcha pul summalari KOPEYKADA butun son sifatida saqlanadi (100 = 1 ₽).

export const SCHEMA_VERSION = 3;

// Eski bazani yangilash: har bir versiya uchun qo'shimchalar (ma'lumot o'chmaydi).
// Yangi baza uchun hammasi quyidagi SCHEMA ichida allaqachon bor.
export const MIGRATIONS = {
  3: [
    'ALTER TABLE users ADD COLUMN inn TEXT',
    'ALTER TABLE products ADD COLUMN marked INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE products ADD COLUMN measure INTEGER NOT NULL DEFAULT 0',
    "ALTER TABLE products ADD COLUMN measure_unit TEXT NOT NULL DEFAULT 'г'",
    'ALTER TABLE products ADD COLUMN description TEXT',
    'ALTER TABLE products ADD COLUMN image TEXT',
    'ALTER TABLE orders ADD COLUMN receipt_contact TEXT',
    'ALTER TABLE orders ADD COLUMN ext_status TEXT',
    'ALTER TABLE orders ADD COLUMN ext_data TEXT',
    'ALTER TABLE order_items ADD COLUMN marks TEXT',
    'ALTER TABLE order_payments ADD COLUMN slip TEXT',
  ],
};

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('cashier','admin','kitchen','courier')),
  pin_hash    TEXT NOT NULL,
  hourly_rate INTEGER NOT NULL DEFAULT 0,
  inn         TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS time_entries (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id   INTEGER NOT NULL REFERENCES users(id),
  clock_in  TEXT NOT NULL,
  clock_out TEXT
);

CREATE TABLE IF NOT EXISTS categories (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  name   TEXT NOT NULL,
  sort   INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS products (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id  INTEGER REFERENCES categories(id),
  name         TEXT NOT NULL,
  price        INTEGER NOT NULL CHECK (price >= 0),
  vat          TEXT NOT NULL DEFAULT 'none',
  sort         INTEGER NOT NULL DEFAULT 0,
  active       INTEGER NOT NULL DEFAULT 1,
  stop         INTEGER NOT NULL DEFAULT 0,
  barcode      TEXT,
  station      TEXT NOT NULL DEFAULT 'kitchen' CHECK (station IN ('kitchen','bar','none')),
  cook_minutes INTEGER NOT NULL DEFAULT 10,
  marked       INTEGER NOT NULL DEFAULT 0,   -- Честный знак: sotishda kod skanerlanadi
  measure      INTEGER NOT NULL DEFAULT 0,   -- porsiya og'irligi/hajmi (Yandex menyusi uchun)
  measure_unit TEXT NOT NULL DEFAULT 'г',
  description  TEXT,
  image        TEXT     -- rasm fayli nomi (data/images/), Yandex menyusi va sayt uchun
);

-- Modifikatorlar: sous, o'lcham, qo'shimchalar, kombo tanlovlari
CREATE TABLE IF NOT EXISTS modifier_groups (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  name    TEXT NOT NULL,
  min_qty INTEGER NOT NULL DEFAULT 0,
  max_qty INTEGER NOT NULL DEFAULT 1,
  sort    INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS modifiers (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  name     TEXT NOT NULL,
  price    INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0),
  sort     INTEGER NOT NULL DEFAULT 0,
  active   INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS product_modifier_groups (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  group_id   INTEGER NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, group_id)
);

-- Zallar va stollar
CREATE TABLE IF NOT EXISTS halls (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS tables (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  hall_id INTEGER NOT NULL REFERENCES halls(id) ON DELETE CASCADE,
  name    TEXT NOT NULL,
  seats   INTEGER NOT NULL DEFAULT 4,
  sort    INTEGER NOT NULL DEFAULT 0,
  active  INTEGER NOT NULL DEFAULT 1
);

-- Mijozlar va bonuslar
CREATE TABLE IF NOT EXISTS customers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  phone       TEXT NOT NULL UNIQUE,
  name        TEXT,
  bonus       INTEGER NOT NULL DEFAULT 0,
  total_spent INTEGER NOT NULL DEFAULT 0,
  visits      INTEGER NOT NULL DEFAULT 0,
  comment     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS bonus_moves (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  order_id    INTEGER,
  amount      INTEGER NOT NULL,
  comment     TEXT,
  created_at  TEXT NOT NULL
);

-- Chegirmalar va promokodlar
CREATE TABLE IF NOT EXISTS discounts (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL,
  kind      TEXT NOT NULL CHECK (kind IN ('percent','amount')),
  value     INTEGER NOT NULL CHECK (value > 0),
  mode      TEXT NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual','auto','promo')),
  promo_code TEXT,
  days      TEXT NOT NULL DEFAULT '1234567',
  time_from TEXT,
  time_to   TEXT,
  min_total INTEGER NOT NULL DEFAULT 0,
  active    INTEGER NOT NULL DEFAULT 1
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

-- Kassaga pul kiritish / olish (внесение / изъятие)
CREATE TABLE IF NOT EXISTS cash_ops (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  shift_id   INTEGER NOT NULL REFERENCES shifts(id),
  kind       TEXT NOT NULL CHECK (kind IN ('in','out')),
  amount     INTEGER NOT NULL CHECK (amount > 0),
  comment    TEXT,
  user_id    INTEGER REFERENCES users(id),
  fiscal     TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  number          INTEGER NOT NULL,
  shift_id        INTEGER REFERENCES shifts(id),
  source          TEXT NOT NULL DEFAULT 'pos' CHECK (source IN ('pos','yandex','site')),
  external_id     TEXT,
  order_type      TEXT NOT NULL DEFAULT 'takeaway' CHECK (order_type IN ('takeaway','hall','delivery')),
  table_id        INTEGER REFERENCES tables(id),
  guests          INTEGER,
  status          TEXT NOT NULL DEFAULT 'new'
                  CHECK (status IN ('new','cooking','ready','done','cancelled')),
  payment_status  TEXT NOT NULL DEFAULT 'unpaid'
                  CHECK (payment_status IN ('unpaid','paid','refunded')),
  payment_method  TEXT CHECK (payment_method IN ('cash','card','sbp','yandex','mixed')),
  subtotal        INTEGER NOT NULL DEFAULT 0,
  discount_id     INTEGER,
  discount_name   TEXT,
  discount_total  INTEGER NOT NULL DEFAULT 0,
  bonus_used      INTEGER NOT NULL DEFAULT 0,
  bonus_earned    INTEGER NOT NULL DEFAULT 0,
  delivery_fee    INTEGER NOT NULL DEFAULT 0,
  total           INTEGER NOT NULL DEFAULT 0,
  cash_received   INTEGER,
  change_given    INTEGER,
  payment_ref     TEXT,
  fiscal          TEXT,
  refund_fiscal   TEXT,
  comment         TEXT,
  customer_id     INTEGER REFERENCES customers(id),
  client_name     TEXT,
  client_phone    TEXT,
  delivery_address TEXT,
  delivery_status TEXT CHECK (delivery_status IN ('waiting','on_way','delivered')),
  courier_id      INTEGER REFERENCES users(id),
  cancel_reason   TEXT,
  refund_reason   TEXT,
  cashier_id      INTEGER REFERENCES users(id),
  created_at      TEXT NOT NULL,
  paid_at         TEXT,
  ready_at        TEXT,
  cancelled_at    TEXT,
  refunded_at     TEXT,
  refund_shift_id INTEGER REFERENCES shifts(id),
  receipt_contact TEXT,   -- elektron chek uchun telefon yoki email
  ext_status      TEXT,   -- agregator (Yandex) tomonidagi holat
  ext_data        TEXT    -- agregatordan kelgan buyurtma (JSON)
);
CREATE UNIQUE INDEX IF NOT EXISTS orders_external ON orders(source, external_id)
  WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_created ON orders(created_at);
CREATE INDEX IF NOT EXISTS orders_paid ON orders(paid_at);

CREATE TABLE IF NOT EXISTS order_items (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id   INTEGER REFERENCES products(id),
  name         TEXT NOT NULL,
  price        INTEGER NOT NULL,
  qty          INTEGER NOT NULL CHECK (qty > 0),
  sum          INTEGER NOT NULL,
  discount     INTEGER NOT NULL DEFAULT 0,
  vat          TEXT NOT NULL DEFAULT 'none',
  modifiers    TEXT,
  comment      TEXT,
  station      TEXT NOT NULL DEFAULT 'kitchen',
  cook_minutes INTEGER NOT NULL DEFAULT 10,
  cost         INTEGER NOT NULL DEFAULT 0,
  added_at     TEXT,
  marks        TEXT     -- Честный знак kodlari (JSON massiv)
);

-- To'lovlar: bitta buyurtma bir necha usulda to'lanishi mumkin (aralash to'lov).
-- Qaytarishda manfiy summa bilan yoziladi.
CREATE TABLE IF NOT EXISTS order_payments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  shift_id   INTEGER REFERENCES shifts(id),
  method     TEXT NOT NULL CHECK (method IN ('cash','card','sbp','yandex')),
  amount     INTEGER NOT NULL,
  ref        TEXT,
  slip       TEXT,      -- bank terminali cheki (slip)
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS payments_shift ON order_payments(shift_id);

CREATE TABLE IF NOT EXISTS expenses (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  date       TEXT NOT NULL,
  category   TEXT NOT NULL,
  amount     INTEGER NOT NULL CHECK (amount > 0),
  comment    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Ombor: mahsulotlar (ingrediyentlar), texkarta (retsept), harakatlar
CREATE TABLE IF NOT EXISTS ingredients (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL,
  unit      TEXT NOT NULL DEFAULT 'кг',
  stock     REAL NOT NULL DEFAULT 0,
  min_stock REAL NOT NULL DEFAULT 0,
  cost      INTEGER NOT NULL DEFAULT 0,
  active    INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS recipes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id    INTEGER REFERENCES products(id) ON DELETE CASCADE,
  modifier_id   INTEGER REFERENCES modifiers(id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  qty           REAL NOT NULL CHECK (qty > 0)
);
CREATE TABLE IF NOT EXISTS supplies (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  date       TEXT NOT NULL,
  supplier   TEXT,
  total      INTEGER NOT NULL DEFAULT 0,
  comment    TEXT,
  user_id    INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_moves (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('supply','sale','writeoff','inventory')),
  qty           REAL NOT NULL,
  cost          INTEGER NOT NULL DEFAULT 0,
  order_id      INTEGER,
  supply_id     INTEGER REFERENCES supplies(id) ON DELETE CASCADE,
  comment       TEXT,
  user_id       INTEGER,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS stock_moves_date ON stock_moves(created_at);

-- Tashqi tizimlar (Yandex) uchun berilgan kirish tokenlari
CREATE TABLE IF NOT EXISTS api_tokens (
  token      TEXT PRIMARY KEY,
  client     TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- Alohida fiskal hujjatlar: chek korreksiyasi va h.k.
CREATE TABLE IF NOT EXISTS fiscal_docs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,
  data       TEXT NOT NULL,
  result     TEXT,
  user_id    INTEGER,
  created_at TEXT NOT NULL
);

-- Честный знак: ЛМ ЧЗ tekshiruvi natijasi (разрешительный режим) — chekka teg 1265 bo'lib yoziladi
CREATE TABLE IF NOT EXISTS mark_permits (
  code       TEXT PRIMARY KEY,
  req_id     TEXT NOT NULL,
  req_ts     TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Integratsiya jurnali (Yandex so'rovlari va javoblari), oxirgi 500 tasi saqlanadi
CREATE TABLE IF NOT EXISTS integration_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  channel    TEXT NOT NULL,
  method     TEXT NOT NULL,
  path       TEXT NOT NULL,
  status     INTEGER,
  request    TEXT,
  response   TEXT,
  created_at TEXT NOT NULL
);
`;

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
