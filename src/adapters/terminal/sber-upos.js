// Sberbank karta terminali (pinpad) — "UPOS" dasturi orqali.
// Bank o'rnatadigan papkada (odatda C:\sc552) sb_pilot.exe bor. Kassa uni buyruq bilan chaqiradi:
//   sb_pilot.exe 1 <summa kopeykada>   — to'lov
//   sb_pilot.exe 3 <summa kopeykada>   — qaytarish
//   sb_pilot.exe 7                     — kunni yopish (сверка итогов)
// Natija shu papkadagi "e" faylida (1-qator: "kod,xabar"; 0 — muvaffaqiyatli), slip — "p" faylida.
// DIQQAT: haqiqiy terminalda hali sinalmagan. Bank texnigi UPOS'ni o'rnatgach birinchi to'lovni 1 ₽ bilan tekshiring.

// Fayl kodirovkasi UPOS versiyasiga qarab KOI8-R, CP866 yoki UTF-8 bo'ladi
export function decodeUpos(buf) {
  const cyr = (t) => /[А-яЁё]/.test(t);
  for (const enc of ['koi8-r', 'ibm866']) {
    try {
      const t = new TextDecoder(enc).decode(buf);
      if (cyr(t) && !/[\u2500-\u257f]/.test(t)) return t;
    } catch { /* kodirovka yo'q */ }
  }
  return new TextDecoder('utf-8').decode(buf);
}

export function parseUposResult(text) {
  const lines = String(text ?? '').split(/\r\n|\r|\n/);
  const [codeStr, ...msg] = (lines[0] ?? '').split(',');
  const code = Number.parseInt(codeStr, 10);
  if (!Number.isFinite(code)) return { ok: false, error: `Непонятный ответ терминала: ${lines[0] ?? ''}` };
  const message = msg.join(',').trim();
  if (code !== 0) return { ok: false, code, error: message || UPOS_ERRORS[code] || `Ошибка терминала, код ${code}` };
  return {
    ok: true,
    code,
    message,
    card: lines[1]?.trim() || null,
    authCode: lines[3]?.trim() || null,
    terminalId: lines[7]?.trim() || null,
    rrn: lines[9]?.trim() || null,
  };
}

const UPOS_ERRORS = {
  99: 'Пинпад не подключен',
  2000: 'Операция отменена на пинпаде',
  4451: 'Недостаточно средств',
  4452: 'Операция не прошла',
  7400: 'Операция заблокирована',
};

export function createSberUpos({ dir = 'C:\\sc552', timeoutSec = 120, runImpl = null, fsImpl = null } = {}) {
  async function exec(args) {
    const fs = fsImpl ?? (await import('node:fs/promises'));
    const { join } = await import('node:path');
    const eFile = join(dir, 'e');
    const pFile = join(dir, 'p');
    await fs.rm(eFile, { force: true });
    await fs.rm(pFile, { force: true });

    const run = runImpl ?? (async (file, argv, opts) => {
      const { execFile } = await import('node:child_process');
      return new Promise((resolve, reject) => {
        execFile(file, argv, opts, (err) => (err && err.killed ? reject(new Error('Терминал не ответил (таймаут)')) : resolve()));
      });
    });
    const exe = join(dir, process.platform === 'win32' ? 'sb_pilot.exe' : 'sb_pilot');
    try {
      await run(exe, args.map(String), { cwd: dir, timeout: timeoutSec * 1000, windowsHide: true });
    } catch (e) {
      if (e.code === 'ENOENT') return { ok: false, error: `Не найден ${exe}. Установлен ли UPOS Сбербанка?` };
      return { ok: false, error: e.message };
    }
    let result;
    try {
      result = parseUposResult(decodeUpos(await fs.readFile(eFile)));
    } catch {
      return { ok: false, error: 'Терминал не вернул результат (операция прервана?)' };
    }
    if (result.ok) {
      try { result.slip = decodeUpos(await fs.readFile(pFile)).trim(); } catch { result.slip = null; }
    }
    return result;
  }

  return {
    name: 'sber_upos',
    title: 'Сбербанк (UPOS, sb_pilot)',
    requiresConfirmation: false,
    async pay({ amount }) {
      const r = await exec([1, amount]);
      return r.ok ? { ok: true, ref: r.rrn, authCode: r.authCode, card: r.card, slip: r.slip, amount } : r;
    },
    async refund({ amount }) {
      const r = await exec([3, amount]);
      return r.ok ? { ok: true, ref: r.rrn, slip: r.slip, amount } : r;
    },
    async closeDay() {
      return exec([7]);
    },
  };
}
