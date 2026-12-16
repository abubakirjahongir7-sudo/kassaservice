# Kassapro

Kafe va fastfud uchun kassa dasturi (POS). Noutbukda ishlaydi, brauzer orqali ochiladi.

## Bir qarashda

| Ekran | Manzil | Kim uchun |
|---|---|---|
| Kirish (PIN-kod) | `http://localhost:3000` | hamma |
| Kassa | `/kassa` | kassir |
| Oshxona / bar ekrani | `/kitchen` | oshpaz, barmen (planshet yoki ikkinchi monitor) |
| Mijoz ekrani | `/display` | kassa yonidagi ikkinchi monitor |
| Buyurtmalar ekrani (TV) | `/board` | mehmonlar: «Готовится / Готово», tayyor raqam katta chiqadi va ovoz beradi |
| Kuryer | `/courier` | kuryer (telefonda) |
| Onlayn buyurtma | `/order` | mijozlar (sayt orqali) |
| Admin panel | `/admin` | egasi / administrator |
| Egasi ilovasi (telefon) | `/owner` | egasi: tushum, bekor qilish / qaytarish / chegirmalar, smena, 7 kunlik grafik |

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

Har bir uskuna uchun dasturda alohida drayver bor. Hammasi yozilgan va soxta (mock) javoblar bilan sinalgan.
Haqiqiy qurilma/kalit kelganda **faqat Admin → Настройки'da tanlanadi**, kod o'zgarmaydi.
Mijoz nimalarni olib berishi kerakligi: [docs/checklist-klient.md](docs/checklist-klient.md) (rus tilida).

| Qism | Drayver | Holat |
|---|---|---|
| Fiskal registrator (54-ФЗ) | ATOL Web Server (`src/adapters/fiscal/atol.js`) | Sotuv, qaytarish, chegirma qatorlarini bo'lish, kassir INN, elektron chek (SMS/email), Честный знак kodini tekshirish (ФФД 1.2), chek korreksiyasi, пречек, smena ochish/yopish, X/Z. Haqiqiy kassada birinchi kun sinash kerak |
| Честный знак | kassa + ATOL + ЛМ ЧЗ (`src/adapters/marking/lm-chz.js`) | DataMatrix skanerlash (ruscha klaviatura va GS ajratgich muammolari hal qilingan), GTIN tekshiruvi, takror sotishni taqiqlash, разрешительный режим (ЛМ ЧЗ orqali sotuvdan oldin tekshirish, chekka teg 1265) |
| Karta terminali | Sberbank UPOS / `sb_pilot.exe` (`src/adapters/terminal/sber-upos.js`) yoki "alohida terminal" | To'lov, qaytarish, сверка итогов (smena yopilganda avtomatik), slip chiqarish |
| QR (SBP) | T-Bank API v2 (`src/adapters/sbp/tbank.js`) | QR yaratish, holatni kuzatish, bekor qilish, qaytarish. Token imzosi bank hujjatidagi misol bilan tekshirilgan |
| Yandex Eda | POS-integratsiya API (`src/services/yandex-eda.js`) | Token, menyu (rasm, og'irlik, modifikatorlar), stop-list, buyurtma qabul qilish, holatlar, bekor qilish, ish vaqti, jurnal. Yandex'ning rasmiy Postman testlari: 36/36 o'tdi |
| Oshxona/bar printeri | ESC/POS tarmoq printeri (9100-port) | Бегунки va пречек |
| Telegram | Bot | Kunlik hisobot va bazaning zaxira nusxasi |

## Egasi ilovasi (telefonda)

Kassada ☰ → «Телефон владельца»: QR-kod chiqadi. Egasi telefon kamerasi bilan skanerlaydi, administrator PIN-kodi bilan kiradi va
brauzerda «Добавить на главный экран» bosadi — telefonda Kassapro belgisi paydo bo'ladi (App Store kerak emas, iPhone va Android).

- Kafe Wi-Fi tarmog'ida darhol ishlaydi.
- Uydan ko'rish uchun kassa kompyuterini internetga xavfsiz ulash kerak (masalan, Tailscale yoki Cloudflare Tunnel) — bu alohida sozlanadi.

## O'rnatish (Windows noutbuk)

1. Loyihani noutbukga yuklab oling (GitHub → Code → Download ZIP yoki `git clone`).
2. `windows\install.bat` ni ikki marta bosing. U Node.js'ni o'rnatadi (bo'lmasa), paketlarni o'rnatadi,
   kompyuter yoqilganda avtomatik ishga tushishni va ish stolida "Kassapro" yorlig'ini qo'yadi.
3. Kassa alohida oynada (Edge, to'liq ekran) ochiladi. Server qulasa — 3 soniyada o'zi qayta ishga tushadi.
4. Yangilash: `windows\update.bat` (bazadan oldin nusxa oladi).

**Mehmon ekrani va televizor avtomatik:** kassa kompyuteriga HDMI orqali qo'shimcha ekranlar ulangan bo'lsa,
kompyuter yonganda ular o'zi to'liq ekranda ochiladi (`windows\guest-screen.ps1`), chapdan o'ngga tartibda:
2-ekran — mehmon ekrani (`/display`), 3-ekran — buyurtmalar ekrani televizorda (`/board`). Ekran yetmasa — ortiqchasi ochilmaydi.
Har bir ekranda birinchi marta PIN-kodni bir marta kiriting (mehmon ekrani — kassir, televizor — kassir yoki oshpaz) — keyin eslab qoladi;
kassadagi «Выход» ularga ta'sir qilmaydi. Yopish: sichqonchani o'sha ekranga olib boring → Alt + F4.
Sozlash `start.bat` boshida: `set GUEST_SCREEN=0` — o'chirish; `set GUEST_SCREEN=board` — faqat televizor (mehmon ekrani yo'q bo'lsa).
(4-ekran bo'lsa — oshxona ekrani `/kitchen`.)

**Oshxona va boshqa ekranlar alohida kompyuterda:** oshxonadagi kompyuter (yoki televizor ortidagi mini-PC) yonganda o'z ekrani o'zi ochilishi uchun
`windows` papkasini (fleshkada) o'sha kompyuterga olib boring va `screen-setup.bat` ni bir marta ishga tushiring:
ekranni tanlaysiz (1 — oshxona, 2 — televizor, 3 — mehmon ekrani) va kassa IP manzilini yozasiz. Shundan keyin u kompyuter yoqilganda
kassa javob berishini kutadi va ekranni to'liq ekranda ochadi. PIN birinchi marta bir marta kiritiladi.
Televizor Wi-Fi orqali ulangan bo'lsa (kabelsiz), bu yerga tegishli emas: televizor yoki Android TV pristavkada brauzerni
avtomatik ochiladigan qilib sozlanadi (masalan, «Fully Kiosk Browser» ilovasi: boshlang'ich manzil `http://<IP>:3000/board`, «запуск при включении»). Oshxona Android planshetida ham xuddi shunday, manzil `…/kitchen`.

**Birinchi kirish:** administrator PIN-kodi `1234`. Kirgan zahoti dastur yangi PIN qo'yishni talab qiladi.

**Admin → Проверка оборудования** — hamma uskunalar holati bir joyda (kassa, terminal, SBP, printer, Yandex, Telegram, zaxira).

**Oshxona planshetini ulash:** planshet noutbuk bilan bir Wi-Fi tarmog'ida bo'lishi kerak. Server `http://192.168.x.x:3000/kitchen` manzilini chiqaradi (`data\server.log`). Shu manzilni planshet brauzerida oching.

**Ma'lumotlar** `data/kassa.db` faylida. Har kuni `data/backups/` ga zaxira nusxa olinadi (oxirgi 14 tasi), xohlasangiz Telegram'ga ham yuboriladi.

**Yangilash va eski baza:** 0.2 versiya bazasi (v2) avtomatik yangi tuzilmaga o'tkaziladi, oldin `kassa.db.v2-<vaqt>.bak` nusxasi olinadi. Ma'lumotlar saqlanadi.

**Internetga chiqarish (Yandex Eda va onlayn buyurtma uchun):** Cloudflare Tunnel — qarang [docs/checklist-klient.md](docs/checklist-klient.md), 7-band.

**Sinov ma'lumotlari:** `npm run seed` (PIN: admin 1234, kassir 1111, oshxona 2222, kuryer 3333). Haqiqiy kafe bazasida ishlatmang.

## Birinchi ish kuni (qisqa yo'riqnoma)

1. Admin → **Меню**: kategoriyalar va taomlarni narxi bilan qo'shing.
2. Admin → **Сотрудники**: kassir va oshpazni o'z PIN-kodi bilan qo'shing.
3. Admin → **Настройки**: zavedeniye nomi, soliq tizimi, kassa (ATOL), terminal, SBP kalitlari.
   Admin → **Проверка оборудования**: hamma yashil bo'lishi kerak.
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
  services/yandex-eda.js  Yandex Eda POS-integratsiya (Yandex o'zi murojaat qiladi: /api/yandex-eda/...)
  adapters/          uskunalar: fiscal (ATOL), terminal (Sber UPOS), sbp (T-Bank), printer, telegram
  seed.js            namuna ma'lumotlar (demo va npm run seed)
  backup.js          kunlik zaxira nusxa
public/js/marking.js Честный знак kodini tozalash (kassa va server uchun umumiy)
windows/             install.bat, start.bat, guest-screen.ps1, screen-setup.bat, update.bat, tunnel.bat
docs/                mijoz uchun ro'yxat (uskunalar, shartnomalar, kalitlar)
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
