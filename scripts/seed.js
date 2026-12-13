// Sinov bazasini namuna ma'lumotlar bilan to'ldirish: npm run seed
// DIQQAT: faqat bo'sh (yangi) bazaga. Haqiqiy kafe bazasida ishlatmang.
import { createApp } from '../src/app.js';
import { seedDemo } from '../src/seed.js';

const file = process.env.DB_FILE || 'data/kassa.db';
const { api, db } = createApp({ dbFile: file, log: { info() {}, error: console.error } });
if (db.prepare('SELECT COUNT(*) AS c FROM products').get().c > 0) {
  console.error('Baza bo\'sh emas — namuna ma\'lumotlar qo\'shilmadi.');
  process.exit(1);
}
const call = async (method, path, body, token) => {
  const out = await api.handle({ method, path, query: {}, body, ip: 'seed', get: (n) => (n.toLowerCase() === 'authorization' && token ? `Bearer ${token}` : undefined) });
  if (out.status >= 400) throw new Error(`${path}: ${out.body.error}`);
  return out.body;
};
const admin = (await call('POST', '/auth/login', { pin: '1234' })).token;
await seedDemo(call, admin, { db });
console.log(`Tayyor: ${file}. PIN: admin 1234, kassir 1111, oshxona 2222, kuryer 3333`);
