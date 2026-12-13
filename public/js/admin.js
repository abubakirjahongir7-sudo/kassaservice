// Admin panel: bugungi holat, buyurtmalar, menyu, hisobotlar, xarajatlar, smenalar, xodimlar, sozlamalar.
import {
  api, requireLogin, logout, money, toKopecks, rubles, esc, $, $$, toast, modal, confirmBox,
  METHOD, STATUS, time, dateTime, todayStr,
} from '/js/common.js';

const main = $('#main');
const ROLE = { admin: 'Администратор', cashier: 'Кассир', kitchen: 'Кухня' };
const VAT = { none: 'Без НДС', vat0: '0%', vat5: '5%', vat7: '7%', vat10: '10%', vat20: '20%', vat22: '22%' };

function tile(label, value, extra = '') {
  return `<div class="card tile-stat"><div class="label">${esc(label)}</div><div class="value num ${extra}">${value}</div></div>`;
}

function methodTable(byMethod) {
  return `<table class="table"><tbody>${Object.entries(byMethod).map(([m, v]) =>
    `<tr><td>${esc(METHOD[m])}</td><td class="r num">${money(v)}</td></tr>`).join('')}</tbody></table>`;
}

function productsTable(products, limit = 1000) {
  if (!products.length) return '<div class="muted">Нет продаж</div>';
  return `<table class="table"><thead><tr><th>Блюдо</th><th class="r">Кол-во</th><th class="r">Сумма</th></tr></thead><tbody>
    ${products.slice(0, limit).map((p) => `<tr><td>${esc(p.name)}</td><td class="r num">${p.qty}</td><td class="r num">${money(p.sum)}</td></tr>`).join('')}
  </tbody></table>`;
}

// Bitta seriyali ustunli diagramma (kunlar bo'yicha tushum). Ustiga sichqoncha olib borilsa — aniq qiymat.
function barChart(points) {
  const max = Math.max(...points.map((p) => p.value), 0);
  return `<div class="viz-root" data-chart>
    <div class="chart-max num">макс. ${money(max)}</div>
    <div class="chart">${points.map((p, i) => `
      <div class="slot" data-i="${i}" tabindex="0" aria-label="${esc(p.label)}: ${money(p.value)}">
        <div class="bar" style="height:${max ? Math.round((p.value / max) * 100) : 0}%"></div>
      </div>`).join('')}</div>
    <div class="chart-x">${points.map((p, i) => `<span>${i % Math.ceil(points.length / 16) === 0 ? esc(p.short) : ''}</span>`).join('')}</div>
  </div>`;
}

function wireChart(root, points) {
  const box = $('[data-chart]', root);
  if (!box) return;
  const tip = document.createElement('div');
  tip.className = 'tip hidden';
  box.append(tip);
  $$('.slot', box).forEach((s) => {
    const show = () => {
      const p = points[Number(s.dataset.i)];
      tip.innerHTML = `${esc(p.label)}<br><b>${money(p.value)}</b>${p.extra ? `<br>${esc(p.extra)}` : ''}`;
      const r = s.getBoundingClientRect();
      const br = box.getBoundingClientRect();
      tip.style.left = `${r.left - br.left + r.width / 2}px`;
      tip.style.top = `${$('.bar', s).getBoundingClientRect().top - br.top - 6}px`;
      tip.classList.remove('hidden');
    };
    s.addEventListener('mouseenter', show);
    s.addEventListener('focus', show);
    s.addEventListener('mouseleave', () => tip.classList.add('hidden'));
    s.addEventListener('blur', () => tip.classList.add('hidden'));
  });
}

// ===================== Bugun =====================
async function pageOverview() {
  const [r, shift] = await Promise.all([
    api('GET', `/reports/daily?date=${todayStr()}`),
    api('GET', '/shifts/current').then((x) => x.shift),
  ]);
  main.innerHTML = `<h1>Сегодня, ${todayStr().split('-').reverse().join('.')}</h1>
    <div class="tiles">
      ${tile('Выручка', money(r.revenue))}
      ${tile('Заказов', r.ordersCount)}
      ${tile('Средний чек', money(r.averageCheck))}
      ${tile('Расходы', money(r.expenses))}
      ${tile('Прибыль', money(r.profit), r.profit < 0 ? 'neg' : '')}
    </div>
    <div class="section card">
      ${shift
        ? `<span class="pill ${shift.overdue ? 'danger' : 'ok'}">Смена №${shift.number} открыта с ${time(shift.openedAt)} (${esc(shift.openedBy ?? '')})</span>
           <span class="muted" style="margin-left:10px">Наличных в кассе: <b class="num">${money(shift.cashInDrawer)}</b></span>`
        : '<span class="pill">Смена закрыта</span>'}
    </div>
    <div class="two">
      <div class="section"><h3>По способу оплаты</h3>${methodTable(r.byMethod)}</div>
      <div class="section"><h3>Популярные блюда</h3>${productsTable(r.products, 10)}</div>
    </div>`;
}

// ===================== Buyurtmalar =====================
async function pageOrders() {
  main.innerHTML = `<h1>Заказы</h1>
    <div class="toolbar">
      <label class="field">С<input type="date" class="input" id="from" value="${todayStr()}"></label>
      <label class="field">По<input type="date" class="input" id="to" value="${todayStr()}"></label>
      <label class="field">Источник<select class="input" id="src"><option value="">Все</option><option value="pos">Касса</option><option value="yandex">Яндекс</option></select></label>
      <button class="btn primary" id="show">Показать</button>
    </div>
    <div id="list"></div>`;
  const load = async () => {
    const q = new URLSearchParams({ from: $('#from').value, to: $('#to').value });
    if ($('#src').value) q.set('source', $('#src').value);
    const orders = await api('GET', `/orders?${q}`);
    $('#list').innerHTML = orders.length ? `<table class="table"><thead><tr>
      <th>№</th><th>Дата</th><th>Состав</th><th>Оплата</th><th class="r">Сумма</th><th>Статус</th><th>Чек</th><th>Кассир</th><th></th></tr></thead><tbody>
      ${orders.map((o) => `<tr>
        <td><b>${o.number}</b>${o.source === 'yandex' ? ' <span class="pill yandex">Яндекс</span>' : ''}</td>
        <td class="num">${dateTime(o.createdAt)}</td>
        <td>${o.items.map((i) => `${esc(i.name)} × ${i.qty}`).join('<br>')}${o.comment ? `<div class="muted">${esc(o.comment)}</div>` : ''}</td>
        <td>${esc(METHOD[o.paymentMethod] ?? '')}</td>
        <td class="r num">${money(o.total)}</td>
        <td>${o.paymentStatus === 'refunded' ? '<span class="pill danger">Возврат</span>' : esc(STATUS[o.status])}</td>
        <td>${o.fiscal?.ok ? `✓ ФД ${esc(o.fiscal.fiscalDocumentNumber ?? '')}` : o.fiscal ? `<span class="neg">${esc(o.fiscal.error ?? 'ошибка')}</span>` : '—'}</td>
        <td>${esc(o.cashier ?? '')}</td>
        <td>${o.source === 'pos' && o.paymentStatus === 'paid' ? `<button class="btn small danger" data-refund="${o.id}">Возврат</button>` : ''}</td>
      </tr>`).join('')}</tbody></table>` : '<div class="card muted">Заказов нет</div>';
    $$('[data-refund]').forEach((b) => b.addEventListener('click', () => refund(Number(b.dataset.refund), load)));
  };
  $('#show').addEventListener('click', () => load().catch((e) => toast(e.message, 'error')));
  await load();
}

async function refund(id, reload) {
  const o = await api('GET', `/orders/${id}`);
  const cfg = await api('GET', '/payments/config');
  const manualCard = o.paymentMethod === 'card' && cfg.terminal.requiresConfirmation;
  const text = `Вернуть ${money(o.total)} по заказу №${o.number} (${METHOD[o.paymentMethod]})?` +
    (manualCard ? ' Сначала сделайте возврат на терминале.' : '');
  if (!(await confirmBox(text, { ok: manualCard ? 'Возврат на терминале сделан' : 'Сделать возврат', danger: true }))) return;
  try {
    const r = await api('POST', `/orders/${id}/refund`, { terminalConfirmed: manualCard });
    toast(r.fiscal && !r.fiscal.ok ? `Возврат сделан, но чек не напечатан: ${r.fiscal.error}` : 'Возврат выполнен', r.fiscal && !r.fiscal.ok ? 'error' : '');
    await reload();
  } catch (e) { toast(e.message, 'error'); }
}

// ===================== Menyu =====================
async function pageMenu() {
  const { categories, products } = await api('GET', '/menu?all=1');
  const catName = (id) => categories.find((c) => c.id === id)?.name ?? '—';
  main.innerHTML = `<h1>Меню</h1>
    <div class="two">
      <div class="section">
        <div class="toolbar"><h3 style="flex:1">Категории</h3><button class="btn primary" id="addCat">+ Категория</button></div>
        <table class="table"><thead><tr><th>Название</th><th class="r">Порядок</th><th>На кассе</th><th></th></tr></thead><tbody>
        ${categories.map((c) => `<tr><td>${esc(c.name)}</td><td class="r">${c.sort}</td><td>${c.active ? 'Да' : '<span class="muted">Скрыта</span>'}</td>
          <td class="r"><button class="btn small" data-cat="${c.id}">Изменить</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Нет категорий</td></tr>'}
        </tbody></table>
      </div>
      <div class="section">
        <div class="toolbar"><h3 style="flex:1">Блюда</h3><button class="btn primary" id="addProd">+ Блюдо</button></div>
        <table class="table"><thead><tr><th>Название</th><th>Категория</th><th class="r">Цена</th><th>НДС</th><th>В продаже</th><th></th></tr></thead><tbody>
        ${products.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(catName(p.categoryId))}</td><td class="r num">${money(p.price)}</td><td>${VAT[p.vat] ?? p.vat}</td>
          <td>${p.active ? 'Да' : '<span class="muted">Нет</span>'}</td>
          <td class="r"><button class="btn small" data-prod="${p.id}">Изменить</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">Нет блюд</td></tr>'}
        </tbody></table>
      </div>
    </div>`;

  const catForm = (c) => {
    const m = modal(`<h2>${c ? 'Категория' : 'Новая категория'}</h2>
      <div class="row">
        <label class="field" style="flex:1">Название<input class="input" id="n" value="${esc(c?.name ?? '')}" maxlength="60"></label>
        <label class="field" style="width:100px">Порядок<input class="input" id="s" type="number" value="${c?.sort ?? 0}"></label>
      </div>
      ${c ? `<label style="display:block;margin-top:12px"><input type="checkbox" id="a" ${c.active ? 'checked' : ''}> Показывать на кассе</label>` : ''}
      <div class="actions">${c ? '<button class="btn danger" id="del" style="margin-right:auto">Удалить</button>' : ''}
        <button class="btn" data-close>Отмена</button><button class="btn primary" id="save">Сохранить</button></div>`);
    $('#save', m.el).addEventListener('click', async () => {
      const body = { name: $('#n', m.el).value, sort: $('#s', m.el).value };
      if (c) body.active = $('#a', m.el).checked;
      try {
        await (c ? api('PATCH', `/categories/${c.id}`, body) : api('POST', '/categories', body));
        m.close(); pageMenu();
      } catch (e) { toast(e.message, 'error'); }
    });
    $('#del', m.el)?.addEventListener('click', async () => {
      try { await api('DELETE', `/categories/${c.id}`); m.close(); pageMenu(); } catch (e) { toast(e.message, 'error'); }
    });
  };

  const prodForm = (p) => {
    const m = modal(`<h2>${p ? 'Блюдо' : 'Новое блюдо'}</h2>
      <div style="display:grid;gap:12px">
        <label class="field">Название<input class="input" id="n" value="${esc(p?.name ?? '')}" maxlength="120"></label>
        <div class="row">
          <label class="field" style="flex:1">Цена (₽)<input class="input" id="pr" inputmode="decimal" value="${p ? rubles(p.price) : ''}"></label>
          <label class="field" style="flex:1">Категория<select class="input" id="c"><option value="">Без категории</option>
            ${categories.map((c) => `<option value="${c.id}" ${p?.categoryId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        </div>
        <div class="row">
          <label class="field" style="flex:1">НДС<select class="input" id="v">${Object.entries(VAT).map(([k, v]) => `<option value="${k}" ${(p?.vat ?? 'none') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
          <label class="field" style="width:100px">Порядок<input class="input" id="s" type="number" value="${p?.sort ?? 0}"></label>
        </div>
        ${p ? `<label><input type="checkbox" id="a" ${p.active ? 'checked' : ''}> В продаже (видно на кассе)</label>` : ''}
      </div>
      <div class="actions">${p ? '<button class="btn danger" id="del" style="margin-right:auto">Удалить</button>' : ''}
        <button class="btn" data-close>Отмена</button><button class="btn primary" id="save">Сохранить</button></div>`);
    $('#save', m.el).addEventListener('click', async () => {
      const price = toKopecks($('#pr', m.el).value);
      if (!Number.isInteger(price) || price < 0) return toast('Неверная цена', 'error');
      const body = {
        name: $('#n', m.el).value, price, vat: $('#v', m.el).value, sort: $('#s', m.el).value,
        categoryId: $('#c', m.el).value ? Number($('#c', m.el).value) : null,
      };
      if (p) body.active = $('#a', m.el).checked;
      try {
        await (p ? api('PATCH', `/products/${p.id}`, body) : api('POST', '/products', body));
        m.close(); pageMenu();
      } catch (e) { toast(e.message, 'error'); }
    });
    $('#del', m.el)?.addEventListener('click', async () => {
      if (!(await confirmBox(`Удалить «${p.name}»? Можно просто снять с продажи.`, { ok: 'Удалить', danger: true }))) return;
      try { await api('DELETE', `/products/${p.id}`); m.close(); pageMenu(); } catch (e) { toast(e.message, 'error'); }
    });
  };

  $('#addCat').addEventListener('click', () => catForm(null));
  $('#addProd').addEventListener('click', () => prodForm(null));
  $$('[data-cat]').forEach((b) => b.addEventListener('click', () => catForm(categories.find((c) => c.id === Number(b.dataset.cat)))));
  $$('[data-prod]').forEach((b) => b.addEventListener('click', () => prodForm(products.find((p) => p.id === Number(b.dataset.prod)))));
}

// ===================== Hisobotlar =====================
async function pageReports() {
  main.innerHTML = `<h1>Отчёты</h1>
    <div class="toolbar">
      <label class="field">Тип<select class="input" id="kind"><option value="daily">За день</option><option value="monthly" selected>За месяц</option><option value="range">За период</option></select></label>
      <label class="field" data-k="daily">День<input type="date" class="input" id="day" value="${todayStr()}"></label>
      <label class="field" data-k="monthly">Месяц<input type="month" class="input" id="month" value="${todayStr().slice(0, 7)}"></label>
      <label class="field" data-k="range">С<input type="date" class="input" id="from" value="${todayStr().slice(0, 8)}01"></label>
      <label class="field" data-k="range">По<input type="date" class="input" id="to" value="${todayStr()}"></label>
      <button class="btn primary" id="show">Показать</button>
    </div>
    <div id="out"></div>`;
  const sync = () => $$('[data-k]').forEach((el) => el.classList.toggle('hidden', el.dataset.k !== $('#kind').value));
  $('#kind').addEventListener('change', sync);
  sync();

  const load = async () => {
    const k = $('#kind').value;
    const r = k === 'daily' ? await api('GET', `/reports/daily?date=${$('#day').value}`)
      : k === 'monthly' ? await api('GET', `/reports/monthly?month=${$('#month').value}`)
        : await api('GET', `/reports/range?from=${$('#from').value}&to=${$('#to').value}`);
    const points = (r.days ?? []).map((d) => ({
      label: d.date.split('-').reverse().join('.'), short: d.date.slice(8), value: d.revenue, extra: `заказов: ${d.ordersCount}`,
    }));
    $('#out').innerHTML = `
      <div class="tiles">
        ${tile('Выручка', money(r.revenue))}
        ${tile('Заказов', r.ordersCount)}
        ${tile('Средний чек', money(r.averageCheck))}
        ${tile('Расходы', money(r.expenses))}
        ${tile('Прибыль', money(r.profit), r.profit < 0 ? 'neg' : '')}
        ${tile(`Возвраты (${r.refunds.count})`, money(r.refunds.sum))}
      </div>
      ${points.length > 1 ? `<div class="section card"><h3>Выручка по дням</h3>${barChart(points)}</div>` : ''}
      <div class="two">
        <div class="section"><h3>По способу оплаты</h3>${methodTable(r.byMethod)}
          <h3 style="margin-top:16px">Касса / Яндекс</h3>
          <table class="table"><tbody><tr><td>Касса</td><td class="r num">${money(r.bySource.pos)}</td></tr>
          <tr><td>Яндекс</td><td class="r num">${money(r.bySource.yandex)}</td></tr></tbody></table>
          <h3 style="margin-top:16px">Расходы по статьям</h3>
          ${r.expensesByCategory.length ? `<table class="table"><tbody>${r.expensesByCategory.map((e) => `<tr><td>${esc(e.category)}</td><td class="r num">${money(e.sum)}</td></tr>`).join('')}</tbody></table>` : '<div class="muted">Нет расходов</div>'}
        </div>
        <div class="section"><h3>Продажи по блюдам</h3>${productsTable(r.products)}</div>
      </div>
      ${r.days ? `<div class="section"><h3>По дням</h3><table class="table"><thead><tr><th>Дата</th><th class="r">Заказов</th><th class="r">Выручка</th><th class="r">Расходы</th><th class="r">Прибыль</th></tr></thead><tbody>
        ${r.days.map((d) => `<tr><td class="num">${d.date.split('-').reverse().join('.')}</td><td class="r num">${d.ordersCount}</td><td class="r num">${money(d.revenue)}</td><td class="r num">${money(d.expenses)}</td><td class="r num ${d.profit < 0 ? 'neg' : ''}">${money(d.profit)}</td></tr>`).join('')}
      </tbody></table></div>` : ''}`;
    wireChart($('#out'), points);
  };
  $('#show').addEventListener('click', () => load().catch((e) => toast(e.message, 'error')));
  await load();
}

// ===================== Xarajatlar =====================
async function pageExpenses() {
  const month = todayStr().slice(0, 7);
  main.innerHTML = `<h1>Расходы</h1>
    <div class="toolbar">
      <label class="field">Месяц<input type="month" class="input" id="month" value="${month}"></label>
      <button class="btn" id="show">Показать</button>
      <span class="spacer" style="flex:1"></span>
      <button class="btn primary" id="add">+ Расход</button>
    </div>
    <div id="list"></div>`;
  const cats = await api('GET', '/expenses/categories');
  const presets = [...new Set(['Продукты', 'Аренда', 'Зарплата', 'Коммунальные', 'Упаковка', 'Реклама', ...cats])];

  const load = async () => {
    const m = $('#month').value;
    const [y, mm] = m.split('-').map(Number);
    const last = new Date(y, mm, 0).getDate();
    const list = await api('GET', `/expenses?from=${m}-01&to=${m}-${String(last).padStart(2, '0')}`);
    const total = list.reduce((a, e) => a + e.amount, 0);
    $('#list').innerHTML = `<div class="tiles">${tile('Итого за месяц', money(total))}</div>
      ${list.length ? `<table class="table"><thead><tr><th>Дата</th><th>Статья</th><th>Комментарий</th><th class="r">Сумма</th><th></th></tr></thead><tbody>
      ${list.map((e) => `<tr><td class="num">${e.date.split('-').reverse().join('.')}</td><td>${esc(e.category)}</td><td>${esc(e.comment ?? '')}</td>
        <td class="r num">${money(e.amount)}</td><td class="r"><button class="btn small" data-e="${e.id}">Изменить</button></td></tr>`).join('')}
      </tbody></table>` : '<div class="card muted">Расходов нет</div>'}`;
    $$('[data-e]').forEach((b) => b.addEventListener('click', () => form(list.find((e) => e.id === Number(b.dataset.e)))));
  };

  const form = (e) => {
    const m = modal(`<h2>${e ? 'Расход' : 'Новый расход'}</h2>
      <div style="display:grid;gap:12px">
        <div class="row">
          <label class="field" style="flex:1">Дата<input type="date" class="input" id="d" value="${e?.date ?? todayStr()}"></label>
          <label class="field" style="flex:1">Сумма (₽)<input class="input" id="am" inputmode="decimal" value="${e ? rubles(e.amount) : ''}"></label>
        </div>
        <label class="field">Статья<input class="input" id="c" list="cats" value="${esc(e?.category ?? '')}" maxlength="60">
          <datalist id="cats">${presets.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
        <label class="field">Комментарий<input class="input" id="cm" value="${esc(e?.comment ?? '')}" maxlength="300"></label>
      </div>
      <div class="actions">${e ? '<button class="btn danger" id="del" style="margin-right:auto">Удалить</button>' : ''}
        <button class="btn" data-close>Отмена</button><button class="btn primary" id="save">Сохранить</button></div>`);
    $('#save', m.el).addEventListener('click', async () => {
      const amount = toKopecks($('#am', m.el).value);
      if (!Number.isInteger(amount) || amount <= 0) return toast('Неверная сумма', 'error');
      const body = { date: $('#d', m.el).value, amount, category: $('#c', m.el).value, comment: $('#cm', m.el).value };
      try {
        await (e ? api('PATCH', `/expenses/${e.id}`, body) : api('POST', '/expenses', body));
        m.close(); load();
      } catch (err) { toast(err.message, 'error'); }
    });
    $('#del', m.el)?.addEventListener('click', async () => {
      try { await api('DELETE', `/expenses/${e.id}`); m.close(); load(); } catch (err) { toast(err.message, 'error'); }
    });
  };

  $('#show').addEventListener('click', () => load().catch((e) => toast(e.message, 'error')));
  $('#add').addEventListener('click', () => form(null));
  await load();
}

// ===================== Smenalar =====================
async function pageShifts() {
  const shifts = await api('GET', '/shifts');
  main.innerHTML = `<h1>Смены и Z-отчёты</h1>
    ${shifts.length ? `<table class="table"><thead><tr><th>№</th><th>Открыта</th><th>Закрыта</th><th class="r">Продаж</th><th class="r">Наличные</th><th class="r">Карта</th><th class="r">СБП</th><th class="r">Возвраты</th><th class="r">Итого</th></tr></thead><tbody>
    ${shifts.map((s) => `<tr>
      <td><b>${s.number}</b></td>
      <td class="num">${dateTime(s.openedAt)}<div class="muted">${esc(s.openedBy ?? '')}</div></td>
      <td class="num">${s.closedAt ? `${dateTime(s.closedAt)}<div class="muted">${esc(s.closedBy ?? '')}</div>` : `<span class="pill ${s.overdue ? 'danger' : 'ok'}">Открыта</span>`}</td>
      <td class="r num">${s.salesCount}</td>
      <td class="r num">${money(s.salesByMethod.cash)}</td>
      <td class="r num">${money(s.salesByMethod.card)}</td>
      <td class="r num">${money(s.salesByMethod.sbp)}</td>
      <td class="r num">${money(s.refundsTotal)}</td>
      <td class="r num"><b>${money(s.netTotal)}</b></td>
    </tr>`).join('')}</tbody></table>` : '<div class="card muted">Смен ещё не было</div>'}`;
}

// ===================== Xodimlar =====================
async function pageUsers() {
  const users = await api('GET', '/users');
  main.innerHTML = `<h1>Сотрудники</h1>
    <div class="toolbar"><span class="muted" style="flex:1">Каждый сотрудник входит со своим PIN-кодом. Кассир — касса, Кухня — только экран кухни, Администратор — всё.</span>
      <button class="btn primary" id="add">+ Сотрудник</button></div>
    <table class="table"><thead><tr><th>Имя</th><th>Роль</th><th>Статус</th><th></th></tr></thead><tbody>
    ${users.map((u) => `<tr><td>${esc(u.name)}</td><td>${ROLE[u.role]}</td><td>${u.active ? 'Активен' : '<span class="muted">Отключён</span>'}</td>
      <td class="r"><button class="btn small" data-u="${u.id}">Изменить</button></td></tr>`).join('')}
    </tbody></table>`;
  const form = (u) => {
    const m = modal(`<h2>${u ? 'Сотрудник' : 'Новый сотрудник'}</h2>
      <div style="display:grid;gap:12px">
        <label class="field">Имя<input class="input" id="n" value="${esc(u?.name ?? '')}" maxlength="60"></label>
        <label class="field">Роль<select class="input" id="r">${Object.entries(ROLE).map(([k, v]) => `<option value="${k}" ${(u?.role ?? 'cashier') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="field">${u ? 'Новый PIN (оставьте пустым, чтобы не менять)' : 'PIN (4–8 цифр)'}<input class="input" id="p" inputmode="numeric" maxlength="8"></label>
        ${u ? `<label><input type="checkbox" id="a" ${u.active ? 'checked' : ''}> Активен</label>` : ''}
      </div>
      <div class="actions"><button class="btn" data-close>Отмена</button><button class="btn primary" id="save">Сохранить</button></div>`);
    $('#save', m.el).addEventListener('click', async () => {
      const body = { name: $('#n', m.el).value, role: $('#r', m.el).value };
      const pin = $('#p', m.el).value.trim();
      if (pin || !u) body.pin = pin;
      if (u) body.active = $('#a', m.el).checked;
      try {
        await (u ? api('PATCH', `/users/${u.id}`, body) : api('POST', '/users', body));
        m.close(); pageUsers();
      } catch (e) { toast(e.message, 'error'); }
    });
  };
  $('#add').addEventListener('click', () => form(null));
  $$('[data-u]').forEach((b) => b.addEventListener('click', () => form(users.find((u) => u.id === Number(b.dataset.u)))));
}

// ===================== Sozlamalar =====================
async function pageSettings() {
  const s = await api('GET', '/settings');
  const opt = (name, list) => Object.entries(list).map(([k, v]) => `<option value="${k}" ${s[name] === k ? 'selected' : ''}>${v}</option>`).join('');
  main.innerHTML = `<h1>Настройки</h1>
    <div class="card section" style="display:grid;gap:14px;max-width:640px">
      <h3>Заведение</h3>
      <label class="field">Название<input class="input" id="company_name" value="${esc(s.company_name)}" maxlength="100"></label>

      <h3>Фискальный регистратор (чеки, 54-ФЗ)</h3>
      <label class="field">Драйвер<select class="input" id="fiscal_driver">${opt('fiscal_driver', { mock: 'Тестовый режим (без принтера)', atol: 'АТОЛ (ATOL Web Server)' })}</select></label>
      <label class="field">Адрес ATOL Web Server<input class="input" id="atol_url" value="${esc(s.atol_url)}"></label>
      <div class="row">
        <label class="field" style="flex:1">Система налогообложения<select class="input" id="taxation_type">${opt('taxation_type', { osn: 'ОСН', usnIncome: 'УСН доходы', usnIncomeOutcome: 'УСН доходы − расходы', esn: 'ЕСХН', patent: 'Патент' })}</select></label>
        <label class="field" style="flex:1">Предмет расчёта<select class="input" id="payment_object">${opt('payment_object', { commodity: 'Товар', service: 'Услуга' })}</select></label>
      </div>
      <div><button class="btn" id="check">Проверить связь с регистратором</button> <span id="checkRes" class="muted"></span></div>

      <h3>Оплата картой</h3>
      <label class="field">Терминал<select class="input" id="terminal_driver">${opt('terminal_driver', { mock: 'Тестовый терминал', manual: 'Отдельный терминал (кассир подтверждает оплату)' })}</select></label>

      <h3>Оплата по QR (СБП)</h3>
      <label class="field">Провайдер<select class="input" id="sbp_driver">${opt('sbp_driver', { mock: 'Тестовый СБП' })}</select></label>
      <div class="muted">Банк подключается после заключения договора с банком.</div>

      <h3>Яндекс</h3>
      <label class="field">Секретный ключ для входящих заказов<input class="input" id="yandex_token" value="${esc(s.yandex_token)}" autocomplete="off"></label>
      <div class="muted">Адрес для заказов: <code>${esc(location.origin)}/api/integrations/yandex/orders</code></div>
      <label class="field">Печатать чек на заказы Яндекса<select class="input" id="yandex_fiscalize">${opt('yandex_fiscalize', { 0: 'Нет (чек выдаёт Яндекс)', 1: 'Да' })}</select></label>
      <div><button class="btn" id="testYandex">Создать тестовый заказ Яндекса</button></div>

      <div class="actions"><button class="btn primary big" id="save">Сохранить</button></div>
    </div>`;
  const keys = ['company_name', 'fiscal_driver', 'atol_url', 'taxation_type', 'payment_object', 'terminal_driver', 'sbp_driver', 'yandex_token', 'yandex_fiscalize'];
  $('#save').addEventListener('click', async () => {
    const body = Object.fromEntries(keys.map((k) => [k, $(`#${k}`).value]));
    try {
      await api('PATCH', '/settings', body);
      toast('Настройки сохранены');
      $('#company').textContent = body.company_name;
    } catch (e) { toast(e.message, 'error'); }
  });
  $('#check').addEventListener('click', async () => {
    $('#checkRes').textContent = 'Проверяем…';
    const r = await api('GET', '/devices/fiscal');
    $('#checkRes').textContent = r.ok ? (r.mock ? 'Тестовый режим работает' : 'Регистратор на связи') : `Нет связи${r.error ? ': ' + r.error : ''}`;
  });
  $('#testYandex').addEventListener('click', async () => {
    try {
      const o = await api('POST', '/integrations/yandex/test-order');
      toast(`Тестовый заказ Яндекс №${o.number} отправлен на кухню`);
    } catch (e) { toast(e.message, 'error'); }
  });
}

// ===================== Navigatsiya =====================
const PAGES = {
  overview: pageOverview, orders: pageOrders, menu: pageMenu, reports: pageReports,
  expenses: pageExpenses, shifts: pageShifts, users: pageUsers, settings: pageSettings,
};

async function go(page) {
  if (!PAGES[page]) page = 'overview';
  $$('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.page === page));
  try { history.replaceState(null, '', `#${page}`); } catch { /* demo rejimida bo'lmasligi mumkin */ }
  main.innerHTML = '<div class="muted">Загрузка…</div>';
  try { await PAGES[page](); } catch (e) { main.innerHTML = `<div class="card neg">${esc(e.message)}</div>`; }
}

const user = await requireLogin([]);
$('#userName').textContent = user.name;
$('#logoutBtn').addEventListener('click', logout);
api('GET', '/settings').then((s) => { $('#company').textContent = s.company_name; });
$$('#nav button').forEach((b) => b.addEventListener('click', () => go(b.dataset.page)));
go(location.hash.slice(1));
