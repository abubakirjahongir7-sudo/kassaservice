// Ish vaqti hisobi (keldi / ketdi) va ish haqi hisoboti (soat × soatlik stavka).
import { badRequest } from '../errors.js';
import { now } from '../sql.js';

const minutesBetween = (a, b) => Math.max(0, Math.round((new Date(b.replace(' ', 'T')) - new Date(a.replace(' ', 'T'))) / 60000));

export function createStaff(db) {
  const openEntry = (userId) => db.prepare('SELECT * FROM time_entries WHERE user_id = ? AND clock_out IS NULL ORDER BY id DESC LIMIT 1').get(userId);

  return {
    status(userId) {
      const e = openEntry(userId);
      return { onShift: Boolean(e), since: e?.clock_in ?? null };
    },
    // Keldi/ketdi — bitta tugma: ochiq bo'lsa yopadi, bo'lmasa ochadi.
    punch(user) {
      const e = openEntry(user.id);
      if (e) {
        db.prepare('UPDATE time_entries SET clock_out = ? WHERE id = ?').run(now(), e.id);
        return { onShift: false, name: user.name, minutes: minutesBetween(e.clock_in, now()) };
      }
      db.prepare('INSERT INTO time_entries (user_id, clock_in) VALUES (?, ?)').run(user.id, now());
      return { onShift: true, name: user.name, since: now() };
    },
    onShiftNow() {
      return db.prepare(
        `SELECT u.id, u.name, u.role, t.clock_in FROM time_entries t JOIN users u ON u.id = t.user_id
         WHERE t.clock_out IS NULL ORDER BY t.clock_in`,
      ).all().map((r) => ({ id: r.id, name: r.name, role: r.role, since: r.clock_in }));
    },
    payroll(from, to) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(to ?? '')) throw badRequest('Неверный период');
      const rows = db.prepare(
        `SELECT t.*, u.name, u.role, u.hourly_rate FROM time_entries t JOIN users u ON u.id = t.user_id
         WHERE substr(t.clock_in, 1, 10) BETWEEN ? AND ? ORDER BY t.clock_in`,
      ).all(from, to);
      const byUser = new Map();
      const stamp = now();
      for (const r of rows) {
        const m = minutesBetween(r.clock_in, r.clock_out ?? stamp);
        const u = byUser.get(r.user_id) ?? { userId: r.user_id, name: r.name, role: r.role, rate: r.hourly_rate, minutes: 0, entries: [] };
        u.minutes += m;
        u.entries.push({ clockIn: r.clock_in, clockOut: r.clock_out, minutes: m });
        byUser.set(r.user_id, u);
      }
      const staff = [...byUser.values()].map((u) => ({ ...u, hours: Math.round(u.minutes / 6) / 10, pay: Math.round((u.minutes / 60) * u.rate) }));
      return { from, to, staff, total: staff.reduce((a, s) => a + s.pay, 0) };
    },
  };
}
