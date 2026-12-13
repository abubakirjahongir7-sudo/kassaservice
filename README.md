# Kassa Service

Kafe va fastfud uchun kassa dasturi (POS). Noutbukda ishlaydi, brauzer orqali ochiladi.

## Bir qarashda

| Ekran | Manzil | Kim uchun |
|---|---|---|
| Kirish (PIN-kod) | `http://localhost:3000` | hamma |
| Kassa | `/kassa` | kassir |
| Oshxona ekrani | `/kitchen` | oshpaz (planshet yoki ikkinchi monitor) |
| Admin panel | `/admin` | egasi / administrator |

**Tayyor funksiyalar:**
- Kassa: menyudan tanlash, savat, oshxona uchun izoh
- To'lov: naqd (qaytim hisoblanadi), karta, QR (SBP)
- Chek (54-FZ): ATOL fiskal registratori orqali
- Smena: ochish, X-hisobot, yopish + Z-hisobot, 24 soatdan oshsa ogohlantirish
- Oshxona ekrani: Yangi → Tayyorlanmoqda → Tayyor → Berildi; real vaqtda yangilanadi, ovozli signal
- Yandex buyurtmalari kassaga va oshxonaga tushadi
- Admin: menyu (kategoriya, taom, narx, QQS), buyurtmalar, qaytarish, kunlik/oylik hisobot, xarajatlar, foyda, smenalar, xodimlar, sozlamalar

## Uskunalar holati

Har bir uskuna uchun dasturda alohida "rozetka" (drayver) bor. Hozir hammasi **sinov rejimida** ishlaydi. Haqiqiy uskuna ulanganda faqat o'sha qism o'zgaradi.

| Qism | Hozir | Haqiqiy ulash uchun kerak |
|---|---|---|
| Chek printeri | Sinov (chek faqat dasturda) | ATOL registratori + "ATOL Web Server" drayveri. Kod tayyor (`src/adapters/fiscal/atol.js`), haqiqiy qurilmada sinash kerak |
| Karta terminali | Sinov yoki "alohida terminal" rejimi | Bank tanlanadi → uning drayveri `src/adapters/terminal/` ga qo'shiladi |
| QR (SBP) | Sinov (5 soniyada "to'landi") | Bank shartnomasi va API kalitlari → `src/adapters/sbp/` |
| Yandex | Kirish manzili tayyor + sinov buyurtma | Yandex bilan shartnoma, API hujjati va kalitlar → `src/adapters/yandex/` |

"Alohida terminal" rejimi hozir ham haqiqiy ishda ishlatilsa bo'ladi. Kassir summani terminalga o'zi kiritadi, keyin kassada "Оплата прошла" tugmasini bosadi.

## O'rnatish (Windows noutbuk)

1. **Node.js 22** (yoki undan yangi) versiyasini o'rnating: https://nodejs.org (LTS versiya).
2. Loyihani yuklab oling (GitHub → Code → Download ZIP) va papkaga oching.
3. Shu papkada terminal (PowerShell) oching va bir marta yozing:
   ```
   npm install
   ```
4. Ishga tushirish:
   ```
   npm start
   ```
5. Brauzerda oching: `http://localhost:3000`

**Birinchi kirish:** administrator PIN-kodi `1234`. Admin panel → "Сотрудники" bo'limida uni darhol o'zgartiring va kassirlarni qo'shing.

**Oshxona planshetini ulash:** planshet noutbuk bilan bir Wi-Fi tarmog'ida bo'lishi kerak. `npm start` ekranda `http://192.168.x.x:3000/kitchen` ko'rinishidagi manzilni chiqaradi. Shu manzilni planshet brauzerida oching.

**Ma'lumotlar** `data/kassa.db` faylida saqlanadi. Shu faylni muntazam nusxalab qo'ying (zaxira).

## Birinchi ish kuni (qisqa yo'riqnoma)

1. Admin → **Меню**: kategoriyalar va taomlarni narxi bilan qo'shing.
2. Admin → **Сотрудники**: kassir va oshpazni o'z PIN-kodi bilan qo'shing.
3. Admin → **Настройки**: zavedeniye nomi, soliq tizimi, terminal rejimi.
4. Kassir kiradi → **Открыть смену** → sotadi.
5. Kun oxirida → **Закрыть смену** (Z-hisobot).
6. Admin → **Отчёты** va **Расходы**: kunlik va oylik natijalar.

## Dasturchilar uchun

- Node.js 22, Express, SQLite (Node.js ichidagi `node:sqlite`, qo'shimcha o'rnatish shart emas)
- Ekranlar oddiy HTML + JavaScript (`public/`), yig'ish (build) bosqichi yo'q
- Barcha pul summalari **kopeykada** butun son sifatida saqlanadi (15000 = 150 ₽)
- Testlar: `npm test`

```
src/
  server.js          ishga tushirish
  api.js             API manzillari (server va demo uchun umumiy)
  app.js             HTTP server (Express)
  sql.js, db.js      baza tuzilmasi
  services/          biznes-logika: menyu, buyurtmalar, smenalar, hisobotlar, xodimlar
  adapters/          uskunalar: fiscal (chek), terminal, sbp, yandex
public/              ekranlar: kirish, kassa, oshxona, admin
test/                avtomatik testlar
demo/                serversiz demo yig'uvchi (npm run build:demo)
```

## Demo (serversiz)

`npm run build:demo` buyrug'i `dist/demo.html` faylini yaratadi. Bu bitta fayl: uni brauzerda ochsangiz, dastur server va internetsiz ishlaydi (kassa, oshxona, admin — tepadagi yorliqlar orqali). Ichida sinov menyusi va 2 haftalik sinov savdolari bor. Sahifa yangilansa, ma'lumotlar qaytadan boshlanadi.

Demo haqiqiy dastur kodini ishlatadi (`src/api.js` va `src/services/`). Faqat baza brauzer ichida (sql.js) ishlaydi.
