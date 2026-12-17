// Admin panel: kafe bo'limlari — stollar, modifikatorlar, chegirmalar, mijozlar, ombor (texkarta, kirim, inventarizatsiya).
import { api, money, toKopecks, rubles, esc, $, $$, toast, modal, confirmBox, dateTime, todayStr } from '/js/common.js';

const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const UNITS = ['кг', 'л', 'шт', 'г', 'мл'];
const qtyFmt = (n) => String(Math.round(n * 1000) / 1000).replace('.', ',');
const num = (v) => Number(String(v).replace(',', '.'));

function saveDel(m, { onSave, onDelete }) {
  $('#save', m.el).addEventListener('click', async () => {
    try { await onSave(); m.close(); } catch (e) { toast(e.message, 'error'); }
  });
  $('#del', m.el)?.addEventListener('click', async () => {
    if (!(await confirmBox('Удалить?', { ok: 'Удалить', danger: true }))) return;
    try { await onDelete(); m.close(); } catch (e) { toast(e.message, 'error'); }
  });
}
const actions = (canDelete) => `<div class="actions">${canDelete ? '<button class="btn danger" id="del" style="margin-right:auto">Удалить</button>' : ''}
  <button class="btn" data-close>Отмена</button><button class="btn primary" id="save">Сохранить</button></div>`;

// ===================== Stollar =====================
export async function pageTables(main) {
  const halls = await api('GET', '/tables?all=1');
  main.innerHTML = `<h1>Залы и столы</h1>
    <div class="toolbar"><span class="muted" style="flex:1">На кассе: «В зале» → выбор стола. Занятые столы видно сразу.</span><button class="btn primary" id="addHall">+ Зал</button></div>
    ${halls.map((h) => `<div class="section card">
      <div class="toolbar"><h3 style="flex:1">${esc(h.name)}</h3><button class="btn small" data-hall="${h.id}">Изменить зал</button><button class="btn small primary" data-addt="${h.id}">+ Стол</button></div>
      <table class="table"><thead><tr><th>Стол</th><th class="r">Мест</th><th>Сейчас</th><th></th></tr></thead><tbody>
      ${h.tables.map((t) => `<tr><td>${esc(t.name)} ${t.active ? '' : '<span class="muted">(скрыт)</span>'}</td><td class="r">${t.seats}</td>
        <td>${t.busy ? `<span class="pill warn">Занят · ${t.orders.map((o) => `№${o.number}`).join(', ')}</span>` : '<span class="muted">свободен</span>'}</td>
        <td class="r"><button class="btn small" data-t="${t.id}" data-h="${h.id}">Изменить</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Нет столов</td></tr>'}
      </tbody></table></div>`).join('') || '<div class="card muted">Залов нет. Добавьте зал, затем столы.</div>'}`;
  const reload = () => pageTables(main);
  const hallForm = (h) => {
    const m = modal(`<h2>${h ? 'Зал' : 'Новый зал'}</h2><label class="field">Название<input class="input" id="n" value="${esc(h?.name ?? '')}"></label>${actions(Boolean(h))}`);
    saveDel(m, {
      onSave: async () => { await (h ? api('PATCH', `/halls/${h.id}`, { name: $('#n', m.el).value }) : api('POST', '/halls', { name: $('#n', m.el).value })); reload(); },
      onDelete: async () => { await api('DELETE', `/halls/${h.id}`); reload(); },
    });
  };
  const tableForm = (hallId, t) => {
    const m = modal(`<h2>${t ? 'Стол' : 'Новый стол'}</h2>
      <div class="grid2"><label class="field">Название<input class="input" id="n" value="${esc(t?.name ?? '')}" placeholder="Стол 1"></label>
      <label class="field">Мест<input class="input" id="s" type="number" min="1" value="${t?.seats ?? 4}"></label></div>
      ${t ? `<label style="display:block;margin-top:10px"><input type="checkbox" id="a" ${t.active ? 'checked' : ''}> Показывать на кассе</label>` : ''}${actions(Boolean(t))}`);
    saveDel(m, {
      onSave: async () => {
        const body = { name: $('#n', m.el).value, seats: $('#s', m.el).value };
        if (t) body.active = $('#a', m.el).checked;
        await (t ? api('PATCH', `/tables/${t.id}`, body) : api('POST', '/tables', { ...body, hallId }));
        reload();
      },
      onDelete: async () => { await api('DELETE', `/tables/${t.id}`); reload(); },
    });
  };
  $('#addHall').addEventListener('click', () => hallForm(null));
  $$('[data-hall]').forEach((b) => b.addEventListener('click', () => hallForm(halls.find((h) => h.id === Number(b.dataset.hall)))));
  $$('[data-addt]').forEach((b) => b.addEventListener('click', () => tableForm(Number(b.dataset.addt), null)));
  $$('[data-t]').forEach((b) => b.addEventListener('click', () => {
    const h = halls.find((x) => x.id === Number(b.dataset.h));
    tableForm(h.id, h.tables.find((t) => t.id === Number(b.dataset.t)));
  }));
}

// ===================== Modifikatorlar =====================
export async function pageModifiers(main) {
  const menu = await api('GET', '/menu?all=1');
  const used = (gid) => menu.products.filter((p) => p.modifierGroupIds.includes(gid)).map((p) => p.name);
  main.innerHTML = `<h1>Добавки к блюдам</h1>
    <div class="toolbar"><span class="muted" style="flex:1">Это то, что кассир выбирает при продаже блюда: размер (стандарт / большая), соус, «+ сыр за 60 ₽», напиток в комбо.
      Создайте группу (например «Соус»), добавьте варианты, затем в «Меню» у блюда отметьте эту группу. Не нужно — не создавайте.</span>
      <button class="btn primary" id="addG">+ Группа</button></div>
    ${menu.modifierGroups.map((g) => `<div class="section card">
      <div class="toolbar"><h3 style="flex:1">${esc(g.name)} <span class="muted" style="font-weight:400">· ${g.min ? `обязательно ${g.min}` : 'необязательно'}, максимум ${g.max}</span></h3>
        <button class="btn small" data-g="${g.id}">Изменить</button><button class="btn small primary" data-addm="${g.id}">+ Вариант</button></div>
      <table class="table"><tbody>${g.modifiers.map((x) => `<tr><td>${esc(x.name)} ${x.active ? '' : '<span class="muted">(скрыт)</span>'}</td>
        <td class="r num">${x.price ? '+' + money(x.price) : 'бесплатно'}</td>
        <td class="r"><button class="btn small" data-rec="${x.id}" data-name="${esc(x.name)}">Техкарта</button> <button class="btn small" data-m="${x.id}" data-gg="${g.id}">Изменить</button></td></tr>`).join('') || '<tr><td class="muted">Нет вариантов</td></tr>'}</tbody></table>
      <div class="muted" style="margin-top:8px">Блюда: ${esc(used(g.id).join(', ') || 'не привязана')}</div></div>`).join('') || '<div class="card muted">Групп нет</div>'}`;
  const reload = () => pageModifiers(main);
  const gForm = (g) => {
    const m = modal(`<h2>${g ? 'Группа' : 'Новая группа'}</h2>
      <label class="field">Название<input class="input" id="n" value="${esc(g?.name ?? '')}" placeholder="Соус"></label>
      <div class="grid2" style="margin-top:10px"><label class="field">Минимум (0 — необязательно)<input class="input" id="mi" type="number" min="0" value="${g?.min ?? 0}"></label>
      <label class="field">Максимум<input class="input" id="ma" type="number" min="1" value="${g?.max ?? 1}"></label></div>${actions(Boolean(g))}`);
    saveDel(m, {
      onSave: async () => {
        const body = { name: $('#n', m.el).value, min: Number($('#mi', m.el).value), max: Number($('#ma', m.el).value) };
        await (g ? api('PATCH', `/modifier-groups/${g.id}`, body) : api('POST', '/modifier-groups', body));
        reload();
      },
      onDelete: async () => { await api('DELETE', `/modifier-groups/${g.id}`); reload(); },
    });
  };
  const mForm = (groupId, x) => {
    const m = modal(`<h2>${x ? 'Вариант' : 'Новый вариант'}</h2>
      <div class="grid2"><label class="field">Название<input class="input" id="n" value="${esc(x?.name ?? '')}"></label>
      <label class="field">Доплата (₽)<input class="input" id="p" inputmode="decimal" value="${x ? rubles(x.price) : '0'}"></label></div>
      ${x ? `<label style="display:block;margin-top:10px"><input type="checkbox" id="a" ${x.active ? 'checked' : ''}> Активен</label>` : ''}${actions(Boolean(x))}`);
    saveDel(m, {
      onSave: async () => {
        const price = toKopecks($('#p', m.el).value || 0);
        if (!Number.isInteger(price) || price < 0) throw new Error('Неверная цена');
        const body = { name: $('#n', m.el).value, price };
        if (x) body.active = $('#a', m.el).checked;
        await (x ? api('PATCH', `/modifiers/${x.id}`, body) : api('POST', '/modifiers', { ...body, groupId }));
        reload();
      },
      onDelete: async () => { await api('DELETE', `/modifiers/${x.id}`); reload(); },
    });
  };
  $('#addG').addEventListener('click', () => gForm(null));
  $$('[data-g]').forEach((b) => b.addEventListener('click', () => gForm(menu.modifierGroups.find((g) => g.id === Number(b.dataset.g)))));
  $$('[data-addm]').forEach((b) => b.addEventListener('click', () => mForm(Number(b.dataset.addm), null)));
  $$('[data-m]').forEach((b) => b.addEventListener('click', () => {
    const g = menu.modifierGroups.find((x) => x.id === Number(b.dataset.gg));
    mForm(g.id, g.modifiers.find((x) => x.id === Number(b.dataset.m)));
  }));
  $$('[data-rec]').forEach((b) => b.addEventListener('click', () => recipeEditor('modifier', Number(b.dataset.rec), b.dataset.name)));
}

// ===================== Texkarta (retsept) =====================
export async function recipeEditor(kind, id, name, { price = null, onSaved } = {}) {
  const [ings, rec] = await Promise.all([api('GET', '/ingredients'), api('GET', `/recipes/${kind}/${id}`)]);
  if (!ings.length) return toast('Сначала добавьте продукты на складе (раздел «Склад»)', 'error');
  let lines = rec.lines.map((l) => ({ ingredientId: l.ingredientId, qty: l.qty }));
  const m = modal(`<h2>Техкарта: ${esc(name)}</h2>
    <div class="muted" style="margin-bottom:8px">Сколько продуктов уходит на 1 порцию. При продаже списывается со склада автоматически.</div>
    <div id="rl"></div>
    <button class="btn small" id="radd" style="margin-top:8px">+ Продукт</button>
    <div class="num" id="rcost" style="margin-top:12px;font-weight:700"></div>
    ${actions(false)}`, { wide: true });
  const cost = () => lines.reduce((a, l) => a + (ings.find((i) => i.id === l.ingredientId)?.cost ?? 0) * (num(l.qty) || 0), 0);
  const draw = () => {
    $('#rl', m.el).innerHTML = lines.map((l, i) => `<div class="row" style="margin-bottom:6px">
      <select class="input" data-ing="${i}" style="flex:1">${ings.map((x) => `<option value="${x.id}" ${x.id === l.ingredientId ? 'selected' : ''}>${esc(x.name)} (${esc(x.unit)})</option>`).join('')}</select>
      <input class="input" data-q="${i}" style="width:110px" inputmode="decimal" value="${qtyFmt(l.qty)}">
      <span class="muted">${esc(ings.find((x) => x.id === l.ingredientId)?.unit ?? '')}</span>
      <button class="btn small danger" data-x="${i}">✕</button></div>`).join('') || '<div class="muted">Пусто</div>';
    const c = Math.round(cost());
    $('#rcost', m.el).textContent = `Себестоимость порции: ${money(c)}${price ? ` · фудкост ${Math.round((c / price) * 100)}% · маржа ${money(price - c)}` : ''}`;
    $$('[data-ing]', m.el).forEach((s) => s.addEventListener('change', () => { lines[Number(s.dataset.ing)].ingredientId = Number(s.value); draw(); }));
    $$('[data-q]', m.el).forEach((s) => s.addEventListener('change', () => { lines[Number(s.dataset.q)].qty = num(s.value) || 0; draw(); }));
    $$('[data-x]', m.el).forEach((b) => b.addEventListener('click', () => { lines.splice(Number(b.dataset.x), 1); draw(); }));
  };
  $('#radd', m.el).addEventListener('click', () => { lines.push({ ingredientId: ings[0].id, qty: 0.1 }); draw(); });
  draw();
  saveDel(m, {
    onSave: async () => {
      await api('PUT', `/recipes/${kind}/${id}`, { lines: lines.map((l) => ({ ingredientId: l.ingredientId, qty: num(l.qty) })) });
      toast('Техкарта сохранена', 'ok');
      onSaved?.();
    },
  });
}

// ===================== Chegirmalar =====================
export async function pageDiscounts(main) {
  const list = await api('GET', '/discounts?all=1');
  const MODE = { manual: 'Кассир выбирает', auto: 'Автоматически по времени', promo: 'Промокод' };
  main.innerHTML = `<h1>Скидки и промокоды</h1>
    <div class="toolbar"><span class="muted" style="flex:1">Ручную скидку кассир даёт только с правом «Давать скидку» (или по PIN администратора). Бонусы гостей — в «Настройках».</span>
      <button class="btn primary" id="add">+ Скидка</button></div>
    <table class="table"><thead><tr><th>Название</th><th>Размер</th><th>Вид</th><th>Когда</th><th>От суммы</th><th>Статус</th><th></th></tr></thead><tbody>
    ${list.map((d) => `<tr><td>${esc(d.name)}</td><td class="num">${d.kind === 'percent' ? `${d.value}%` : money(d.value)}</td>
      <td>${MODE[d.mode]}${d.promoCode ? ` <code>${esc(d.promoCode)}</code>` : ''}</td>
      <td>${d.days === '1234567' ? 'каждый день' : d.days.split('').map((x) => DAYS[Number(x) - 1]).join(', ')}${d.timeFrom ? `, ${d.timeFrom}–${d.timeTo}` : ''}</td>
      <td class="num">${d.minTotal ? money(d.minTotal) : '—'}</td><td>${d.active ? 'Активна' : '<span class="muted">Выключена</span>'}</td>
      <td class="r"><button class="btn small" data-d="${d.id}">Изменить</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">Скидок нет</td></tr>'}</tbody></table>`;
  const form = (d) => {
    const m = modal(`<h2>${d ? 'Скидка' : 'Новая скидка'}</h2>
      <div style="display:grid;gap:10px">
        <label class="field">Название<input class="input" id="n" value="${esc(d?.name ?? '')}" placeholder="Счастливые часы"></label>
        <div class="grid3">
          <label class="field">Тип<select class="input" id="k"><option value="percent" ${d?.kind !== 'amount' ? 'selected' : ''}>Процент</option><option value="amount" ${d?.kind === 'amount' ? 'selected' : ''}>Сумма, ₽</option></select></label>
          <label class="field">Размер<input class="input" id="v" inputmode="decimal" value="${d ? (d.kind === 'amount' ? rubles(d.value) : d.value) : ''}"></label>
          <label class="field">От суммы, ₽<input class="input" id="mt" inputmode="decimal" value="${d?.minTotal ? rubles(d.minTotal) : ''}"></label>
        </div>
        <label class="field">Вид<select class="input" id="md">${Object.entries(MODE).map(([k, v]) => `<option value="${k}" ${(d?.mode ?? 'manual') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="field">Промокод<input class="input" id="pc" value="${esc(d?.promoCode ?? '')}" style="text-transform:uppercase"></label>
        <div>Дни: ${DAYS.map((x, i) => `<label style="margin-right:8px"><input type="checkbox" data-day="${i + 1}" ${(d?.days ?? '1234567').includes(String(i + 1)) ? 'checked' : ''}> ${x}</label>`).join('')}</div>
        <div class="grid2"><label class="field">Время с<input class="input" type="time" id="tf" value="${d?.timeFrom ?? ''}"></label><label class="field">по<input class="input" type="time" id="tt" value="${d?.timeTo ?? ''}"></label></div>
        ${d ? `<label><input type="checkbox" id="a" ${d.active ? 'checked' : ''}> Активна</label>` : ''}
      </div>${actions(Boolean(d))}`);
    saveDel(m, {
      onSave: async () => {
        const kind = $('#k', m.el).value;
        const value = kind === 'amount' ? toKopecks($('#v', m.el).value) : Number($('#v', m.el).value);
        const body = {
          name: $('#n', m.el).value, kind, value, mode: $('#md', m.el).value, promoCode: $('#pc', m.el).value || null,
          minTotal: $('#mt', m.el).value ? toKopecks($('#mt', m.el).value) : 0,
          days: $$('[data-day]', m.el).filter((c) => c.checked).map((c) => c.dataset.day).join(''),
          timeFrom: $('#tf', m.el).value || null, timeTo: $('#tt', m.el).value || null,
        };
        if (d) body.active = $('#a', m.el).checked;
        await (d ? api('PATCH', `/discounts/${d.id}`, body) : api('POST', '/discounts', body));
        pageDiscounts(main);
      },
      onDelete: async () => { await api('DELETE', `/discounts/${d.id}`); pageDiscounts(main); },
    });
  };
  $('#add').addEventListener('click', () => form(null));
  $$('[data-d]').forEach((b) => b.addEventListener('click', () => form(list.find((d) => d.id === Number(b.dataset.d)))));
}

// ===================== Mijozlar =====================
export async function pageCustomers(main) {
  main.innerHTML = `<h1>Гости и бонусы</h1>
    <div class="toolbar"><input class="input" id="q" placeholder="Телефон или имя" style="width:260px"><button class="btn" id="find">Найти</button>
      <span style="flex:1"></span><button class="btn primary" id="add">+ Гость</button></div><div id="list"></div>`;
  const load = async () => {
    const list = await api('GET', `/customers?q=${encodeURIComponent($('#q').value)}`);
    $('#list').innerHTML = `<table class="table"><thead><tr><th>Гость</th><th>Телефон</th><th class="r">Визитов</th><th class="r">Потратил</th><th class="r">Бонусы</th><th></th></tr></thead><tbody>
      ${list.map((c) => `<tr><td>${esc(c.name ?? '—')}</td><td>+${esc(c.phone)}</td><td class="r num">${c.visits}</td><td class="r num">${money(c.totalSpent)}</td>
        <td class="r num">${Math.floor(c.bonus / 100)}</td><td class="r"><button class="btn small" data-c="${c.id}">Открыть</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">Нет гостей</td></tr>'}</tbody></table>`;
    $$('[data-c]').forEach((b) => b.addEventListener('click', () => open(Number(b.dataset.c))));
  };
  const open = async (id) => {
    const c = await api('GET', `/customers/${id}`);
    const m = modal(`<h2>${esc(c.name ?? 'Гость')} · +${esc(c.phone)}</h2>
      <div class="grid2"><label class="field">Имя<input class="input" id="n" value="${esc(c.name ?? '')}"></label><label class="field">Телефон<input class="input" id="p" value="${esc(c.phone)}"></label></div>
      <label class="field" style="margin-top:8px">Комментарий<input class="input" id="cm" value="${esc(c.comment ?? '')}"></label>
      <label class="field" style="margin-top:8px">Изменить бонусы (+ начислить / − списать), сейчас ${Math.floor(c.bonus / 100)}<input class="input" id="b" inputmode="numeric" placeholder="0"></label>
      <h3 style="margin:14px 0 6px">Последние заказы</h3>
      ${c.orders.map((o) => `<div class="list-row" style="display:flex;justify-content:space-between"><span>${dateTime(o.createdAt)} · №${o.number}</span><span class="num">${money(o.total)}</span></div>`).join('') || '<div class="muted">Нет</div>'}
      <h3 style="margin:14px 0 6px">Бонусы</h3>
      ${c.bonusMoves.map((b) => `<div style="display:flex;justify-content:space-between"><span>${dateTime(b.createdAt)} · ${esc(b.comment ?? '')}</span><span class="num">${b.amount > 0 ? '+' : ''}${Math.round(b.amount / 100)}</span></div>`).join('') || '<div class="muted">Нет</div>'}
      ${actions(false)}`, { wide: true });
    saveDel(m, {
      onSave: async () => {
        const adj = Math.round(Number($('#b', m.el).value || 0)) * 100;
        await api('PATCH', `/customers/${id}`, { name: $('#n', m.el).value, phone: $('#p', m.el).value, comment: $('#cm', m.el).value, bonusAdjust: adj || undefined });
        load();
      },
    });
  };
  $('#find').addEventListener('click', load);
  $('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') load(); });
  $('#add').addEventListener('click', () => {
    const m = modal(`<h2>Новый гость</h2><div class="grid2"><label class="field">Телефон<input class="input" id="p"></label><label class="field">Имя<input class="input" id="n"></label></div>
      <label style="display:flex;gap:6px;align-items:center;margin-top:8px"><input type="checkbox" id="ag"> Гость согласен на обработку персональных данных</label>${actions(false)}`);
    saveDel(m, { onSave: async () => {
      if (!$('#ag', m.el).checked) throw new Error('Нужно согласие гостя на обработку персональных данных');
      await api('POST', '/customers', { phone: $('#p', m.el).value, name: $('#n', m.el).value, consent: true }); load();
    } });
  });
  await load();
}

// ===================== Ombor =====================
export async function pageStock(main) {
  const ings = await api('GET', '/ingredients?all=1');
  const low = ings.filter((i) => i.active && i.low);
  const value = ings.reduce((a, i) => a + Math.max(i.stock, 0) * i.cost, 0);
  main.innerHTML = `<h1>Склад</h1>
    <div class="tiles">
      <div class="card tile-stat"><div class="label">Позиций</div><div class="value num">${ings.length}</div></div>
      <div class="card tile-stat"><div class="label">Остатки на сумму</div><div class="value num">${money(Math.round(value))}</div></div>
      <div class="card tile-stat"><div class="label">Заканчивается</div><div class="value num ${low.length ? 'neg' : ''}">${low.length}</div></div>
    </div>
    <div class="toolbar">
      <button class="btn primary" id="supply">+ Приход (накладная)</button>
      <button class="btn" id="writeoff">Списание</button>
      <button class="btn" id="inventory">Инвентаризация</button>
      <button class="btn" id="moves">Движение</button>
      <button class="btn" id="supplies">Накладные</button>
      <span style="flex:1"></span>
      <button class="btn" id="add">+ Продукт</button>
    </div>
    ${low.length ? `<div class="card section" style="border-color:#f1c4c4"><b class="neg">Заканчивается:</b> ${low.map((i) => `${esc(i.name)} (${qtyFmt(i.stock)} ${esc(i.unit)})`).join(', ')}</div>` : ''}
    <table class="table"><thead><tr><th>Продукт</th><th class="r">Остаток</th><th class="r">Мин.</th><th class="r">Цена за ед. (средняя)</th><th class="r">Сумма</th><th></th></tr></thead><tbody>
    ${ings.map((i) => `<tr><td>${esc(i.name)} ${i.active ? '' : '<span class="muted">(скрыт)</span>'}</td>
      <td class="r num ${i.low ? 'neg' : ''}">${qtyFmt(i.stock)} ${esc(i.unit)}</td><td class="r num">${qtyFmt(i.minStock)}</td>
      <td class="r num">${money(i.cost)}</td><td class="r num">${money(Math.round(Math.max(i.stock, 0) * i.cost))}</td>
      <td class="r"><button class="btn small" data-i="${i.id}">Изменить</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">Добавьте продукты (курица, лаваш, соус…), затем техкарты блюд в «Меню»</td></tr>'}
    </tbody></table>`;
  const reload = () => pageStock(main);
  const active = ings.filter((i) => i.active);
  const form = (i) => {
    const m = modal(`<h2>${i ? 'Продукт' : 'Новый продукт'}</h2>
      <div class="grid2"><label class="field">Название<input class="input" id="n" value="${esc(i?.name ?? '')}"></label>
      <label class="field">Единица<select class="input" id="u">${UNITS.map((u) => `<option ${(i?.unit ?? 'кг') === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
      <label class="field">Мин. остаток (предупреждение)<input class="input" id="mi" inputmode="decimal" value="${i ? qtyFmt(i.minStock) : '0'}"></label>
      <label class="field">Цена за единицу, ₽<input class="input" id="c" inputmode="decimal" value="${i ? rubles(i.cost) : '0'}"></label></div>
      ${i ? `<label style="display:block;margin-top:10px"><input type="checkbox" id="a" ${i.active ? 'checked' : ''}> Используется</label>` : ''}${actions(Boolean(i))}`);
    saveDel(m, {
      onSave: async () => {
        const body = { name: $('#n', m.el).value, unit: $('#u', m.el).value, minStock: num($('#mi', m.el).value) || 0, cost: toKopecks($('#c', m.el).value || 0) };
        if (i) body.active = $('#a', m.el).checked;
        await (i ? api('PATCH', `/ingredients/${i.id}`, body) : api('POST', '/ingredients', body));
        reload();
      },
      onDelete: async () => { await api('DELETE', `/ingredients/${i.id}`); reload(); },
    });
  };
  // Qatorli hujjat (kirim / hisobdan chiqarish)
  const linesDoc = ({ title, withSum, extra = '', submit }) => {
    if (!active.length) return toast('Сначала добавьте продукты', 'error');
    const lines = [{ ingredientId: active[0].id, qty: '', sum: '' }];
    const m = modal(`<h2>${title}</h2>${extra}<div id="dl"></div><button class="btn small" id="dadd">+ Строка</button>
      <div class="num" id="dt" style="margin-top:10px;font-weight:700"></div>${actions(false)}`, { wide: true });
    const draw = () => {
      $('#dl', m.el).innerHTML = lines.map((l, i) => `<div class="row" style="margin-bottom:6px">
        <select class="input" data-ing="${i}" style="flex:1">${active.map((x) => `<option value="${x.id}" ${x.id === l.ingredientId ? 'selected' : ''}>${esc(x.name)} (${esc(x.unit)})</option>`).join('')}</select>
        <input class="input" data-q="${i}" placeholder="Кол-во" style="width:100px" inputmode="decimal" value="${l.qty}">
        ${withSum ? `<input class="input" data-s="${i}" placeholder="Сумма, ₽" style="width:120px" inputmode="decimal" value="${l.sum}">` : ''}
        <button class="btn small danger" data-x="${i}">✕</button></div>`).join('');
      if (withSum) $('#dt', m.el).textContent = `Итого: ${money(lines.reduce((a, l) => a + (toKopecks(l.sum || 0) || 0), 0))}`;
      $$('[data-ing]', m.el).forEach((s) => s.addEventListener('change', () => { lines[Number(s.dataset.ing)].ingredientId = Number(s.value); }));
      $$('[data-q]', m.el).forEach((s) => s.addEventListener('input', () => { lines[Number(s.dataset.q)].qty = s.value; }));
      $$('[data-s]', m.el).forEach((s) => s.addEventListener('input', () => { lines[Number(s.dataset.s)].sum = s.value; $('#dt', m.el).textContent = `Итого: ${money(lines.reduce((a, l) => a + (toKopecks(l.sum || 0) || 0), 0))}`; }));
      $$('[data-x]', m.el).forEach((b) => b.addEventListener('click', () => { lines.splice(Number(b.dataset.x), 1); draw(); }));
    };
    $('#dadd', m.el).addEventListener('click', () => { lines.push({ ingredientId: active[0].id, qty: '', sum: '' }); draw(); });
    draw();
    saveDel(m, {
      onSave: async () => {
        const out = lines.filter((l) => num(l.qty) > 0).map((l) => ({ ingredientId: l.ingredientId, qty: num(l.qty), sum: withSum ? toKopecks(l.sum || 0) : undefined }));
        if (!out.length) throw new Error('Заполните количество');
        await submit(out, m);
        reload();
      },
    });
  };
  $('#add').addEventListener('click', () => form(null));
  $$('[data-i]').forEach((b) => b.addEventListener('click', () => form(ings.find((i) => i.id === Number(b.dataset.i)))));
  $('#supply').addEventListener('click', () => linesDoc({
    title: 'Приход товара (накладная)', withSum: true,
    extra: `<div class="grid2" style="margin-bottom:10px"><label class="field">Дата<input class="input" type="date" id="sd" value="${todayStr()}"></label>
      <label class="field">Поставщик<input class="input" id="sp"></label></div>`,
    submit: async (lines, m) => {
      await api('POST', '/supplies', { date: $('#sd', m.el).value, supplier: $('#sp', m.el).value, lines });
      toast('Приход проведён, средняя цена пересчитана', 'ok');
    },
  }));
  $('#writeoff').addEventListener('click', () => linesDoc({
    title: 'Списание', withSum: false,
    extra: '<label class="field" style="margin-bottom:10px">Причина<input class="input" id="wc" placeholder="Испортилось / пролили / персонал"></label>',
    submit: async (lines, m) => { await api('POST', '/stock/writeoff', { lines, comment: $('#wc', m.el).value }); toast('Списано', 'ok'); },
  }));
  $('#inventory').addEventListener('click', () => {
    const m = modal(`<h2>Инвентаризация</h2><div class="muted" style="margin-bottom:8px">Впишите фактический остаток. Пустые строки не меняются.</div>
      <table class="table"><thead><tr><th>Продукт</th><th class="r">По учёту</th><th>Факт</th></tr></thead><tbody>
      ${active.map((i) => `<tr><td>${esc(i.name)}</td><td class="r num">${qtyFmt(i.stock)} ${esc(i.unit)}</td><td><input class="input" data-a="${i.id}" style="width:110px" inputmode="decimal"></td></tr>`).join('')}
      </tbody></table>${actions(false)}`, { wide: true });
    saveDel(m, {
      onSave: async () => {
        const counts = $$('[data-a]', m.el).filter((x) => x.value.trim() !== '').map((x) => ({ ingredientId: Number(x.dataset.a), actual: num(x.value) }));
        if (!counts.length) throw new Error('Ничего не заполнено');
        const r = await api('POST', '/stock/inventory', { counts });
        modal(`<h2>Результат инвентаризации</h2><table class="table"><thead><tr><th>Продукт</th><th class="r">Было</th><th class="r">Факт</th><th class="r">Разница</th><th class="r">Сумма</th></tr></thead><tbody>
          ${r.diffs.map((d) => `<tr><td>${esc(d.name)}</td><td class="r num">${qtyFmt(d.before)}</td><td class="r num">${qtyFmt(d.actual)}</td><td class="r num ${d.diff < 0 ? 'neg' : ''}">${qtyFmt(d.diff)} ${esc(d.unit)}</td><td class="r num">${money(d.sum)}</td></tr>`).join('')}
          </tbody></table><div class="num" style="margin-top:10px">Итого расхождение: <b class="${r.total < 0 ? 'neg' : ''}">${money(r.total)}</b></div>
          <div class="actions"><button class="btn primary" data-close>OK</button></div>`, { wide: true });
        reload();
      },
    });
  });
  const KIND = { supply: 'Приход', sale: 'Продажа', writeoff: 'Списание', inventory: 'Инвентаризация' };
  $('#moves').addEventListener('click', async () => {
    const list = await api('GET', '/stock/moves');
    modal(`<h2>Движение по складу (последние 500)</h2><table class="table"><thead><tr><th>Дата</th><th>Продукт</th><th>Операция</th><th class="r">Кол-во</th><th class="r">Сумма</th><th>Комментарий</th></tr></thead><tbody>
      ${list.map((x) => `<tr><td class="num">${dateTime(x.createdAt)}</td><td>${esc(x.name)}</td><td>${KIND[x.kind]}${x.orderId ? ` (заказ #${x.orderId})` : ''}</td>
        <td class="r num ${x.qty < 0 ? 'neg' : ''}">${qtyFmt(x.qty)} ${esc(x.unit)}</td><td class="r num">${money(x.sum)}</td><td>${esc(x.comment ?? '')}</td></tr>`).join('')}
      </tbody></table><div class="actions"><button class="btn primary" data-close>Закрыть</button></div>`, { wide: true });
  });
  $('#supplies').addEventListener('click', async () => {
    const list = await api('GET', '/supplies');
    modal(`<h2>Накладные</h2>${list.map((s) => `<div class="card" style="margin-bottom:8px"><b>${s.date.split('-').reverse().join('.')} · ${esc(s.supplier ?? 'без поставщика')}</b> · <span class="num">${money(s.total)}</span>
      <div class="muted">${s.lines.map((l) => `${esc(l.name)} ${qtyFmt(l.qty)} ${esc(l.unit)} — ${money(l.sum)}`).join('; ')}</div></div>`).join('') || '<div class="muted">Нет</div>'}
      <div class="actions"><button class="btn primary" data-close>Закрыть</button></div>`, { wide: true });
  });
}
