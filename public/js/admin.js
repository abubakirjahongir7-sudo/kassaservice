// Admin panel: bugungi holat, buyurtmalar, menyu, hisobotlar, xarajatlar, smenalar, xodimlar, sozlamalar.
import {
  api, session, requireLogin, logout, money, toKopecks, rubles, esc, $, $$, toast, modal, confirmBox, promptText, download,
  METHOD, STATUS, ORDER_TYPE, SOURCE, ROLE, time, dateTime, todayStr,
} from '/js/common.js';
import { pageYandex, pageDevices, pageFiscal } from '/js/admin-tech.js';
import { pageTables, pageModifiers, pageDiscounts, pageCustomers, pageStock, recipeEditor } from '/js/admin-cafe.js';

const main = $('#main');
const STATION = { kitchen: 'Кухня', none: 'Не готовится' };
const VAT = { none: 'Без НДС', vat0: '0%', vat5: '5%', vat7: '7%', vat10: '10%', vat20: '20%', vat22: '22%' };

function tile(label, value, extra = '') {
  return `<div class="card tile-stat"><div class="label">${esc(label)}</div><div class="value num ${extra}">${value}</div></div>`;
}

function methodTable(byMethod) {
  return `<table class="table"><tbody>${Object.entries(byMethod).map(([m, v]) =>
    `<tr><td>${esc(METHOD[m])}</td><td class="r num">${money(v)}</td></tr>`).join('')}</tbody></table>`;
}

function productsTable(products, limit = 1000, full = false) {
  if (!products.length) return '<div class="muted">Нет продаж</div>';
  return `<table class="table"><thead><tr><th>Блюдо</th><th class="r">Кол-во</th><th class="r">Сумма</th>
    ${full ? '<th class="r">Себест.</th><th class="r">Маржа</th><th class="r">Фудкост</th><th>ABC</th>' : ''}</tr></thead><tbody>
    ${products.slice(0, limit).map((p) => `<tr><td>${esc(p.name)}</td><td class="r num">${p.qty}</td><td class="r num">${money(p.sum)}</td>
      ${full ? `<td class="r num">${p.cost ? money(p.cost) : '—'}</td><td class="r num">${p.cost ? money(p.margin) : '—'}</td>
      <td class="r num ${p.foodCost > 40 ? 'neg' : ''}">${p.cost ? `${p.foodCost}%` : '—'}</td><td><span class="pill ${p.abc === 'A' ? 'ok' : p.abc === 'B' ? 'warn' : ''}">${p.abc}</span></td>` : ''}</tr>`).join('')}
  </tbody></table>`;
}

function kvTable(obj, labels) {
  return `<table class="table"><tbody>${Object.entries(obj).map(([k, v]) => `<tr><td>${esc(labels[k] ?? k)}</td><td class="r num">${money(v)}</td></tr>`).join('')}</tbody></table>`;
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
  const [r, shift, ings, onShift, open] = await Promise.all([
    api('GET', `/reports/daily?date=${todayStr()}`),
    api('GET', '/shifts/current').then((x) => x.shift),
    api('GET', '/ingredients'),
    api('GET', '/timeclock'),
    api('GET', '/orders/open'),
  ]);
  const low = ings.filter((i) => i.low);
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
        : '<span class="pill danger">Смена закрыта</span>'}
      <span class="muted" style="margin-left:10px">Открытых счетов: <b>${open.length}</b></span>
    </div>
    ${low.length ? `<div class="section card" style="border-color:#f1c4c4"><b class="neg">Заканчивается на складе:</b> ${low.map((i) => esc(i.name)).join(', ')}</div>` : ''}
    <div class="section card"><b>Сейчас на работе:</b> ${onShift.map((u) => `${esc(u.name)} (с ${time(u.since)})`).join(', ') || '<span class="muted">никто не отметился</span>'}</div>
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
      <label class="field">Источник<select class="input" id="src"><option value="">Все</option><option value="pos">Касса</option><option value="yandex">Яндекс</option><option value="site">Сайт</option></select></label>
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
        <td><b>${o.number}</b>${o.source !== 'pos' ? ` <span class="pill ${o.source === 'yandex' ? 'yandex' : 'site'}">${esc(SOURCE[o.source])}</span>` : ''}
          <div class="muted">${esc(ORDER_TYPE[o.orderType])}${o.tableName ? ' · ' + esc(o.tableName) : ''}</div></td>
        <td class="num">${dateTime(o.createdAt)}</td>
        <td>${o.items.map((i) => `${esc(i.name)} × ${i.qty}${i.modifiers.length ? ` <span class="muted">(${esc(i.modifiers.map((x) => x.name).join(', '))})</span>` : ''}`).join('<br>')}${o.comment ? `<div class="muted">${esc(o.comment)}</div>` : ''}</td>
        <td>${o.paymentStatus === 'unpaid' ? '<span class="pill warn">Не оплачен</span>' : esc(METHOD[o.paymentMethod] ?? '')}${o.customer ? `<div class="muted">${esc(o.customer.name ?? o.customer.phone)}</div>` : ''}</td>
        <td class="r num">${money(o.total)}${o.discountTotal || o.bonusUsed ? `<div class="muted">скидка ${money(o.discountTotal + o.bonusUsed)}</div>` : ''}</td>
        <td>${o.paymentStatus === 'refunded' ? `<span class="pill danger">Возврат</span><div class="muted">${esc(o.refundReason ?? '')}</div>`
          : o.status === 'cancelled' ? `<span class="pill danger">Отменён</span><div class="muted">${esc(o.cancelReason ?? '')}</div>` : esc(STATUS[o.status])}</td>
        <td>${o.fiscal?.ok ? `✓ ФД ${esc(o.fiscal.fiscalDocumentNumber ?? '')}` : o.fiscal ? `<span class="neg">${esc(o.fiscal.error ?? 'ошибка')}</span>` : '—'}</td>
        <td>${esc(o.cashier ?? '')}</td>
        <td>${o.source !== 'yandex' && o.paymentStatus === 'paid' ? `<button class="btn small danger" data-refund="${o.id}">Возврат</button>` : ''}</td>
      </tr>`).join('')}</tbody></table>` : '<div class="card muted">Заказов нет</div>';
    $$('[data-refund]').forEach((b) => b.addEventListener('click', () => refund(Number(b.dataset.refund), load)));
  };
  $('#show').addEventListener('click', () => load().catch((e) => toast(e.message, 'error')));
  await load();
}

async function refund(id, reload) {
  const o = await api('GET', `/orders/${id}`);
  const cfg = await api('GET', '/payments/config');
  const manualCard = o.payments.some((p) => p.method === 'card') && cfg.terminal.requiresConfirmation;
  const reason = await promptText(`Возврат ${money(o.total)} по заказу №${o.number} (${METHOD[o.paymentMethod]})`, { label: 'Причина возврата', options: ['Гость недоволен', 'Ошибка кассира', 'Блюдо не приготовлено'] });
  if (!reason) return;
  if (manualCard && !(await confirmBox('Сначала сделайте возврат на терминале. Сделан?', { ok: 'Возврат на терминале сделан', danger: true }))) return;
  try {
    const r = await api('POST', `/orders/${id}/refund`, { terminalConfirmed: manualCard, reason });
    toast(r.fiscal && !r.fiscal.ok ? `Возврат сделан, но чек не напечатан: ${r.fiscal.error}` : 'Возврат выполнен', r.fiscal && !r.fiscal.ok ? 'error' : '');
    await reload();
  } catch (e) { toast(e.message, 'error'); }
}

// ===================== Menyu =====================
async function pageMenu() {
  const { categories, products, modifierGroups } = await api('GET', '/menu?all=1');
  const catName = (id) => categories.find((c) => c.id === id)?.name ?? '—';
  main.innerHTML = `<h1>Меню</h1>
    <div style="display:grid;grid-template-columns:minmax(260px,1fr) 2.2fr;gap:16px">
      <div class="section">
        <div class="toolbar"><h3 style="flex:1">Категории</h3><button class="btn primary" id="addCat">+ Категория</button></div>
        <table class="table"><thead><tr><th>Название</th><th class="r">Порядок</th><th>На кассе</th><th></th></tr></thead><tbody>
        ${categories.map((c) => `<tr><td>${esc(c.name)}</td><td class="r">${c.sort}</td><td>${c.active ? 'Да' : '<span class="muted">Скрыта</span>'}</td>
          <td class="r"><button class="btn small" data-cat="${c.id}">Изменить</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Нет категорий</td></tr>'}
        </tbody></table>
      </div>
      <div class="section">
        <div class="toolbar"><h3 style="flex:1">Блюда</h3><button class="btn primary" id="addProd">+ Блюдо</button></div>
        <table class="table"><thead><tr><th>Название</th><th>Категория</th><th class="r">Цена</th><th class="r">Себест.</th><th>Цех</th><th>В продаже</th><th></th></tr></thead><tbody>
        ${products.map((p) => `<tr><td>${esc(p.name)}${p.modifierGroupIds.length ? `<div class="muted">+ ${esc(p.modifierGroupIds.map((g) => modifierGroups.find((x) => x.id === g)?.name).join(', '))}</div>` : ''}</td>
          <td>${esc(catName(p.categoryId))}</td><td class="r num">${money(p.price)}</td>
          <td class="r num">${p.cost ? `${money(p.cost)}<div class="muted ${p.cost / p.price > 0.4 ? 'neg' : ''}">${Math.round((p.cost / p.price) * 100)}%</div>` : '<span class="muted">—</span>'}</td>
          <td>${STATION[p.station] ?? STATION.kitchen}</td>
          <td>${p.active ? (p.stop ? '<span class="pill danger">Стоп</span>' : 'Да') : '<span class="muted">Нет</span>'}</td>
          <td class="r" style="white-space:nowrap"><button class="btn small" data-rec="${p.id}">Техкарта</button> <button class="btn small" data-prod="${p.id}">Изменить</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">Нет блюд</td></tr>'}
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
        <div class="row" style="align-items:center">
          <div id="pv" style="width:72px;height:72px;border-radius:8px;background:#f0f2f5 center/cover no-repeat;${p?.image ? `background-image:url('${esc(p.image)}')` : ''}"></div>
          <label class="field" style="flex:1">Фото (необязательно — видно на кассе)<input class="input" id="img" type="file" accept="image/jpeg,image/png,image/webp"></label>
          ${p?.image ? '<button class="btn small" type="button" id="imgDel">Удалить фото</button>' : ''}
        </div>
        ${p ? `<label><input type="checkbox" id="a" ${p.active ? 'checked' : ''}> В продаже (видно на кассе)</label>
          <label><input type="checkbox" id="sp" ${p.stop ? 'checked' : ''}> Стоп-лист (временно закончилось)</label>` : ''}
        <details class="more"><summary>Дополнительно — можно не заполнять</summary>
        <div style="display:grid;gap:12px;margin-top:12px">
        <div class="muted" style="font-size:13px">По умолчанию всё уже настроено: без НДС, заказ идёт на кухню. Меняйте, только если нужно.</div>
        <div class="row">
          <label class="field" style="flex:1">НДС (для чека)<select class="input" id="v">${Object.entries(VAT).map(([k, v]) => `<option value="${k}" ${(p?.vat ?? 'none') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
          <label class="field" style="width:100px">Порядок<input class="input" id="s" type="number" value="${p?.sort ?? 0}"></label>
        </div>
        <div class="row">
          <label class="field" style="flex:1">Цех (куда идёт заказ)<select class="input" id="st">${Object.entries(STATION).map(([k, v]) => `<option value="${k}" ${(p?.station ?? 'kitchen') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
          <label class="field" style="width:130px">Готовится, мин<input class="input" id="cm" type="number" min="0" value="${p?.cookMinutes ?? 10}"></label>
          <label class="field" style="flex:1">Штрихкод<input class="input" id="bc" value="${esc(p?.barcode ?? '')}"></label>
        </div>
        <div class="row">
          <label class="field" style="flex:1">Выход (вес / объём порции)<input class="input" id="ms" type="number" min="0" value="${p?.measure || ''}" placeholder="нужно для Яндекса"></label>
          <label class="field" style="width:110px">Ед.<select class="input" id="mu"><option value="г" ${(p?.measureUnit ?? 'г') === 'г' ? 'selected' : ''}>г</option><option value="мл" ${p?.measureUnit === 'мл' ? 'selected' : ''}>мл</option></select></label>
        </div>
        <label class="field">Описание (видно в Яндекс Еде)<textarea class="input" id="ds" rows="2" maxlength="500">${esc(p?.description ?? '')}</textarea></label>
        <div><div class="muted" style="font-size:13px;margin-bottom:4px">Добавки к блюду (соус, размер, сыр…)</div>
          ${modifierGroups.map((g) => `<label style="margin-right:12px"><input type="checkbox" data-mg="${g.id}" ${p?.modifierGroupIds.includes(g.id) ? 'checked' : ''}> ${esc(g.name)}</label>`).join('') || '<span class="muted">Пока нет — раздел «Добавки к блюдам»</span>'}</div>
        <label><input type="checkbox" id="mk" ${p?.marked ? 'checked' : ''}> Маркированный товар («Честный знак»: вода, соки, молочка) — кассир сканирует код с каждой единицы</label>
        </div></details>
      </div>
      <div class="actions">${p ? '<button class="btn danger" id="del" style="margin-right:auto">Удалить</button>' : ''}
        <button class="btn" data-close>Отмена</button><button class="btn primary" id="save">Сохранить</button></div>`);
    let dropImg = false;
    $('#imgDel', m.el)?.addEventListener('click', (e) => {
      dropImg = true;
      e.target.remove();
      $('#pv', m.el).style.backgroundImage = '';
    });
    $('#img', m.el).addEventListener('change', () => {
      const f = $('#img', m.el).files[0];
      if (f) $('#pv', m.el).style.backgroundImage = `url('${URL.createObjectURL(f)}')`;
    });
    $('#save', m.el).addEventListener('click', async () => {
      const price = toKopecks($('#pr', m.el).value);
      if (!Number.isInteger(price) || price < 0) return toast('Неверная цена', 'error');
      const body = {
        name: $('#n', m.el).value, price, vat: $('#v', m.el).value, sort: $('#s', m.el).value,
        categoryId: $('#c', m.el).value ? Number($('#c', m.el).value) : null,
        station: $('#st', m.el).value, cookMinutes: Number($('#cm', m.el).value) || 0, barcode: $('#bc', m.el).value || null,
        modifierGroupIds: $$('[data-mg]', m.el).filter((c) => c.checked).map((c) => Number(c.dataset.mg)),
        measure: Number($('#ms', m.el).value) || 0, measureUnit: $('#mu', m.el).value, description: $('#ds', m.el).value,
        marked: $('#mk', m.el).checked,
      };
      if (body.marked && !body.barcode) return toast('Для маркированного товара укажите штрихкод (GTIN) с упаковки', 'error');
      if (p) { body.active = $('#a', m.el).checked; body.stop = $('#sp', m.el).checked; }
      try {
        const saved = await (p ? api('PATCH', `/products/${p.id}`, body) : api('POST', '/products', body));
        const file = $('#img', m.el).files[0];
        if (file) await api('PUT', `/products/${saved.id}/image`, { dataUrl: await shrinkImage(file) });
        else if (dropImg) await api('PUT', `/products/${saved.id}/image`, { dataUrl: null });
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
  $$('[data-rec]').forEach((b) => b.addEventListener('click', () => {
    const p = products.find((x) => x.id === Number(b.dataset.rec));
    recipeEditor('product', p.id, p.name, { price: p.price, onSaved: pageMenu });
  }));
}

// Rasmni 1000px gacha kichraytirib JPEG qilish (Yandex va tez yuklanish uchun)
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1000 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('Не удалось открыть картинку'));
    img.src = URL.createObjectURL(file);
  });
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
      <span style="flex:1"></span>
      <button class="btn" data-csv="days">Excel: по дням</button>
      <button class="btn" data-csv="products">Excel: блюда</button>
      <button class="btn" data-csv="orders">Excel: заказы</button>
    </div>
    <div id="out"></div>`;
  const period = () => {
    const k = $('#kind').value;
    if (k === 'daily') return [$('#day').value, $('#day').value];
    if (k === 'monthly') {
      const [y, mm] = $('#month').value.split('-').map(Number);
      return [`${$('#month').value}-01`, `${$('#month').value}-${String(new Date(y, mm, 0).getDate()).padStart(2, '0')}`];
    }
    return [$('#from').value, $('#to').value];
  };
  $$('[data-csv]').forEach((b) => b.addEventListener('click', async () => {
    const [from, to] = period();
    try { await download(`/reports/export?kind=${b.dataset.csv}&from=${from}&to=${to}`, `kassapro-${b.dataset.csv}-${from}-${to}.csv`); } catch (e) { toast(e.message, 'error'); }
  }));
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
        ${tile('Себестоимость', r.costTotal ? `${money(r.costTotal)}` : '—')}
        ${tile('Фудкост', r.costTotal ? `${r.foodCost}%` : '—', r.foodCost > 35 ? 'neg' : '')}
        ${tile('Валовая прибыль', money(r.grossProfit))}
        ${tile('Скидки + бонусы', money(r.discounts + r.bonusUsed))}
        ${tile(`Отмены (${r.cancelled.count})`, money(r.cancelled.sum))}
        ${tile('Списания', money(r.writeoffs))}
      </div>
      ${points.length > 1 ? `<div class="section card"><h3>Выручка по дням</h3>${barChart(points)}</div>` : ''}
      <div class="two">
        <div class="section"><h3>По способу оплаты</h3>${methodTable(r.byMethod)}
          <h3 style="margin-top:16px">Источник</h3>${kvTable(r.bySource, SOURCE)}
          <h3 style="margin-top:16px">Тип заказа</h3>${kvTable(r.byType, ORDER_TYPE)}
          <h3 style="margin-top:16px">По кассирам</h3>
          ${r.byCashier.length ? `<table class="table"><thead><tr><th>Кассир</th><th class="r">Заказов</th><th class="r">Ср. чек</th><th class="r">Сумма</th></tr></thead><tbody>${r.byCashier.map((c) => `<tr><td>${esc(c.name)}</td><td class="r num">${c.count}</td><td class="r num">${money(c.average)}</td><td class="r num">${money(c.sum)}</td></tr>`).join('')}</tbody></table>` : '<div class="muted">Нет</div>'}
          <h3 style="margin-top:16px">Расходы по статьям</h3>
          ${r.expensesByCategory.length ? `<table class="table"><tbody>${r.expensesByCategory.map((e) => `<tr><td>${esc(e.category)}</td><td class="r num">${money(e.sum)}</td></tr>`).join('')}</tbody></table>` : '<div class="muted">Нет расходов</div>'}
        </div>
        <div class="section"><h3>Продажи по блюдам (ABC: A — 80% выручки)</h3>${productsTable(r.products, 1000, true)}</div>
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
  const [users, onShift] = await Promise.all([api('GET', '/users'), api('GET', '/timeclock')]);
  const from0 = `${todayStr().slice(0, 8)}01`;
  main.innerHTML = `<h1>Сотрудники</h1>
    <div class="toolbar"><span class="muted" style="flex:1">Каждый входит со своим PIN. Кассир — касса, Кухня — экран кухни, Курьер — свои доставки (с телефона), Администратор — всё. Права кассира — в «Настройках».</span>
      <button class="btn primary" id="add">+ Сотрудник</button></div>
    <table class="table"><thead><tr><th>Имя</th><th>Роль</th><th class="r">Ставка в час</th><th>Сейчас</th><th>Статус</th><th></th></tr></thead><tbody>
    ${users.map((u) => `<tr><td>${esc(u.name)}</td><td>${ROLE[u.role]}</td><td class="r num">${u.hourlyRate ? money(u.hourlyRate) : '—'}</td>
      <td>${onShift.some((x) => x.id === u.id) ? `<span class="pill ok">на работе с ${time(onShift.find((x) => x.id === u.id).since)}</span>` : ''}</td>
      <td>${u.active ? 'Активен' : '<span class="muted">Отключён</span>'}</td>
      <td class="r"><button class="btn small" data-u="${u.id}">Изменить</button></td></tr>`).join('')}
    </tbody></table>
    <div class="section card" style="margin-top:18px">
      <div class="toolbar"><h3 style="flex:1">Рабочее время и зарплата</h3>
        <label class="field">С<input type="date" class="input" id="pf" value="${from0}"></label>
        <label class="field">По<input type="date" class="input" id="pt" value="${todayStr()}"></label>
        <button class="btn primary" id="pshow">Рассчитать</button></div>
      <div class="muted" style="margin-bottom:8px">Сотрудники отмечаются кнопкой «Пришёл / Ушёл» на кассе или экране кухни своим PIN.</div>
      <div id="pay"></div>
    </div>`;
  const payroll = async () => {
    const r = await api('GET', `/reports/payroll?from=${$('#pf').value}&to=${$('#pt').value}`);
    $('#pay').innerHTML = r.staff.length ? `<table class="table"><thead><tr><th>Сотрудник</th><th class="r">Смен</th><th class="r">Часов</th><th class="r">Ставка</th><th class="r">К выплате</th></tr></thead><tbody>
      ${r.staff.map((x) => `<tr><td>${esc(x.name)} <span class="muted">${ROLE[x.role]}</span></td><td class="r num">${x.entries.length}</td><td class="r num">${String(x.hours).replace('.', ',')}</td><td class="r num">${money(x.rate)}</td><td class="r num"><b>${money(x.pay)}</b></td></tr>`).join('')}
      <tr><td colspan="4"><b>Итого</b></td><td class="r num"><b>${money(r.total)}</b></td></tr></tbody></table>` : '<div class="muted">Нет отметок за период</div>';
  };
  $('#pshow').addEventListener('click', () => payroll().catch((e) => toast(e.message, 'error')));
  payroll().catch(() => {});
  const form = (u) => {
    const m = modal(`<h2>${u ? 'Сотрудник' : 'Новый сотрудник'}</h2>
      <div style="display:grid;gap:12px">
        <label class="field">Имя<input class="input" id="n" value="${esc(u?.name ?? '')}" maxlength="60"></label>
        <label class="field">Роль<select class="input" id="r">${Object.entries(ROLE).map(([k, v]) => `<option value="${k}" ${(u?.role ?? 'cashier') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="field">${u ? 'Новый PIN (оставьте пустым, чтобы не менять)' : 'PIN (4–8 цифр)'}<input class="input" id="p" inputmode="numeric" maxlength="8"></label>
        <label class="field">Ставка в час, ₽ (для расчёта зарплаты)<input class="input" id="hr" inputmode="decimal" value="${u?.hourlyRate ? rubles(u.hourlyRate) : ''}"></label>
        <label class="field">ИНН кассира (12 цифр, печатается в чеке)<input class="input" id="inn" inputmode="numeric" maxlength="12" value="${esc(u?.inn ?? '')}"></label>
        ${u ? `<label><input type="checkbox" id="a" ${u.active ? 'checked' : ''}> Активен</label>` : ''}
      </div>
      <div class="actions"><button class="btn" data-close>Отмена</button><button class="btn primary" id="save">Сохранить</button></div>`);
    $('#save', m.el).addEventListener('click', async () => {
      const body = { name: $('#n', m.el).value, role: $('#r', m.el).value, hourlyRate: toKopecks($('#hr', m.el).value || 0) || 0, inn: $('#inn', m.el).value.trim() || null };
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
  const [s, perms, backups] = await Promise.all([api('GET', '/settings'), api('GET', '/permissions'), api('GET', '/backups')]);
  const permBoxes = (role) => Object.entries(perms).map(([k, v]) => `<label style="display:block"><input type="checkbox" data-perm="${role}" value="${k}" ${s[`perms_${role}`].split(',').includes(k) ? 'checked' : ''}> ${esc(v)}</label>`).join('');
  const opt = (name, list) => Object.entries(list).map(([k, v]) => `<option value="${k}" ${s[name] === k ? 'selected' : ''}>${v}</option>`).join('');
  main.innerHTML = `<h1>Настройки</h1>
    <div class="card section" style="display:grid;gap:14px;max-width:640px">
      <h3>Заведение</h3>
      <label class="field">Название<input class="input" id="company_name" value="${esc(s.company_name)}" maxlength="100"></label>
      <div class="row">
        <label class="field" style="flex:2">Адрес<input class="input" id="company_address" value="${esc(s.company_address)}" maxlength="200"></label>
        <label class="field" style="flex:1">Телефон<input class="input" id="company_phone" value="${esc(s.company_phone)}" maxlength="40" inputmode="tel"></label>
      </div>
      <div class="muted">Адрес, телефон и ИНН печатаются в «Политике обработки персональных данных» на сайте заказа.
        Не забудьте подать уведомление в Роскомнадзор (pd.rkn.gov.ru), если собираете телефоны гостей.</div>

      <h3>Фискальный регистратор (чеки, 54-ФЗ)</h3>
      <label class="field">Драйвер<select class="input" id="fiscal_driver">${opt('fiscal_driver', { mock: 'Тестовый режим (без принтера)', atol: 'АТОЛ (ATOL Web Server)' })}</select></label>
      <label class="field">Адрес ATOL Web Server<input class="input" id="atol_url" value="${esc(s.atol_url)}"></label>
      <div class="row">
        <label class="field" style="flex:1">Система налогообложения<select class="input" id="taxation_type">${opt('taxation_type', { osn: 'ОСН', usnIncome: 'УСН доходы', usnIncomeOutcome: 'УСН доходы − расходы', esn: 'ЕСХН', patent: 'Патент' })}</select></label>
        <label class="field" style="flex:1">Предмет расчёта<select class="input" id="payment_object">${opt('payment_object', { commodity: 'Товар', service: 'Услуга' })}</select></label>
      </div>
      <div><button class="btn" id="check">Проверить связь с регистратором</button> <span id="checkRes" class="muted"></span></div>

      <div class="row">
        <label class="field" style="flex:1">ИНН организации / ИП (для проверки)<input class="input" id="company_inn" value="${esc(s.company_inn)}" inputmode="numeric" maxlength="12"></label>
        <label class="field" style="flex:1">Электронный чек гостю (SMS/e-mail через ОФД)<select class="input" id="receipt_send">${opt('receipt_send', { 1: 'Да, если гость указал', 0: 'Нет' })}</select></label>
      </div>
      <div class="row">
        <label class="field" style="flex:1">Проверка «Честного знака»<select class="input" id="marking_check">${opt('marking_check', { 1: 'Проверять код через кассу', 0: 'Не проверять' })}</select></label>
        <label class="field" style="flex:1">Пречек (счёт гостю) печатать на<select class="input" id="prebill_printer">${opt('prebill_printer', { fiscal: 'Кассовом принтере', kitchen: 'Принтере кухни', none: 'Не печатать' })}</select></label>
      </div>
      <div class="muted">Кассир и его ИНН печатаются в чеке — ИНН указывается в разделе «Сотрудники».</div>
      <label class="field">Разрешительный режим (вода, соки, молочка)<select class="input" id="marking_lm">${opt('marking_lm', { 0: 'Выключен', 1: 'Проверять каждый код через локальный модуль ЧЗ' })}</select></label>
      <div class="row">
        <label class="field" style="flex:2">Адрес ЛМ ЧЗ<input class="input" id="lm_url" value="${esc(s.lm_url)}"></label>
        <label class="field" style="flex:1">Логин<input class="input" id="lm_login" value="${esc(s.lm_login)}" autocomplete="off"></label>
        <label class="field" style="flex:1">Пароль<input class="input" id="lm_password" type="password" value="${esc(s.lm_password)}" autocomplete="new-password"></label>
      </div>

      <h3>Оплата картой (банковский терминал)</h3>
      <label class="field">Терминал<select class="input" id="terminal_driver">${opt('terminal_driver', { mock: 'Тестовый терминал', manual: 'Отдельный терминал (кассир подтверждает оплату)', sber_upos: 'Сбербанк (пинпад через UPOS / sb_pilot)' })}</select></label>
      <div class="row">
        <label class="field" style="flex:2">Папка UPOS (где sb_pilot.exe)<input class="input" id="terminal_path" value="${esc(s.terminal_path)}"></label>
        <label class="field" style="flex:1">Ждать ответ, сек<input class="input" id="terminal_timeout" type="number" min="30" max="600" value="${esc(s.terminal_timeout)}"></label>
        <label class="field" style="flex:1">Печатать слип<select class="input" id="print_slip">${opt('print_slip', { 1: 'Да', 0: 'Нет' })}</select></label>
      </div>
      <div class="muted">Сверка итогов по терминалу делается автоматически при закрытии смены.</div>
      <div><button class="btn" id="closeDay">Сверка итогов сейчас</button></div>

      <h3>Оплата по QR (СБП)</h3>
      <label class="field">Провайдер<select class="input" id="sbp_driver">${opt('sbp_driver', { mock: 'Тестовый СБП', tbank: 'Т-Банк (эквайринг, QR СБП)' })}</select></label>
      <div class="row">
        <label class="field" style="flex:1">TerminalKey<input class="input" id="tbank_terminal_key" value="${esc(s.tbank_terminal_key)}" autocomplete="off"></label>
        <label class="field" style="flex:1">Пароль терминала<input class="input" id="tbank_password" type="password" value="${esc(s.tbank_password)}" autocomplete="new-password"></label>
      </div>
      <label class="field">Адрес API<input class="input" id="tbank_url" value="${esc(s.tbank_url)}"></label>
      <div class="muted">Ключи выдаёт банк в личном кабинете Т-Бизнес → Интернет-эквайринг → Магазины → Терминалы. Для проверки сначала можно взять ключи тестового терминала (адрес <code>https://rest-api-test.tinkoff.ru/v2</code>).</div>
      <div><button class="btn" id="testSbp">Проверить СБП (сохраните настройки)</button> <span id="sbpRes" class="muted"></span></div>

      <h3>Яндекс Еда</h3>
      <label class="field">Печатать чек на заказы Яндекса<select class="input" id="yandex_fiscalize">${opt('yandex_fiscalize', { 0: 'Нет (чек выдаёт Яндекс)', 1: 'Да' })}</select></label>
      <div class="muted">Ключи подключения, журнал и тестовый заказ — в разделе <a href="#yandex" id="toYandex">«Яндекс Еда»</a>.</div>

      <h3>Адрес в интернете</h3>
      <label class="field">Публичный адрес (https://…)<input class="input" id="public_url" value="${esc(s.public_url)}" placeholder="https://kafe-example.ru"></label>
      <div class="muted">Нужен для Яндекс Еды (они присылают заказы на этот адрес) и фото блюд. Настраивается через Cloudflare Tunnel — см. инструкцию.</div>

      <h3>Гости: бонусы</h3>
      <div class="row">
        <label class="field" style="flex:1">Начислять бонусами, % от чека<input class="input" id="bonus_percent" type="number" min="0" max="100" value="${esc(s.bonus_percent)}"></label>
        <label class="field" style="flex:1">Оплатить бонусами до, % чека<input class="input" id="bonus_max_percent" type="number" min="0" max="100" value="${esc(s.bonus_max_percent)}"></label>
      </div>

      <h3>Доставка и онлайн-заказ</h3>
      <label class="field">Стоимость доставки, ₽<input class="input" id="delivery_fee_rub" inputmode="decimal" value="${rubles(Number(s.delivery_fee))}"></label>
      <label class="field">Онлайн-заказ с сайта<select class="input" id="site_orders">${opt('site_orders', { 0: 'Выключен', 1: 'Включён' })}</select></label>
      <div class="muted">Страница для гостей: <a href="/order" target="_blank"><code>${esc(location.origin)}/order</code></a> — дайте ссылку в Instagram/2ГИС/на сайте. Оплата при получении.</div>

      <h3>Права сотрудников</h3>
      <div class="muted">Чего нет в списке — сотрудник делает только с PIN администратора.</div>
      <div class="grid3"><div><b>Кассир</b>${permBoxes('cashier')}</div><div><b>Кухня</b>${permBoxes('kitchen')}</div><div><b>Курьер</b>${permBoxes('courier')}</div></div>

      <h3>Принтер кухни (бегунки)</h3>
      <label class="field">Принтер<select class="input" id="kitchen_printer">${opt('kitchen_printer', { none: 'Нет (только экран кухни)', mock: 'Тестовый (без принтера)', escpos: 'Сетевой чековый принтер (ESC/POS, порт 9100)' })}</select></label>
      <div class="row">
        <label class="field" style="flex:1">IP принтера кухни<input class="input" id="kitchen_printer_host" value="${esc(s.kitchen_printer_host)}" placeholder="192.168.1.50"></label>
      </div>
      <div><button class="btn" id="testPrinter">Тестовая печать</button></div>

      <h3>Отчёт владельцу в Telegram</h3>
      <label class="field">Токен бота (от @BotFather)<input class="input" id="telegram_token" type="password" value="${esc(s.telegram_token)}" autocomplete="new-password"></label>
      <div class="row">
        <label class="field" style="flex:1">Chat ID владельца<input class="input" id="telegram_chat_id" value="${esc(s.telegram_chat_id)}"></label>
        <label class="field" style="flex:1">Каждый день в<input class="input" type="time" id="telegram_report_time" value="${esc(s.telegram_report_time)}"></label>
        <label class="field" style="flex:1">Отправлять<select class="input" id="telegram_report">${opt('telegram_report', { 0: 'Нет', 1: 'Да' })}</select></label>
      </div>
      <div><button class="btn" id="testTg">Отправить отчёт за сегодня сейчас</button></div>

      <h3>Резервные копии</h3>
      <label class="field">Каждый день автоматически<select class="input" id="backup_enabled">${opt('backup_enabled', { 1: 'Да (хранятся 14 последних)', 0: 'Нет' })}</select></label>
      <div class="muted">${backups.supported === false ? 'В демо-режиме недоступно.' : `Папка: <code>${esc(backups.dir ?? '')}</code>. Копий: ${backups.files.length}${backups.files[0] ? `, последняя: ${esc(backups.files[0].name)}` : ''}. Периодически копируйте папку на флешку или в облако.`}</div>
      <label class="field">Отправлять копию в Telegram (бот владельца)<select class="input" id="backup_telegram">${opt('backup_telegram', { 0: 'Нет', 1: 'Да, каждый день' })}</select></label>
      <div><button class="btn" id="backupNow">Сделать копию сейчас</button></div>

      <div class="actions"><button class="btn primary big" id="save">Сохранить</button></div>
    </div>`;
  const keys = ['company_name', 'company_address', 'company_phone', 'fiscal_driver', 'atol_url', 'taxation_type', 'payment_object', 'company_inn', 'receipt_send', 'marking_check', 'prebill_printer', 'marking_lm', 'lm_url', 'lm_login', 'lm_password',
    'terminal_driver', 'terminal_path', 'terminal_timeout', 'print_slip', 'sbp_driver', 'tbank_terminal_key', 'tbank_password', 'tbank_url',
    'yandex_fiscalize', 'public_url', 'backup_telegram',
    'bonus_percent', 'bonus_max_percent', 'site_orders', 'kitchen_printer', 'kitchen_printer_host',
    'telegram_token', 'telegram_chat_id', 'telegram_report_time', 'telegram_report', 'backup_enabled'];
  $('#save').addEventListener('click', async () => {
    const body = Object.fromEntries(keys.map((k) => [k, $(`#${k}`).value]));
    const fee = toKopecks($('#delivery_fee_rub').value || 0);
    if (!Number.isInteger(fee) || fee < 0) return toast('Неверная стоимость доставки', 'error');
    body.delivery_fee = String(fee);
    for (const role of ['cashier', 'kitchen', 'courier']) body[`perms_${role}`] = $$(`[data-perm="${role}"]`).filter((c) => c.checked).map((c) => c.value).join(',');
    try {
      await api('PATCH', '/settings', body);
      toast('Настройки сохранены');
    } catch (e) { toast(e.message, 'error'); }
  });
  $('#check').addEventListener('click', async () => {
    $('#checkRes').textContent = 'Проверяем…';
    const r = await api('GET', '/devices/fiscal');
    $('#checkRes').textContent = r.ok ? (r.mock ? 'Тестовый режим работает' : 'Регистратор на связи') : `Нет связи${r.error ? ': ' + r.error : ''}`;
  });
  $('#testPrinter').addEventListener('click', async () => {
    const r = await api('GET', '/devices/kitchen-printer/test');
    toast(r.ok ? 'Отправлено на принтер (сначала сохраните настройки)' : r.error, r.ok ? 'ok' : 'error');
  });
  $('#testTg').addEventListener('click', async () => {
    try { await api('POST', '/integrations/telegram/test'); toast('Отчёт отправлен в Telegram', 'ok'); } catch (e) { toast(e.message, 'error'); }
  });
  $('#backupNow').addEventListener('click', async () => {
    try { const r = await api('POST', '/backups'); toast(`Копия сохранена: ${r.file}`, 'ok'); pageSettings(); } catch (e) { toast(e.message, 'error'); }
  });
  $('#toYandex').addEventListener('click', (e) => { e.preventDefault(); go('yandex'); });
  $('#closeDay').addEventListener('click', async () => {
    const r = await api('POST', '/devices/terminal/close-day');
    toast(r.ok ? 'Сверка итогов выполнена' : r.error, r.ok ? 'ok' : 'error');
  });
  $('#testSbp').addEventListener('click', async () => {
    $('#sbpRes').textContent = 'Проверяем…';
    const r = await api('POST', '/devices/sbp/test');
    $('#sbpRes').textContent = r.ok ? `Работает (${r.driver})` : `Ошибка: ${r.error}`;
  });
}

// ===================== Navigatsiya =====================
const PAGES = {
  overview: pageOverview, orders: pageOrders, menu: pageMenu, reports: pageReports,
  expenses: pageExpenses, shifts: pageShifts, users: pageUsers, settings: pageSettings,
  modifiers: () => pageModifiers(main), tables: () => pageTables(main), discounts: () => pageDiscounts(main),
  customers: () => pageCustomers(main), stock: () => pageStock(main),
  yandex: () => pageYandex(main), devices: () => pageDevices(main), fiscal: () => pageFiscal(main),
};

// Standart PIN (1234) bilan kirgan administrator yangi PIN qo'ymaguncha ishlay olmaydi
function forcePinChange(me) {
  const m = modal(`<h2>Смените PIN администратора</h2>
    <div class="muted" style="margin-bottom:10px">Стандартный PIN 1234 знают все. Придумайте свой (4–8 цифр) — им вы будете входить в админ-панель и подтверждать возвраты.</div>
    <div style="display:grid;gap:12px">
      <label class="field">Новый PIN<input class="input" id="p1" type="password" inputmode="numeric" maxlength="8"></label>
      <label class="field">Повторите PIN<input class="input" id="p2" type="password" inputmode="numeric" maxlength="8"></label>
    </div>
    <div class="actions"><button class="btn primary" id="ok">Сохранить</button></div>`, { onClose: () => { if (localStorage.getItem('kp_must_change_pin')) setTimeout(() => forcePinChange(me), 0); } });
  $('#ok', m.el).addEventListener('click', async () => {
    const pin = $('#p1', m.el).value.trim();
    if (!/^\d{4,8}$/.test(pin)) return toast('PIN — от 4 до 8 цифр', 'error');
    if (pin !== $('#p2', m.el).value.trim()) return toast('PIN не совпадает', 'error');
    try {
      await api('PATCH', `/users/${me.id}`, { pin });
      localStorage.removeItem('kp_must_change_pin');
      // PIN almashganda eski sessiyalar yopiladi — yangi PIN bilan qayta kiramiz
      const r = await api('POST', '/auth/login', { pin });
      session.save(r.token, r.user);
      m.close(); toast('PIN изменён', 'ok');
      setTimeout(() => { location.href = '/kassa'; }, 800); // keyin ish kassadan boshlanadi
    } catch (e) { toast(e.message, 'error'); }
  });
}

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
$$('#nav button').forEach((b) => b.addEventListener('click', () => go(b.dataset.page)));
go(location.hash.slice(1));
if (localStorage.getItem('kp_must_change_pin') && user.role === 'admin') forcePinChange(user);
