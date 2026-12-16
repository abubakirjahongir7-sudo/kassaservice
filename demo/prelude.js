// Har bir demo ekrani (iframe) ichida birinchi ishlaydi.
// fetch va EventSource so'rovlarini tashqi oynadagi demo-serverga postMessage orqali yuboradi
// (yon panel kabi himoyalangan muhitda ichki oynalar bir-biriga faqat shu yo'l bilan murojaat qila oladi).
(() => {
  const { token, user } = window.__DEMO_SESSION__ ?? {};

  // Kirish ma'lumotlari: har bir ekran o'z roli bilan avtomatik kirgan
  const mem = new Map(token ? [['kassa_token', token], ['kassa_user', JSON.stringify(user)]] : []);
  const fakeStorage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  try { Object.defineProperty(window, 'localStorage', { value: fakeStorage, configurable: true }); } catch { /* */ }

  const pending = new Map();
  const listeners = new Set();
  let seq = 0;
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || m.__kassa !== 1) return;
    if (m.type === 'res') {
      pending.get(m.id)?.(m);
      pending.delete(m.id);
    } else if (m.type === 'event') {
      for (const fn of listeners) fn(m.event, m.data);
    }
  });
  const rpc = (req) => new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, resolve);
    window.parent.postMessage({ __kassa: 1, type: 'req', id, req }, '*');
  });

  const parse = (url) => {
    const u = new URL(url, 'http://demo.local');
    return { path: u.pathname.replace(/^\/api/, ''), query: Object.fromEntries(u.searchParams) };
  };

  window.fetch = async (url, opts = {}) => {
    const { path, query } = parse(url);
    const headers = Object.fromEntries(Object.entries(opts.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const out = await rpc({
      method: (opts.method ?? 'GET').toUpperCase(),
      path,
      query,
      body: opts.body ? JSON.parse(opts.body) : undefined,
      headers,
    });
    if (out.raw) return new Response(out.body, { status: out.status, headers: { 'Content-Type': out.contentType } });
    return new Response(JSON.stringify(out.body), { status: out.status, headers: { 'Content-Type': 'application/json' } });
  };

  // "/kitchen", "/admin" kabi havolalar: demoda tashqi oyna kerakli ekranni ochadi
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href^="/"]');
    if (!a || e.defaultPrevented) return;
    e.preventDefault();
    window.parent.postMessage({ __kassa: 1, type: 'nav', path: new URL(a.getAttribute('href'), 'http://demo.local').pathname }, '*');
  });

  window.EventSource = class {
    constructor() {
      this.handlers = {};
      this.fn = (type, data) => {
        for (const h of this.handlers[type] ?? []) h({ data: JSON.stringify(data) });
      };
      listeners.add(this.fn);
      setTimeout(() => this.onopen?.(), 0);
    }
    addEventListener(type, fn) { (this.handlers[type] ??= []).push(fn); }
    close() { listeners.delete(this.fn); }
  };
})();
