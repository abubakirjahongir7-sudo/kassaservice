// Sozlamalar: kalit-qiymat ko'rinishida bazada saqlanadi.
import { badRequest } from '../errors.js';

// Xodimlar huquqlari. Admin hamma narsani qila oladi; boshqa rollar — sozlamadagi ro'yxat bo'yicha.
// Huquq yo'q bo'lsa kassada administrator (yoki huquqi bor xodim) PIN-kodi so'raladi.
export const PERMISSIONS = {
  discount: 'Давать скидку',
  cancel: 'Отменять заказ / убирать блюда',
  refund: 'Делать возврат',
  stoplist: 'Стоп-лист',
  cash_ops: 'Внесение / изъятие денег',
  menu_edit: 'Изменять меню',
};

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
  bonus_percent: '5',             // har xariddan mijozga qaytadigan bonus, %
  bonus_max_percent: '30',        // buyurtmaning necha foizini bonus bilan to'lash mumkin
  delivery_fee: '0',              // yetkazib berish narxi, kopeyka
  site_orders: '0',               // 1 = sayt orqali buyurtma qabul qilish (/order)
  perms_cashier: 'discount,stoplist,cash_ops',
  perms_kitchen: 'stoplist',
  perms_courier: '',
  kitchen_printer: 'none',        // none | mock | escpos (oshxona printeri, chek emas)
  kitchen_printer_host: '',       // masalan 192.168.1.50 (port 9100)
  bar_printer_host: '',
  telegram_token: '',             // egasiga kunlik hisobot yuboradigan bot kaliti
  telegram_chat_id: '',
  telegram_report: '0',           // 1 = har kuni hisobot yuborish
  telegram_report_time: '23:00',
  backup_enabled: '1',            // har kuni avtomatik zaxira nusxa (faqat serverda)
};

const ALLOWED = {
  fiscal_driver: ['mock', 'atol'],
  terminal_driver: ['mock', 'manual'],
  sbp_driver: ['mock'],
  taxation_type: ['osn', 'usnIncome', 'usnIncomeOutcome', 'esn', 'patent'],
  payment_object: ['commodity', 'service'],
  yandex_fiscalize: ['0', '1'],
  site_orders: ['0', '1'],
  kitchen_printer: ['none', 'mock', 'escpos'],
  telegram_report: ['0', '1'],
  backup_enabled: ['0', '1'],
};

// Tashqariga (brauzerga) ko'rsatilmaydigan maxfiy sozlamalar.
const SECRET = new Set(['yandex_token', 'telegram_token']);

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

export function permsOf(settings, role) {
  if (role === 'admin') return Object.keys(PERMISSIONS);
  return String(settings[`perms_${role}`] ?? '').split(',').filter((p) => p in PERMISSIONS);
}

function percent(value, key) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 100) throw badRequest(`Неверное значение: ${key}`);
}

export function saveSettings(db, patch) {
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  for (const [key, raw] of Object.entries(patch ?? {})) {
    if (!(key in DEFAULT_SETTINGS)) throw badRequest(`Неизвестная настройка: ${key}`);
    if (SECRET.has(key) && raw === '********') continue; // o'zgartirilmagan
    let value = Array.isArray(raw) ? raw.join(',') : String(raw ?? '').trim();
    if (ALLOWED[key] && !ALLOWED[key].includes(value)) throw badRequest(`Неверное значение: ${key}`);
    if (key === 'company_name' && (!value || value.length > 100)) throw badRequest('Неверное название');
    if (key === 'atol_url' && !/^https?:\/\/[^\s]+$/.test(value)) throw badRequest('Неверный адрес АТОЛ');
    if (key === 'bonus_percent' || key === 'bonus_max_percent') percent(value, key);
    if (key === 'delivery_fee' && !/^\d{1,9}$/.test(value)) throw badRequest('Неверная стоимость доставки');
    if (key.startsWith('perms_')) {
      const list = value.split(',').map((s) => s.trim()).filter(Boolean);
      if (list.some((p) => !(p in PERMISSIONS))) throw badRequest('Неизвестное право');
      value = list.join(',');
    }
    if ((key === 'kitchen_printer_host' || key === 'bar_printer_host') && value && !/^[\w.-]+(:\d{1,5})?$/.test(value)) {
      throw badRequest('Неверный адрес принтера');
    }
    if (key === 'telegram_report_time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw badRequest('Время — в формате ЧЧ:ММ');
    if (key === 'telegram_chat_id' && value && !/^-?\d{1,20}$/.test(value)) throw badRequest('Неверный chat id');
    upsert.run(key, value);
  }
  return loadSettings(db);
}
