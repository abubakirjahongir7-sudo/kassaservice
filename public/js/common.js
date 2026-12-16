// Barcha ekranlar uchun umumiy yordamchilar: API, pul formati, modal oyna, xabarlar.

// Brauzer xotirasi yopiq bo'lsa (masalan, maxfiy rejim) — vaqtinchalik xotira.
const store = (() => {
  try {
    localStorage.setItem('__t', '1');
    localStorage.removeItem('__t');
    return localStorage;
  } catch {
    const mem = new Map();
    return { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  }
})();

export const session = {
  get token() { return store.getItem('kassa_token'); },
  get user() { try { return JSON.parse(store.getItem('kassa_user')); } catch { return null; } },
  save(token, user) {
    store.setItem('kassa_token', token);
    store.setItem('kassa_user', JSON.stringify(user));
  },
  clear() {
    store.removeItem('kassa_token');
    store.removeItem('kassa_user');
  },
};

export class ApiError extends Error {
  constructor(status, message, data = null) { super(message); this.status = status; this.data = data; }
}

// opts.token — boshqa xodim nomidan so'rov (masalan, kassada administrator PIN-kodi bilan)
// Xodimda huquq yo'q bo'lsa (masalan, qaytarish), administrator PIN-kodi so'raladi va so'rov qayta yuboriladi.
export async function api(method, path, body, opts = {}) {
  const token = opts.token ?? session.token;
  const res = await fetch('/api' + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.overridePin ? { 'X-Override-Pin': opts.overridePin } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (res.status === 403 && data?.code === 'need_permission' && !opts.noOverride) {
    if (opts.overridePin) toast(data.error, 'error');
    const pin = await askPin('Нужно разрешение', `«${data.title}» — введите PIN администратора или сотрудника с этим правом.`);
    if (!pin) throw new ApiError(403, 'Отменено');
    return api(method, path, body, { ...opts, overridePin: pin });
  }
  if (res.status === 401 && !path.startsWith('/auth/login') && !opts.token) {
    session.clear();
    location.href = '/?next=' + encodeURIComponent(location.pathname);
    throw new ApiError(401, 'Войдите в систему');
  }
  if (!res.ok) throw new ApiError(res.status, data?.error || `Ошибка ${res.status}`, data);
  return data;
}

// Matn (CSV) yuklab olish
export async function download(path, filename) {
  const res = await fetch('/api' + path, { headers: { Authorization: `Bearer ${session.token}` } });
  if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => null))?.error || 'Ошибка');
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// Sahifa ochilganda: kirilmagan bo'lsa — kirish ekraniga.
export async function requireLogin(roles) {
  if (!session.token) {
    location.href = '/?next=' + encodeURIComponent(location.pathname);
    return new Promise(() => {});
  }
  const { user, perms } = await api('GET', '/auth/me');
  if (user.role !== 'admin' && !roles.includes(user.role)) {
    location.href = '/';
    return new Promise(() => {});
  }
  user.perms = perms ?? [];
  return user;
}

export async function logout() {
  // Serversiz demo: har bir ekranning sessiyasi doimiy, shuning uchun faqat kirish ekraniga qaytamiz
  if (window.__DEMO_SESSION__ !== undefined) { window.parent.postMessage({ __kassa: 1, type: 'logout' }, '*'); return; }
  try { await api('POST', '/auth/logout'); } catch { /* baribir chiqamiz */ }
  session.clear();
  location.href = '/';
}

// --- Pul: API kopeykada, ekranda rubl ---
const fmt = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const money = (k) => `${fmt.format((k ?? 0) / 100)} ₽`;
export const toKopecks = (rub) => {
  const n = Number(String(rub).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};
export const rubles = (k) => String((k ?? 0) / 100).replace('.', ',');

export const METHOD = { cash: 'Наличные', card: 'Карта', sbp: 'СБП (QR)', yandex: 'Яндекс', mixed: 'Смешанная' };
export const ORDER_TYPE = { takeaway: 'С собой', hall: 'В зале', delivery: 'Доставка' };
export const SOURCE = { pos: 'Касса', yandex: 'Яндекс', site: 'Сайт' };
export const DELIVERY = { waiting: 'Ждёт курьера', on_way: 'В пути', delivered: 'Доставлен' };
export const ROLE = { admin: 'Администратор', cashier: 'Кассир', kitchen: 'Кухня', courier: 'Курьер' };
export const STATUS = { new: 'Новый', cooking: 'Готовится', ready: 'Готов', done: 'Выдан', cancelled: 'Отменён' };

export const time = (s) => (s ? s.slice(11, 16) : '');
export const dateTime = (s) => (s ? `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)} ${s.slice(11, 16)}` : '');
export function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// --- HTML ---
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// --- Xabar (pastda o'ngda) ---
export function toast(text, kind = '') {
  let box = document.getElementById('toasts');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toasts';
    document.body.append(box);
  }
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = text;
  box.append(el);
  setTimeout(() => el.remove(), kind === 'error' ? 6000 : 4000);
}

// --- Modal oyna. Qaytaradi: { el, close } ---
export function modal(html, { wide = false, onClose } = {}) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal ${wide ? 'wide' : ''}">${html}</div>`;
  document.body.append(back);
  const close = () => {
    back.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  back.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  const first = back.querySelector('input, select, textarea');
  if (first) setTimeout(() => first.focus(), 30);
  return { el: back.firstElementChild, close };
}

export function confirmBox(text, { ok = 'Да', danger = false } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const m = modal(`<h2>${esc(text)}</h2>
      <div class="actions"><button class="btn" data-close>Отмена</button>
      <button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(ok)}</button></div>`,
    { onClose: () => { if (!answered) resolve(false); } });
    m.el.querySelector('[data-ok]').addEventListener('click', () => { answered = true; m.close(); resolve(true); });
  });
}

// --- Real vaqt hodisalari (yangi buyurtmalar) ---
export function listen(handlers, token = session.token) {
  const es = new EventSource('/api/events?token=' + encodeURIComponent(token));
  for (const [type, fn] of Object.entries(handlers)) {
    es.addEventListener(type, (e) => fn(JSON.parse(e.data)));
  }
  return es;
}

// Yangi buyurtma kelganda qisqa ovoz.
export function beep() {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.2, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.5);
  } catch { /* ovoz bo'lmasa ham ishlaydi */ }
}

// PIN so'rash (ruxsat uchun). Qaytaradi: PIN yoki null.
export function askPin(title, text = '') {
  return new Promise((resolve) => {
    let done = false;
    const m = modal(`<h2>${esc(title)}</h2>
      ${text ? `<div class="muted" style="margin-bottom:12px">${esc(text)}</div>` : ''}
      <label class="field">PIN<input class="input" id="pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off"></label>
      <div class="actions"><button class="btn" data-close>Отмена</button><button class="btn primary" id="ok">Подтвердить</button></div>`,
    { onClose: () => { if (!done) resolve(null); } });
    const go = () => {
      const v = $('#pin', m.el).value.trim();
      if (!/^\d{4,8}$/.test(v)) return toast('PIN — от 4 до 8 цифр', 'error');
      done = true;
      m.close();
      resolve(v);
    };
    $('#ok', m.el).addEventListener('click', go);
    $('#pin', m.el).addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
}

// Matn so'rash (masalan, bekor qilish sababi). options — tez tanlanadigan javoblar.
export function promptText(title, { label = '', options = [], value = '', required = true } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal(`<h2>${esc(title)}</h2>
      ${options.length ? `<div class="chips">${options.map((o) => `<button class="btn small" data-o="${esc(o)}">${esc(o)}</button>`).join('')}</div>` : ''}
      <label class="field">${esc(label)}<input class="input" id="txt" value="${esc(value)}" maxlength="200"></label>
      <div class="actions"><button class="btn" data-close>Отмена</button><button class="btn primary" id="ok">OK</button></div>`,
    { onClose: () => { if (!done) resolve(null); } });
    const go = () => {
      const v = $('#txt', m.el).value.trim();
      if (required && !v) return toast('Заполните поле', 'error');
      done = true;
      m.close();
      resolve(v);
    };
    $$('[data-o]', m.el).forEach((b) => b.addEventListener('click', () => { $('#txt', m.el).value = b.dataset.o; go(); }));
    $('#ok', m.el).addEventListener('click', go);
    $('#txt', m.el).addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
}

// Tez-tez chaqiriladigan funksiyani kechiktirish
export function debounce(fn, ms = 250) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
