# Kassapro

Kafe va fastfud uchun kassa dasturi (POS). Noutbukda ishlaydi, brauzer orqali ochiladi.

## Bir qarashda

| Ekran | Manzil | Kim uchun |
|---|---|---|
| Kirish (PIN-kod) | `http://localhost:3000` | hamma |
| Kassa | `/kassa` | kassir |
| Oshxona / bar ekrani | `/kitchen` | oshpaz, barmen (planshet yoki ikkinchi monitor) |
| Mijoz ekrani | `/display` | kassa yonidagi ikkinchi monitor |
| Kuryer | `/courier` | kuryer (telefonda) |
| Onlayn buyurtma | `/order` | mijozlar (sayt orqali) |
| Admin panel | `/admin` | egasi / administrator |

**Kassa:**
- Buyurtma turi: olib ketish, zalda (stol va mehmonlar soni), yetkazib berish (manzil, kuryer, yetkazish narxi)
- Zal plani: zallar va stollar, band stollar, ochiq hisoblar; hisobni keyinroq to'lash, taom qo'shish, hisobni bo'lish
- Modifikatorlar (o'lcham, sous, qo'shimchalar, min/max), har bir taomga izoh
- Chegirmalar: qo'lda, avtomatik (kun va soat bo'yicha), promokod; mijoz bonuslari (to'plash va yechish)
- To'lov: naqd, karta, QR (SBP), aralash to'lov (naqd + karta)
- Stop-list, shtrixkod skaneri, qidiruv, kassaga pul kiritish/olish, keldi/ketdi (ish vaqti)
- Ruxsat yo'q amal (chegirma, bekor qilish, qaytarish) uchun admin PIN-kodi so'raladi
- Bekor qilish va qaytarishda sabab yoziladi

**Oshxona:** sexlar (oshxona / bar), taom pishish vaqti va kechikish, modifikatorlar va izohlar, qo'shilgan taomlar alohida belgilanadi, sex printeriga chop etish (ESC/POS).

**Admin panel:** menyu va texkarta (tannarx, foodcost), modifikatorlar, ombor (kirim, hisobdan chiqarish, inventarizatsiya, harakat, kam qolganlar), zallar va stollar, chegirmalar, mijozlar bazasi, hisobotlar (ABC tahlil, foyda, kassir/manba/tur bo'yicha, Excel (CSV) yuklab olish), xarajatlar, smenalar, xodimlar (soatlik stavka, ish vaqti, maosh), ruxsatlar, Telegram kunlik hisobot, avtomatik zaxira nusxa.

## Uskunalar holati

Har bir uskuna uchun dasturda alohida "rozetka" (drayver) bor. Hozir hammasi **sinov rejimida** ishlaydi. Haqiqiy uskuna ulanganda faqat o'sha qism o'zgaradi.

| Qism | Hozir | Haqiqiy ulash uchun kerak |
|---|---|---|
| Chek printeri | Sinov (chek faqat dasturda) | ATOL registratori + "ATOL Web Server" drayveri. Kod tayyor (`src/adapters/fiscal/atol.js`), haqiqiy qurilmada sinash kerak |
| Karta terminali | Sinov yoki "alohida terminal" rejimi | Bank tanlanadi → uning drayveri `src/adapters/terminal/` ga qo'shiladi |
| QR (SBP) | Sinov (5 soniyada "to'landi") | Bank shartnomasi va API kalitlari → `src/adapters/sbp/` |
| Yandex | Kirish manzili tayyor + sinov buyurtma | Yandex bilan shartnoma, API hujjati va kalitlar → `src/adapters/yandex/` |
| Oshxona/bar printeri | Sinov | Tarmoq printeri (ESC/POS, 9100-port). Kod tayyor (`src/adapters/printer/`), haqiqiy printerda sinalmagan |
| Telegram hisobot | Kod tayyor | Bot tokeni va chat ID → Admin → Настройки. Haqiqiy botda sinalmagan |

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

**Ma'lumotlar** `data/kassa.db` faylida saqlanadi. Dastur har kuni `data/backups/` papkasiga zaxira nusxa oladi (oxirgi 14 tasi saqlanadi). Baribir vaqti-vaqti bilan nusxani boshqa joyga (fleshka, bulut) ham ko'chiring.

**Yangilash:** 0.1 versiyadagi eski baza yangi tuzilmaga to'g'ri kelmaydi. Dastur uni o'chirmaydi: `kassa.v0-<vaqt>.bak` nomi bilan saqlab, yangi bo'sh baza ochadi.

**Sinov ma'lumotlari:** bo'sh bazani namuna kafe bilan to'ldirish uchun `npm run seed` (PIN: admin 1234, kassir 1111, oshxona 2222, kuryer 3333). Haqiqiy kafe bazasida ishlatmang.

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
  adapters/          uskunalar: fiscal (chek), terminal, sbp, yandex, printer, telegram
  seed.js            namuna ma'lumotlar (demo va npm run seed)
  backup.js          kunlik zaxira nusxa
public/              ekranlar: kirish, kassa, oshxona, mijoz ekrani, kuryer, onlayn buyurtma, admin
test/                avtomatik testlar
demo/                serversiz demo yig'uvchi (npm run build:demo)
```

## Demo (serversiz)

`npm run build:demo` buyrug'i `dist/demo.html` faylini yaratadi. Bu bitta fayl: uni brauzerda ochsangiz, dastur server va internetsiz ishlaydi (kassa, oshxona, admin, mijoz ekrani, kuryer, sayt — tepadagi yorliqlar orqali). Ichida namuna kafe («Восток»), ombor, chegirmalar va 2 haftalik sinov savdolari bor. Zaxira nusxa demoda ishlamaydi. Sahifa yangilansa, ma'lumotlar qaytadan boshlanadi.

Demo haqiqiy dastur kodini ishlatadi (`src/api.js` va `src/services/`). Faqat baza brauzer ichida (sql.js) ishlaydi.

## Internetga joylash (bepul, sinov uchun)

- **Demo (GitHub Pages):** repo → Settings → Pages → Branch: `gh-pages`, papka `/ (root)` → Save. Bir necha daqiqadan keyin demo `https://<foydalanuvchi>.github.io/kassaservice/` manzilida ochiladi.
- **Haqiqiy server (Render.com, bepul):** render.com'ga GitHub orqali kiring → New → Blueprint → shu repo. `render.yaml` hamma narsani o'zi sozlaydi. Ishga tushganda namuna kafe ma'lumotlari qo'shiladi.
  - Bepul tarifda disk doimiy emas: server uxlab qolsa yoki qayta ishga tushsa, baza tozalanadi. Faqat ko'rsatish uchun.
  - Manzil hammaga ochiq: kirgandan keyin admin PIN-kodini (1234) darhol o'zgartiring.
