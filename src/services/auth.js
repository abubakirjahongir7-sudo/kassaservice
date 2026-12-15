// Kirish: har bir xodim o'z PIN-kodi bilan kiradi. PIN ochiq holda saqlanmaydi (scrypt).
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { AppError, badRequest, conflict, notFound } from '../errors.js';
import { requiredText } from '../money.js';

const ROLES = ['cashier', 'admin', 'kitchen', 'courier'];

export function hashPin(pin) {
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, 32);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export function checkPin(pin, stored) {
  const [saltHex, hashHex] = stored.split(':');
  const hash = scryptSync(pin, Buffer.from(saltHex, 'hex'), 32);
  return timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
}

function validPin(pin) {
  if (typeof pin !== 'string' || !/^\d{4,8}$/.test(pin)) throw badRequest('PIN — от 4 до 8 цифр');
  return pin;
}

const publicUser = (u) => u && { id: u.id, name: u.name, role: u.role, active: Boolean(u.active), hourlyRate: u.hourly_rate ?? 0, inn: u.inn ?? '' };

// Kassir INN (chekda "Кассир" yonida chiqadi, ixtiyoriy): 12 raqam
function innValue(v) {
  const s = String(v ?? '').trim();
  if (s && !/^\d{12}$/.test(s)) throw badRequest('ИНН сотрудника — 12 цифр');
  return s || null;
}

function rate(v) {
  const n = Number(v ?? 0);
  if (!Number.isInteger(n) || n < 0 || n > 10000000) throw badRequest('Неверная ставка');
  return n;
}

export function createAuth(db) {
  // Ketma-ket noto'g'ri PIN kiritilsa — qisqa vaqtga bloklash.
  const failures = new Map();

  function findByPin(pin) {
    const users = db.prepare('SELECT * FROM users WHERE active = 1').all();
    return users.find((u) => checkPin(pin, u.pin_hash));
  }

  function pinTaken(pin, exceptId = null) {
    const u = findByPin(pin);
    return u && u.id !== exceptId;
  }

  return {
    ensureDefaultAdmin() {
      const count = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
      if (count > 0) return null;
      db.prepare('INSERT INTO users (name, role, pin_hash) VALUES (?, ?, ?)').run(
        'Администратор', 'admin', hashPin('1234'),
      );
      return '1234';
    },

    login(pin, ip = 'local') {
      const f = failures.get(ip);
      if (f && f.count >= 5 && Date.now() - f.last < 30000) {
        throw new AppError(429, 'Слишком много попыток. Подождите 30 секунд');
      }
      const user = typeof pin === 'string' && /^\d{4,8}$/.test(pin) ? findByPin(pin) : null;
      if (!user) {
        failures.set(ip, { count: (f && Date.now() - f.last < 30000 ? f.count : 0) + 1, last: Date.now() });
        throw new AppError(401, 'Неверный PIN');
      }
      failures.delete(ip);
      const token = randomBytes(24).toString('hex');
      db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, user.id);
      // Standart PIN (1234) bilan kirgan administrator uni darhol almashtirishi kerak
      return { token, user: publicUser(user), mustChangePin: user.role === 'admin' && pin === '1234' };
    },

    // PIN orqali xodimni topish (kassada ruxsat so'ralganda, ish vaqti belgilashda)
    byPin(pin) {
      if (typeof pin !== 'string' || !/^\d{4,8}$/.test(pin)) return null;
      return publicUser(findByPin(pin));
    },

    logout(token) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    },

    userByToken(token) {
      if (!token) return null;
      const u = db.prepare(
        `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token = ? AND u.active = 1`,
      ).get(token);
      return publicUser(u);
    },

    listUsers() {
      return db.prepare('SELECT * FROM users ORDER BY active DESC, name').all().map(publicUser);
    },

    createUser({ name, role, pin, hourlyRate, inn }) {
      name = requiredText(name, 'имя', 60);
      if (!ROLES.includes(role)) throw badRequest('Неверная роль');
      validPin(pin);
      if (pinTaken(pin)) throw conflict('Такой PIN уже занят');
      const r = db.prepare('INSERT INTO users (name, role, pin_hash, hourly_rate, inn) VALUES (?, ?, ?, ?, ?)')
        .run(name, role, hashPin(pin), rate(hourlyRate), innValue(inn));
      return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(r.lastInsertRowid));
    },

    updateUser(id, { name, role, pin, active, hourlyRate, inn }) {
      const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      if (!u) throw notFound('Сотрудник не найден');
      const next = {
        name: name !== undefined ? requiredText(name, 'имя', 60) : u.name,
        role: role !== undefined ? role : u.role,
        active: active !== undefined ? (active ? 1 : 0) : u.active,
        pin_hash: u.pin_hash,
        hourly_rate: hourlyRate !== undefined ? rate(hourlyRate) : u.hourly_rate,
        inn: inn !== undefined ? innValue(inn) : u.inn,
      };
      if (!ROLES.includes(next.role)) throw badRequest('Неверная роль');
      if (pin) {
        validPin(pin);
        if (u.role === 'admin' && pin === '1234') throw badRequest('Придумайте другой PIN, не 1234');
        if (pinTaken(pin, u.id)) throw conflict('Такой PIN уже занят');
        next.pin_hash = hashPin(pin);
      }
      // Oxirgi faol adminni o'chirib/pasaytirib qo'ymaslik.
      if (u.role === 'admin' && u.active && (next.role !== 'admin' || !next.active)) {
        const admins = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1").get().c;
        if (admins <= 1) throw conflict('Нельзя отключить последнего администратора');
      }
      db.prepare('UPDATE users SET name = ?, role = ?, active = ?, pin_hash = ?, hourly_rate = ?, inn = ? WHERE id = ?')
        .run(next.name, next.role, next.active, next.pin_hash, next.hourly_rate, next.inn, id);
      if (!next.active || pin) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id));
    },
  };
}
