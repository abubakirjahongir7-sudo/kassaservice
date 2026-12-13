// Sozlamalar: kalit-qiymat ko'rinishida bazada saqlanadi.
import { badRequest } from '../errors.js';

export const DEFAULT_SETTINGS = {
  company_name: 'Моё заведение',
  fiscal_driver: 'mock',          // mock | atol
  atol_url: 'http://127.0.0.1:16732',
  taxation_type: 'usnIncome',     // osn | usnIncome | usnIncomeOutcome | esn | patent
  payment_object: 'commodity',    // commodity (товар) | service (услуга)
  terminal_driver: 'mock',        // mock | manual
  sbp_driver: 'mock',             // mock (bank tanlangach qo'shiladi)
  yandex_token: '',               // Yandex so'rovlarini tekshirish uchun maxfiy kalit
  yandex_fiscalize: '0',          // 1 = Yandex buyurtmalariga ham chek chiqarish
};

const ALLOWED = {
  fiscal_driver: ['mock', 'atol'],
  terminal_driver: ['mock', 'manual'],
  sbp_driver: ['mock'],
  taxation_type: ['osn', 'usnIncome', 'usnIncomeOutcome', 'esn', 'patent'],
  payment_object: ['commodity', 'service'],
  yandex_fiscalize: ['0', '1'],
};

// Tashqariga (brauzerga) ko'rsatilmaydigan maxfiy sozlamalar.
const SECRET = new Set(['yandex_token']);

export function loadSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = { ...DEFAULT_SETTINGS };
  for (const r of rows) if (r.key in DEFAULT_SETTINGS) out[r.key] = r.value;
  return out;
}

export function publicSettings(settings) {
  const out = {};
  for (const [k, v] of Object.entries(settings)) {
    out[k] = SECRET.has(k) ? (v ? '********' : '') : v;
  }
  return out;
}

export function saveSettings(db, patch) {
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  for (const [key, raw] of Object.entries(patch ?? {})) {
    if (!(key in DEFAULT_SETTINGS)) throw badRequest(`Неизвестная настройка: ${key}`);
    if (SECRET.has(key) && raw === '********') continue; // o'zgartirilmagan
    const value = String(raw ?? '').trim();
    if (ALLOWED[key] && !ALLOWED[key].includes(value)) throw badRequest(`Неверное значение: ${key}`);
    if (key === 'company_name' && (!value || value.length > 100)) throw badRequest('Неверное название');
    if (key === 'atol_url' && !/^https?:\/\/[^\s]+$/.test(value)) throw badRequest('Неверный адрес АТОЛ');
    upsert.run(key, value);
  }
  return loadSettings(db);
}
