// Честный знак — "разрешительный режим": har bir kod sotishdan OLDIN Lokal modul (ЛМ ЧЗ) orqali tekshiriladi.
// ЛМ ЧЗ — Честный знak bepul beradigan dastur, kafening o'z tarmog'ida ishlaydi (odatda http://localhost:5995).
//   GET /api/v1/status          — modul holati
//   GET /api/v1/cis/outCheck?cis=<kod>  (Basic auth) →
//     { code: 0, description, reqId, reqTimestamp, codes: [{ cis, found, valid, realizable, sold, utilised, isBlocked, expireDate, ... }] }
// Javobdagi reqId va reqTimestamp chekka "отраслевой реквизит" (teg 1265) sifatida yoziladi:
//   ФОИВ 030, hujjat 21.11.2023 № 1944, qiymat "UUID=<reqId>&Time=<reqTimestamp>".
// DIQQAT: haqiqiy ЛМ ЧЗ bilan hali sinalmagan. Birinchi kun test rejimida tekshiring.

export const PERMIT_FOIV = { fois: '030', date: '21.11.2023', number: '1944' };

export function permitIndustryInfo(permit) {
  if (!permit?.reqId) return null;
  return { ...PERMIT_FOIV, industryAttribute: `UUID=${permit.reqId}&Time=${permit.reqTimestamp}` };
}

// ЛМ javobidan: sotsa bo'ladimi va nima uchun yo'q
export function permitVerdict(body, now = Date.now()) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Пустой ответ локального модуля' };
  if (body.code !== undefined && Number(body.code) !== 0) return { ok: false, error: body.description || `Ошибка ЛМ ЧЗ, код ${body.code}` };
  const c = body.codes?.[0];
  if (!c) return { ok: false, error: 'Код не найден в ответе ЛМ ЧЗ' };
  const reasons = [];
  if (c.found === false) reasons.push('код не найден в Честном знаке');
  if (c.valid === false) reasons.push('код недействителен');
  if (c.utilised === false) reasons.push('код не нанесён (не в обороте)');
  if (c.realizable === false) reasons.push('товар не введён в оборот');
  if (c.sold === true) reasons.push('товар уже продан');
  if (c.isBlocked === true) reasons.push('продажа заблокирована');
  if (c.expireDate && Date.parse(c.expireDate) < now) reasons.push('истёк срок годности');
  if (c.errorCode) reasons.push(c.message || `ошибка ${c.errorCode}`);
  if (reasons.length) return { ok: false, error: `Продавать нельзя: ${reasons.join(', ')}` };
  return { ok: true, reqId: String(body.reqId ?? '').split('&')[0], reqTimestamp: body.reqTimestamp };
}

export function createLmChz({ url = 'http://localhost:5995', login = 'admin', password = 'admin', fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  const auth = `Basic ${btoa(unescape(encodeURIComponent(`${login}:${password}`)))}`;
  async function get(path) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${url.replace(/\/$/, '')}${path}`, { headers: { Authorization: auth }, signal: ctrl.signal });
      if (res.status === 401) throw new Error('ЛМ ЧЗ: неверный логин или пароль');
      const body = await res.json().catch(() => null);
      return { status: res.status, body };
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('ЛМ ЧЗ не ответил (таймаут)');
      if (/ЛМ ЧЗ/.test(e.message)) throw e;
      throw new Error(`ЛМ ЧЗ недоступен (${e.message}). Запущен ли локальный модуль?`);
    } finally {
      clearTimeout(t);
    }
  }
  return {
    async status() {
      try {
        const { status, body } = await get('/api/v1/status');
        return { ok: status === 200, status: body?.status ?? null, lastSync: body?.lastSync ?? null, raw: body };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },
    async check(code) {
      const { body } = await get(`/api/v1/cis/outCheck?cis=${encodeURIComponent(code)}`);
      return permitVerdict(body);
    },
  };
}
