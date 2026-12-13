// Kassa ekrani: menyudan tanlash, savat, to'lov (naqd / karta / QR), smena.
import {
  api, requireLogin, logout, money, toKopecks, rubles, esc, $, $$, toast, modal, confirmBox,
  listen, beep, METHOD, STATUS, time,
} from '/js/common.js';
import { openMenuEditor } from '/js/kassa-menu.js';

const state = {
  user: null,
  menu: { categories: [], products: [] },
  cat: null,          // tanlangan kategoriya
  cart: new Map(),    // productId -> qty
  shift: null,
  payConfig: null,
  busy: false,
};

const productById = (id) => state.menu.products.find((p) => p.id === id);
const cartTotal = () => [...state.cart].reduce((a, [id, q]) => a + (productById(id)?.price ?? 0) * q, 0);

// ---------- Menyu ----------
function renderCats() {
  const cats = state.menu.categories.filter((c) => state.menu.products.some((p) => p.categoryId === c.id));
  const all = [{ id: null, name: 'Все' }, ...cats];
  $('#cats').innerHTML = all.map((c) => `<button data-cat="${c.id ?? ''}" class="${c.id === state.cat ? 'on' : ''}">${esc(c.name)}</button>`).join('');
  $$('#cats button').forEach((b) => b.addEventListener('click', () => {
    state.cat = b.dataset.cat ? Number(b.dataset.cat) : null;
    renderCats();
    renderGrid();
  }));
}

function renderGrid() {
  const list = state.menu.products.filter((p) => state.cat === null || p.categoryId === state.cat);
  $('#grid').innerHTML = list.length
    ? list.map((p) => `<button class="tile" data-id="${p.id}"><span class="name">${esc(p.name)}</span><span class="price num">${money(p.price)}</span></button>`).join('')
    : '<div class="empty">Меню пустое. Добавьте блюда в админ-панели.</div>';
  $$('#grid .tile').forEach((t) => t.addEventListener('click', () => add(Number(t.dataset.id))));
}

// ---------- Savat ----------
function add(id, delta = 1) {
  const q = (state.cart.get(id) ?? 0) + delta;
  if (q <= 0) state.cart.delete(id); else state.cart.set(id, q);
  renderCart();
}

function renderCart() {
  const lines = [...state.cart].map(([id, q]) => ({ p: productById(id), q })).filter((l) => l.p);
  $('#lines').innerHTML = lines.length
    ? lines.map(({ p, q }) => `
      <div class="line">
        <div>${esc(p.name)}<div class="muted num">${money(p.price)}</div></div>
        <div class="sum num">${money(p.price * q)}</div>
        <div class="qty"><button data-minus="${p.id}">−</button><b class="num">${q}</b><button data-plus="${p.id}">+</button></div>
      </div>`).join('')
    : '<div class="empty">Выберите блюда слева</div>';
  $$('[data-minus]').forEach((b) => b.addEventListener('click', () => add(Number(b.dataset.minus), -1)));
  $$('[data-plus]').forEach((b) => b.addEventListener('click', () => add(Number(b.dataset.plus), 1)));
  $('#total').textContent = money(cartTotal());
  const disabled = lines.length === 0 || !state.shift;
  $$('[data-pay]').forEach((b) => { b.disabled = disabled; });
}

function clearCart() {
  state.cart.clear();
  $('#comment').value = '';
  renderCart();
}

// ---------- Smena ----------
function renderShift() {
  const s = state.shift;
  const pill = $('#shiftPill');
  if (s) {
    pill.className = `pill ${s.overdue ? 'danger' : 'ok'}`;
    pill.textContent = s.overdue ? `Смена №${s.number} открыта более 24 ч — закройте!` : `Смена №${s.number} открыта · с ${time(s.openedAt)}`;
    $('#shiftBtn').innerHTML = '<b>Закрыть смену</b><span>Z-отчёт и конец рабочего дня</span>';
    $('#shiftBtn').className = 'mm-tile close';
  } else {
    pill.className = 'pill danger';
    pill.textContent = 'Смена закрыта';
    $('#shiftBtn').innerHTML = '<b>Открыть смену</b><span>Начать рабочий день</span>';
    $('#shiftBtn').className = 'mm-tile open';
  }
  $('#xBtn').disabled = !s;
  $('#closedOverlay').classList.toggle('hidden', Boolean(s));
  renderCart();
}

function renderMenuInfo() {
  const s = state.shift;
  const cell = (label, value) => `<div><div class="label">${esc(label)}</div><div class="value num">${value}</div></div>`;
  $('#mmInfo').innerHTML = s
    ? cell('Смена', `<span style="color:var(--ok)">№${s.number} открыта</span>`) +
      cell('Открыта в', esc(time(s.openedAt))) +
      cell('Кассир', esc(state.user?.name ?? '')) +
      cell('Продаж', s.salesCount) +
      cell('Выручка', money(s.netTotal)) +
      cell('Наличных в кассе', money(s.cashInDrawer))
    : cell('Смена', '<span style="color:var(--danger)">Закрыта</span>') + cell('Кассир', esc(state.user?.name ?? ''));
}

async function loadShift() {
  state.shift = (await api('GET', '/shifts/current')).shift;
  renderShift();
}

function shiftReportHtml(r, title) {
  const m = r.salesByMethod;
  return `<h2>${esc(title)}</h2>
    <div class="kv num">
      <span>Смена №</span><span class="b">${r.number}</span>
      <span>Продаж</span><span class="b">${r.salesCount}</span>
      <span>Наличные</span><span>${money(m.cash)}</span>
      <span>Карта</span><span>${money(m.card)}</span>
      <span>СБП (QR)</span><span>${money(m.sbp)}</span>
      <span>Яндекс</span><span>${money(m.yandex)}</span>
      <span>Возвраты (${r.refundsCount})</span><span>${r.refundsTotal ? "−" : ""}${money(r.refundsTotal)}</span>
      <span>Итого за смену</span><span class="b">${money(r.netTotal)}</span>
      <span>Наличных в кассе</span><span class="b">${money(r.cashInDrawer)}</span>
    </div>`;
}

function openShiftDialog() {
  const m = modal(`<h2>Открыть смену</h2>
    <label class="field">Наличные в кассе на начало (₽)<input class="input" id="cs" inputmode="decimal" value="0"></label>
    <div class="actions"><button class="btn" data-close>Отмена</button><button class="btn primary" id="go">Открыть</button></div>`);
  $('#go', m.el).addEventListener('click', async () => {
    const cashStart = toKopecks($('#cs', m.el).value || 0);
    if (!Number.isInteger(cashStart) || cashStart < 0) return toast('Неверная сумма', 'error');
    try {
      await api('POST', '/shifts/open', { cashStart });
      m.close();
      toast('Смена открыта', 'ok');
      await loadShift();
    } catch (e) { toast(e.message, 'error'); }
  });
}

async function closeShift() {
  if (!(await confirmBox('Закрыть смену и снять Z-отчёт?', { ok: 'Закрыть смену', danger: true }))) return;
  try {
    const { report } = await api('POST', '/shifts/close');
    modal(`${shiftReportHtml(report, 'Z-отчёт · смена закрыта')}
      <div class="actions"><button class="btn primary" data-close>Готово</button></div>`);
    await loadShift();
  } catch (e) { toast(e.message, 'error'); }
}

async function xReport() {
  try {
    const { report } = await api('POST', '/shifts/x-report');
    modal(`${shiftReportHtml(report, 'X-отчёт (без закрытия смены)')}
      <div class="actions"><button class="btn primary" data-close>Закрыть</button></div>`);
  } catch (e) { toast(e.message, 'error'); }
}

// ---------- To'lov ----------
function cartPayload() {
  return {
    items: [...state.cart].map(([productId, qty]) => ({ productId, qty })),
    comment: $('#comment').value,
  };
}

async function submitOrder(payment) {
  if (state.busy) return null;
  state.busy = true;
  try {
    const res = await api('POST', '/orders', { ...cartPayload(), payment });
    clearCart();
    showDone(res);
    return res;
  } finally {
    state.busy = false;
  }
}

function showDone({ order, fiscal }) {
  const fiscalOk = fiscal?.ok;
  const m = modal(`<div class="center">
      <div class="pill ok">Оплачено · ${esc(METHOD[order.paymentMethod])}</div>
      <div class="bigsum">Заказ №${order.number}</div>
      <div class="num">Сумма: <b>${money(order.total)}</b></div>
      ${order.paymentMethod === 'cash' ? `<div class="change num">Сдача: ${money(order.change)}</div>` : ''}
      <div style="margin-top:14px">${fiscalOk
        ? `<span class="pill ok">Чек напечатан${fiscal.mock ? ' (тест)' : ''}</span>`
        : `<span class="pill danger">Чек не напечатан: ${esc(fiscal?.error || 'ошибка')}</span>`}</div>
    </div>
    <div class="actions">
      ${fiscalOk ? '' : '<button class="btn" id="retry">Напечатать чек ещё раз</button>'}
      <button class="btn primary" data-close>Новый заказ</button>
    </div>`);
  $('#retry', m.el)?.addEventListener('click', async () => {
    try {
      const r = await api('POST', `/orders/${order.id}/fiscal-retry`);
      m.close();
      showDone(r);
    } catch (e) { toast(e.message, 'error'); }
  });
}

function payCash() {
  const total = cartTotal();
  const quick = [total, ...[50000, 100000, 200000, 500000].filter((v) => v > total)].slice(0, 4);
  const m = modal(`<h2>Оплата наличными</h2>
    <div class="bigsum num">${money(total)}</div>
    <label class="field">Получено от гостя (₽)<input class="input" id="rcv" inputmode="decimal" value="${rubles(total)}"></label>
    <div class="quick">${quick.map((v) => `<button class="btn" data-v="${v}">${v === total ? 'Без сдачи' : money(v)}</button>`).join('')}</div>
    <div class="change num" id="chg">Сдача: 0 ₽</div>
    <div class="actions"><button class="btn" data-close>Отмена</button><button class="btn ok big" id="go">Оплачено</button></div>`);
  const input = $('#rcv', m.el);
  const upd = () => {
    const v = toKopecks(input.value);
    $('#chg', m.el).textContent = Number.isInteger(v) && v >= total ? `Сдача: ${money(v - total)}` : 'Недостаточно';
  };
  input.addEventListener('input', upd);
  $$('[data-v]', m.el).forEach((b) => b.addEventListener('click', () => { input.value = rubles(Number(b.dataset.v)); upd(); }));
  const go = async () => {
    const v = toKopecks(input.value);
    if (!Number.isInteger(v) || v < total) return toast('Получено меньше суммы заказа', 'error');
    try { if (await submitOrder({ method: 'cash', cashReceived: v })) m.close(); } catch (e) { toast(e.message, 'error'); }
  };
  $('#go', m.el).addEventListener('click', go);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  input.select();
}

async function payCard() {
  const total = cartTotal();
  const manual = state.payConfig?.terminal.requiresConfirmation;
  if (!manual) {
    const m = modal(`<h2>Оплата картой</h2><div class="bigsum num">${money(total)}</div>
      <div class="center muted">Приложите карту к терминалу…</div>`);
    try { await submitOrder({ method: 'card' }); } catch (e) { toast(e.message, 'error'); }
    m.close();
    return;
  }
  const m = modal(`<h2>Оплата картой</h2>
    <div class="center muted">Введите сумму на терминале и дождитесь одобрения</div>
    <div class="bigsum num">${money(total)}</div>
    <div class="actions"><button class="btn" data-close>Отмена</button>
    <button class="btn ok big" id="go">Оплата прошла</button></div>`);
  $('#go', m.el).addEventListener('click', async () => {
    try { if (await submitOrder({ method: 'card', terminalConfirmed: true })) m.close(); } catch (e) { toast(e.message, 'error'); }
  });
}

async function paySbp() {
  const total = cartTotal();
  let payment;
  try { payment = await api('POST', '/payments/sbp', { amount: total }); } catch (e) { return toast(e.message, 'error'); }
  let stopped = false;
  const m = modal(`<h2>Оплата по QR (СБП)</h2>
    <div class="bigsum num">${money(total)}</div>
    <div class="qr">${payment.qrSvg}</div>
    <div class="center muted" id="st">Покажите QR гостю. Ожидаем оплату…</div>
    <div class="actions"><button class="btn" data-close>Отмена</button></div>`,
  { onClose: () => {
    stopped = true;
    api('POST', `/payments/sbp/${encodeURIComponent(payment.id)}/cancel`).catch(() => {});
  } });
  while (!stopped) {
    await new Promise((r) => setTimeout(r, 1500));
    if (stopped) break;
    try {
      const st = await api('GET', `/payments/sbp/${encodeURIComponent(payment.id)}`);
      if (st.status === 'paid') {
        $('#st', m.el).textContent = 'Оплата получена';
        stopped = true;
        try { await submitOrder({ method: 'sbp', sbpPaymentId: payment.id }); } catch (e) { toast(e.message, 'error'); }
        m.close();
      } else if (st.status !== 'pending') {
        stopped = true;
        toast('Оплата по QR отменена', 'error');
        m.close();
      }
    } catch { /* tarmoq uzilishi — qayta urinamiz */ }
  }
}

// ---------- Smena buyurtmalari ----------
async function showOrders() {
  let orders;
  try { orders = await api('GET', '/orders'); } catch (e) { return toast(e.message, 'error'); }
  const m = modal(`<h2>Заказы текущей смены</h2>
    ${orders.length ? `<table class="table"><thead><tr><th>№</th><th>Время</th><th>Состав</th><th>Оплата</th><th class="r">Сумма</th><th>Статус</th><th>Чек</th></tr></thead><tbody>
    ${orders.map((o) => `<tr>
      <td><b>${o.number}</b>${o.source === 'yandex' ? ' <span class="pill yandex">Я</span>' : ''}</td>
      <td>${time(o.createdAt)}</td>
      <td>${o.items.map((i) => `${esc(i.name)} × ${i.qty}`).join('<br>')}</td>
      <td>${esc(METHOD[o.paymentMethod] ?? '')}</td>
      <td class="r num">${money(o.total)}</td>
      <td>${o.paymentStatus === 'refunded' ? '<span class="pill danger">Возврат</span>' : esc(STATUS[o.status])}</td>
      <td>${o.fiscal?.ok ? '✓' : o.source === 'pos' && o.paymentStatus === 'paid' ? `<button class="btn small" data-retry="${o.id}">Печать</button>` : '—'}</td>
    </tr>`).join('')}</tbody></table>` : '<div class="empty">Заказов пока нет</div>'}
    <div class="actions"><button class="btn primary" data-close>Закрыть</button></div>`, { wide: true });
  $$('[data-retry]', m.el).forEach((b) => b.addEventListener('click', async () => {
    try {
      const r = await api('POST', `/orders/${b.dataset.retry}/fiscal-retry`);
      toast(r.fiscal.ok ? 'Чек напечатан' : `Ошибка: ${r.fiscal.error}`, r.fiscal.ok ? '' : 'error');
      m.close();
    } catch (e) { toast(e.message, 'error'); }
  }));
}

// ---------- Ishga tushirish ----------
async function init() {
  state.user = await requireLogin(['cashier']);
  $('#userName').textContent = state.user.name;
  if (state.user.role === 'admin') $('#adminLink').classList.remove('hidden');

  const [settings, menu, payConfig] = await Promise.all([
    api('GET', '/settings'), api('GET', '/menu'), api('GET', '/payments/config'),
  ]);
  document.title = `Касса — ${settings.company_name} · Kassapro`;
  state.menu = menu;
  state.payConfig = payConfig;
  renderCats();
  renderGrid();
  await loadShift();

  // O'ng burchakdagi ☰: alohida "Bosh menyu" ekrani (smena, hisobotlar, buyurtmalar)
  const mainMenu = $('#mainMenu');
  const closeMenu = () => mainMenu.classList.add('hidden');
  $('#menuBtn').addEventListener('click', () => {
    mainMenu.classList.remove('hidden');
    renderMenuInfo();
    loadShift().then(renderMenuInfo).catch(() => {});
  });
  $('#menuClose').addEventListener('click', closeMenu);
  // Band tanlanganda bosh menyu yopiladi va kerakli oyna ochiladi
  $$('.mm-tile', mainMenu).forEach((t) => t.addEventListener('click', closeMenu));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.querySelector('.modal-back')) closeMenu();
  });

  // Menyuni boshqarish (kategoriya, taom, narx). O'zgarishlar kassada darhol ko'rinadi.
  $('#menuEditBtn').addEventListener('click', () => openMenuEditor({
    user: state.user,
    onChange: async () => {
      state.menu = await api('GET', '/menu');
      for (const id of [...state.cart.keys()]) if (!productById(id)) state.cart.delete(id);
      if (state.cat !== null && !state.menu.categories.some((c) => c.id === state.cat)) state.cat = null;
      renderCats();
      renderGrid();
      renderCart();
    },
  }));

  $('#clearBtn').addEventListener('click', clearCart);
  $('#logoutBtn').addEventListener('click', logout);
  $('#ordersBtn').addEventListener('click', showOrders);
  $('#xBtn').addEventListener('click', xReport);
  $('#shiftBtn').addEventListener('click', () => (state.shift ? closeShift() : openShiftDialog()));
  $('#openShiftBig').addEventListener('click', openShiftDialog);
  $$('[data-pay]').forEach((b) => b.addEventListener('click', () => {
    if (state.cart.size === 0) return;
    ({ cash: payCash, card: payCard, sbp: paySbp })[b.dataset.pay]();
  }));

  listen({
    order(o) {
      if (o.source === 'yandex' && o.status === 'new') {
        beep();
        toast(`Новый заказ Яндекс №${o.number} · ${money(o.total)}`, 'yandex');
      }
    },
    shift: () => loadShift(),
  });
  // Smena 24 soatdan oshganini tekshirib turish
  setInterval(() => loadShift().catch(() => {}), 60000);
}

init().catch((e) => toast(e.message, 'error'));
