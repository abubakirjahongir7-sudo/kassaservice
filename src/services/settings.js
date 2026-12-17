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
  public_url: '',                 // internetdagi manzil (https://kafe.ru) — Yandex rasmlar va sayt uchun
  company_address: '',            // manzil (shaxsiy ma'lumotlar siyosati uchun)
  company_phone: '',              // telefon (siyosat: rozilikni qaytarib olish uchun)
  company_inn: '',                // tashkilot INN (chekda kassa ro'yxatidan olinadi, bu — tekshirish uchun)
  receipt_send: '1',              // 1 = mijoz telefoni/emaili bo'lsa elektron chek yuborish (OFD orqali)
  marking_check: '1',             // 1 = Честный знак kodini ATOL orqali tekshirish (ФФД 1.2)
  marking_lm: '0',                // 1 = разрешительный режим: har bir kodni ЛМ ЧЗ orqali sotishdan oldin tekshirish
  lm_url: 'http://localhost:5995',// ЛМ ЧЗ manzili
  lm_login: 'admin',
  lm_password: '',                // ЛМ ЧЗ paroli (maxfiy)
  prebill_printer: 'fiscal',      // none | fiscal (kassa printeri) | kitchen (oshxona printeri) — пречек
  print_slip: '1',                // 1 = karta to'lovi slipini kassa printerida chiqarish
  terminal_driver: 'mock',        // mock | manual | sber_upos
  terminal_path: 'C:\\sc552',     // Sber UPOS (sb_pilot.exe) papkasi
  terminal_timeout: '120',        // terminal javobini kutish, soniya
  sbp_driver: 'mock',             // mock | tbank
  tbank_terminal_key: '',         // T-Bank internet-ekvayring: TerminalKey
  tbank_password: '',             // T-Bank: Password (maxfiy)
  tbank_url: 'https://securepay.tinkoff.ru/v2',
  yandex_client_id: '',           // Yandex Eda: biz bergan client_id (Yandex shu bilan token oladi)
  yandex_client_secret: '',       // Yandex Eda: biz bergan client_secret (maxfiy)
  yandex_restaurant_id: '1',      // Yandex'ga beriladigan restoran ID
  yandex_address: '',             // restoran manzili (Yandex /restaurants uchun)
  yandex_auto_accept: '1',        // 1 = Yandex buyurtmasi avtomatik qabul qilinadi
  yandex_schedule: '10:00-23:00', // ish vaqti (har kuni)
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
  backup_telegram: '0',           // 1 = zaxira nusxani har kuni Telegram'ga ham yuborish
};

const ALLOWED = {
  fiscal_driver: ['mock', 'atol'],
  terminal_driver: ['mock', 'manual', 'sber_upos'],
  sbp_driver: ['mock', 'tbank'],
  receipt_send: ['0', '1'],
  marking_check: ['0', '1'],
  marking_lm: ['0', '1'],
  prebill_printer: ['none', 'fiscal', 'kitchen'],
  print_slip: ['0', '1'],
  yandex_auto_accept: ['0', '1'],
  backup_telegram: ['0', '1'],
  taxation_type: ['osn', 'usnIncome', 'usnIncomeOutcome', 'esn', 'patent'],
  payment_object: ['commodity', 'service'],
  yandex_fiscalize: ['0', '1'],
  site_orders: ['0', '1'],
  kitchen_printer: ['none', 'mock', 'escpos'],
  telegram_report: ['0', '1'],
  backup_enabled: ['0', '1'],
};

// Tashqariga (brauzerga) ko'rsatilmaydigan maxfiy sozlamalar.
const SECRET = new Set(['telegram_token', 'tbank_password', 'yandex_client_secret', 'lm_password']);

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
    if (key === 'public_url' && value && !/^https:\/\/[\w.-]+(:\d+)?$/.test(value)) throw badRequest('Адрес: https://домен (без / в конце)');
    if ((key === 'company_address' || key === 'company_phone') && value.length > 200) throw badRequest('Слишком длинное значение');
    if (key === 'company_inn' && value && !/^(\d{10}|\d{12})$/.test(value)) throw badRequest('ИНН — 10 или 12 цифр');
    if (key === 'lm_url' && !/^https?:\/\/[^\s]+$/.test(value)) throw badRequest('Неверный адрес ЛМ ЧЗ');
    if (key === 'tbank_url' && !/^https:\/\/[^\s]+$/.test(value)) throw badRequest('Неверный адрес T-Bank API');
    if (key === 'terminal_timeout' && !(/^\d{2,3}$/.test(value) && Number(value) >= 30 && Number(value) <= 600)) throw badRequest('Таймаут терминала: 30–600 секунд');
    if (key === 'terminal_path' && (!value || value.length > 200 || /[<>|"*?]/.test(value))) throw badRequest('Неверная папка терминала');
    if (key === 'yandex_restaurant_id' && !/^[\w-]{1,64}$/.test(value)) throw badRequest('Неверный ID ресторана');
    if (key === 'yandex_schedule' && !/^([01]\d|2[0-4]):[0-5]\d-([01]\d|2[0-4]):[0-5]\d$/.test(value)) throw badRequest('График: ЧЧ:ММ-ЧЧ:ММ');
    if (key === 'telegram_chat_id' && value && !/^-?\d{1,20}$/.test(value)) throw badRequest('Неверный chat id');
    upsert.run(key, value);
  }
  return loadSettings(db);
}
