// Dasturni ishga tushirish: npm start
import { networkInterfaces } from 'node:os';
import { readFileSync } from 'node:fs';
import { createApp } from './app.js';

const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = process.env.DB_FILE || 'data/kassa.db';

const { app, defaultPin, api, backup, ctx } = createApp({ dbFile: DB_FILE });

// Har daqiqada: kunlik zaxira nusxa va Telegram hisobot
setInterval(() => {
  if (ctx.settings().backup_enabled === '1') {
    try {
      const made = backup.daily();
      // Nusxa boshqa joyda ham bo'lsin: noutbuk o'g'irlansa yoki buzilsa — Telegram'dan tiklanadi
      if (made?.ok && ctx.settings().backup_telegram === '1') {
        ctx.adapters().telegram.sendDocument(readFileSync(made.path), made.file, `${ctx.settings().company_name}: резервная копия базы`)
          .catch((e) => console.error('Telegram zaxira:', e.message));
      }
    } catch (e) { console.error('Zaxira nusxa xatosi:', e.message); }
  }
  api.tick().catch(() => {});
}, 60000).unref();

app.listen(PORT, '0.0.0.0', () => {
  console.log(`\nKassapro ishga tushdi:  http://localhost:${PORT}`);
  // Oshxona planshetini shu manzil orqali ulash mumkin (bir Wi-Fi tarmog'ida).
  for (const list of Object.values(networkInterfaces())) {
    for (const n of list ?? []) {
      if (n.family === 'IPv4' && !n.internal) console.log(`Tarmoqda (oshxona uchun): http://${n.address}:${PORT}/kitchen`);
    }
  }
  if (defaultPin) {
    console.log(`\nBirinchi ishga tushirish: administrator PIN = ${defaultPin}`);
    console.log('Admin panelda darhol o\'zgartiring!\n');
  }
});
