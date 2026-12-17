// Namuna ma'lumotlar (demo va sinov uchun): kafe menyusi, modifikatorlar, stollar, ombor, chegirmalar,
// xodimlar va oxirgi 2 haftalik sotuvlar tarixi. Haqiqiy ishga tushirishda ishlatilmaydi.
import { now } from './sql.js';

const MENU = [
  ['Шаверма', 'kitchen', [['Шаверма классика', 350, 8, 'shav'], ['Шаверма сырная', 390, 8, 'shav'], ['Шаверма острая', 370, 8, 'shav'], ['Шаверма с говядиной', 450, 10, 'shav'], ['Шаверма в пите', 360, 8, 'shav']]],
  ['Горячее', 'kitchen', [['Плов', 420, 5], ['Люля-кебаб', 480, 15], ['Шашлык из курицы', 450, 18], ['Картофель фри', 150, 6]]],
  ['Супы и салаты', 'kitchen', [['Лагман', 390, 7], ['Чечевичный суп', 280, 4], ['Салат Цезарь', 380, 7], ['Салат овощной', 220, 5]]],
  ['Комбо', 'kitchen', [['Комбо: шаверма + фри + напиток', 590, 10, 'combo']]],
  ['Напитки', 'bar', [['Кола 0,5', 120, 1], ['Айран', 100, 1], ['Морс', 110, 1], ['Чай чёрный', 80, 3], ['Кофе латте', 190, 4, 'coffee'], ['Капучино', 180, 4, 'coffee']]],
  ['Десерты', 'bar', [['Пахлава', 180, 2], ['Чизкейк', 260, 2]]],
];

// menu: false — taomlar, modifikatorlar, texkartalar va sotuvlar tarixisiz (menyuni foydalanuvchi o'zi to'ldiradi)
export async function seedDemo(call, admin, { history = true, db = null, menu = true } = {}) {
  await call('PATCH', '/settings', {
    company_name: 'Моё кафе', delivery_fee: '15000', site_orders: '1', kitchen_printer: 'mock',
  }, admin);

  const g = {};
  const products = {};
  if (menu) {
    // Modifikator guruhlari
    const group = async (key, name, min, max, mods) => {
      g[key] = (await call('POST', '/modifier-groups', { name, min, max }, admin)).id;
      g[key + 'Mods'] = [];
      for (const [n, rub] of mods) g[key + 'Mods'].push((await call('POST', '/modifiers', { groupId: g[key], name: n, price: rub * 100 }, admin)).id);
    };
    await group('size', 'Размер', 1, 1, [['Стандарт', 0], ['Большая', 100]]);
    await group('sauce', 'Соус', 0, 2, [['Чесночный', 0], ['Острый', 0], ['Сырный', 40]]);
    await group('extra', 'Добавки', 0, 3, [['Сыр', 60], ['Халапеньо', 40], ['Двойное мясо', 150]]);
    await group('milk', 'Молоко', 0, 1, [['Обычное', 0], ['Овсяное', 60], ['Без лактозы', 40]]);
    await group('drink', 'Напиток к комбо', 1, 1, [['Кола 0,5', 0], ['Айран', 0], ['Морс', 0]]);

    let sort = 0;
    for (const [cat, station, items] of MENU) {
      const c = await call('POST', '/categories', { name: cat, sort: ++sort }, admin);
      for (const [name, rub, cook, kind] of items) {
        const modifierGroupIds = kind === 'shav' ? [g.size, g.sauce, g.extra] : kind === 'combo' ? [g.drink, g.sauce] : kind === 'coffee' ? [g.milk] : [];
        const p = await call('POST', '/products', {
          name, price: rub * 100, categoryId: c.id, station, cookMinutes: cook, modifierGroupIds,
          vat: station === 'bar' ? 'none' : 'none', barcode: name === 'Кола 0,5' ? '4600000000017' : undefined,
        }, admin);
        products[name] = p.id;
      }
    }
  }

  // Zal va stollar
  const hall = await call('POST', '/halls', { name: 'Зал', sort: 1 }, admin);
  for (let i = 1; i <= 8; i++) await call('POST', '/tables', { hallId: hall.id, name: `Стол ${i}`, seats: i <= 4 ? 2 : 4, sort: i }, admin);
  const terrace = await call('POST', '/halls', { name: 'Терраса', sort: 2 }, admin);
  for (let i = 1; i <= 4; i++) await call('POST', '/tables', { hallId: terrace.id, name: `Т-${i}`, seats: 4, sort: i }, admin);

  // Ombor va texkartalar
  const ing = {};
  for (const [name, unit, min, cost] of [
    ['Курица (филе)', 'кг', 3, 42000], ['Говядина', 'кг', 2, 75000], ['Лаваш', 'шт', 20, 2500], ['Пита', 'шт', 10, 3000],
    ['Овощи (микс)', 'кг', 3, 18000], ['Соус чесночный', 'кг', 1, 30000], ['Сыр', 'кг', 1, 70000], ['Картофель фри (зам.)', 'кг', 3, 22000],
    ['Рис', 'кг', 3, 12000], ['Кола 0,5 (бут.)', 'шт', 24, 6000], ['Кофе (зерно)', 'кг', 0.5, 160000], ['Молоко', 'л', 3, 9000],
  ]) {
    ing[name] = (await call('POST', '/ingredients', { name, unit, minStock: min }, admin)).id;
    ing[name + ':cost'] = cost;
  }
  await call('POST', '/supplies', {
    supplier: 'ООО «Продукты»', comment: 'Первая поставка',
    lines: Object.keys(ing).filter((k) => !k.includes(':')).map((k) => {
      const qty = k.includes('бут') ? 48 : k === 'Лаваш' ? 150 : k === 'Пита' ? 40 : k.includes('Кофе') ? 2 : 15;
      return { ingredientId: ing[k], qty, sum: Math.round(qty * ing[k + ':cost']) };
    }),
  }, admin);
  if (menu) {
    const recipe = (kind, id, lines) => call('PUT', `/recipes/${kind}/${id}`, { lines: lines.map(([n, qty]) => ({ ingredientId: ing[n], qty })) }, admin);
    for (const n of ['Шаверма классика', 'Шаверма сырная', 'Шаверма острая']) await recipe('product', products[n], [['Курица (филе)', 0.15], ['Лаваш', 1], ['Овощи (микс)', 0.08], ['Соус чесночный', 0.03]]);
    await recipe('product', products['Шаверма сырная'], [['Курица (филе)', 0.15], ['Лаваш', 1], ['Овощи (микс)', 0.08], ['Соус чесночный', 0.03], ['Сыр', 0.04]]);
    await recipe('product', products['Шаверма с говядиной'], [['Говядина', 0.15], ['Лаваш', 1], ['Овощи (микс)', 0.08], ['Соус чесночный', 0.03]]);
    await recipe('product', products['Шаверма в пите'], [['Курица (филе)', 0.13], ['Пита', 1], ['Овощи (микс)', 0.06]]);
    await recipe('product', products['Картофель фри'], [['Картофель фри (зам.)', 0.15]]);
    await recipe('product', products['Плов'], [['Рис', 0.12], ['Говядина', 0.08]]);
    await recipe('product', products['Кола 0,5'], [['Кола 0,5 (бут.)', 1]]);
    await recipe('product', products['Кофе латте'], [['Кофе (зерно)', 0.018], ['Молоко', 0.2]]);
    await recipe('product', products['Капучино'], [['Кофе (зерно)', 0.018], ['Молоко', 0.15]]);
    await recipe('product', products['Комбо: шаверма + фри + напиток'], [['Курица (филе)', 0.15], ['Лаваш', 1], ['Картофель фри (зам.)', 0.1]]);
    await recipe('modifier', g.extraMods[0], [['Сыр', 0.03]]);
    await recipe('modifier', g.extraMods[2], [['Курица (филе)', 0.1]]);
    await recipe('modifier', g.drinkMods[0], [['Кола 0,5 (бут.)', 1]]);
  }

  // Chegirmalar
  await call('POST', '/discounts', { name: 'Сотрудникам', kind: 'percent', value: 30, mode: 'manual' }, admin);
  await call('POST', '/discounts', { name: 'Студентам', kind: 'percent', value: 10, mode: 'manual' }, admin);
  await call('POST', '/discounts', { name: 'Счастливые часы', kind: 'percent', value: 15, mode: 'auto', days: '12345', timeFrom: '15:00', timeTo: '17:00' }, admin);
  await call('POST', '/discounts', { name: 'Промокод на 100 ₽', kind: 'amount', value: 10000, mode: 'promo', promoCode: 'PROMO100', minTotal: 50000 }, admin);

  // Xodimlar va mijozlar
  await call('POST', '/users', { name: 'Анна (кассир)', role: 'cashier', pin: '1111', hourlyRate: 25000 }, admin);
  await call('POST', '/users', { name: 'Повар', role: 'kitchen', pin: '2222', hourlyRate: 30000 }, admin);
  await call('POST', '/users', { name: 'Тимур (курьер)', role: 'courier', pin: '3333', hourlyRate: 22000 }, admin);
  for (const [phone, name] of [['79001234567', 'Иван'], ['79161112233', 'Мария'], ['79265554433', 'Алишер']]) {
    await call('POST', '/customers', { phone, name, consent: true }, admin);
  }

  if (menu && history && db) seedHistory(db);
  return { products };
}

// Oxirgi 13 kunlik sotuvlar tarixi (hisobotlar bo'sh bo'lmasligi uchun). To'g'ridan-to'g'ri SQL bilan.
function seedHistory(db) {
  const products = db.prepare('SELECT p.*, (SELECT ROUND(SUM(r.qty * i.cost)) FROM recipes r JOIN ingredients i ON i.id = r.ingredient_id WHERE r.product_id = p.id) AS cost FROM products p').all();
  const main = products.filter((p) => p.station === 'kitchen');
  const bar = products.filter((p) => p.station === 'bar');
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const methods = ['cash', 'cash', 'card', 'card', 'card', 'card', 'sbp', 'yandex'];
  const types = ['takeaway', 'takeaway', 'hall', 'hall', 'hall', 'delivery'];
  const tables = db.prepare('SELECT id FROM tables').all();
  const cashier = db.prepare("SELECT id FROM users WHERE role = 'cashier' LIMIT 1").get()?.id ?? 1;
  const insShift = db.prepare('INSERT INTO shifts (number, opened_at, opened_by, cash_start, closed_at, closed_by, z_report) VALUES (?, ?, ?, 500000, ?, ?, ?)');
  const insOrder = db.prepare(`INSERT INTO orders (number, shift_id, source, external_id, order_type, table_id, guests, status, payment_status, payment_method,
      subtotal, total, cashier_id, created_at, paid_at, ready_at, fiscal)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'done', 'paid', ?, ?, ?, ?, ?, ?, ?, '{"ok":true,"mock":true}')`);
  const insItem = db.prepare('INSERT INTO order_items (order_id, product_id, name, price, qty, sum, vat, station, cook_minutes, cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const insPay = db.prepare('INSERT INTO order_payments (order_id, shift_id, method, amount, created_at) VALUES (?, ?, ?, ?, ?)');
  const insExp = db.prepare('INSERT INTO expenses (date, category, amount, comment) VALUES (?, ?, ?, ?)');
  const insTime = db.prepare('INSERT INTO time_entries (user_id, clock_in, clock_out) VALUES (?, ?, ?)');
  const staff = db.prepare("SELECT id FROM users WHERE role <> 'admin'").all();

  db.exec('BEGIN');
  let shiftNo = 0;
  for (let back = 13; back >= 1; back--) {
    const day = new Date();
    day.setDate(day.getDate() - back);
    const open = new Date(day); open.setHours(10, 0, 0);
    const close = new Date(day); close.setHours(22, 5, 0);
    shiftNo += 1;
    const shiftId = insShift.run(shiftNo, now(open), cashier, now(close), cashier, JSON.stringify({ demo: true })).lastInsertRowid;
    const weekend = [0, 6].includes(day.getDay());
    const count = (weekend ? 55 : 38) + Math.floor(Math.random() * 15);
    for (let n = 1; n <= count; n++) {
      const t = new Date(day);
      t.setHours(11 + Math.floor(Math.random() * 11), Math.floor(Math.random() * 60), Math.floor(Math.random() * 60));
      const lines = [{ p: pick(main), q: Math.random() < 0.25 ? 2 : 1 }];
      if (Math.random() < 0.7) lines.push({ p: pick(bar), q: 1 });
      if (Math.random() < 0.3) lines.push({ p: pick(main), q: 1 });
      const total = lines.reduce((a, l) => a + l.p.price * l.q, 0);
      const method = pick(methods);
      const type = method === 'yandex' ? 'delivery' : pick(types);
      const ts = now(t);
      const oid = insOrder.run(n, shiftId, method === 'yandex' ? 'yandex' : 'pos', method === 'yandex' ? `HIST-${shiftNo}-${n}` : null,
        type, type === 'hall' && tables.length ? pick(tables).id : null, type === 'hall' ? 1 + Math.floor(Math.random() * 4) : null,
        method, total, total, cashier, ts, ts, ts).lastInsertRowid;
      for (const l of lines) insItem.run(oid, l.p.id, l.p.name, l.p.price, l.q, l.p.price * l.q, l.p.vat, l.p.station, l.p.cook_minutes, l.p.cost ?? 0);
      insPay.run(oid, shiftId, method, total, ts);
    }
    const d = now(day).slice(0, 10);
    insExp.run(d, 'Продукты', (9000 + Math.floor(Math.random() * 4000)) * 100, 'Закупка на рынке');
    if (back === 10) insExp.run(d, 'Аренда', 12000000, 'Аренда помещения за месяц');
    if (back === 7) insExp.run(d, 'Упаковка', 650000, null);
    if (back === 5) insExp.run(d, 'Коммунальные', 1800000, 'Свет, вода');
    for (const s of staff) insTime.run(s.id, `${d} 09:5${Math.floor(Math.random() * 9)}:00`, `${d} 22:1${Math.floor(Math.random() * 9)}:00`);
  }
  db.exec('COMMIT');
}
