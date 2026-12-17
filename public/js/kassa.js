// Kassa ekrani: menyu (modifikatorlar, qidiruv, shtrix-kod), savat, buyurtma turi (o'zi olib ketish / zal / yetkazish),
// stollar va ochiq hisoblar, chegirma va bonuslar, to'lov (naqd / karta / QR / aralash), smena va kassa operatsiyalari.
import {
  api, requireLogin, logout, money, toKopecks, rubles, esc, $, $$, toast, modal, confirmBox, askPin, promptText,
  listen, beep, debounce, METHOD, STATUS, ORDER_TYPE, SOURCE, DELIVERY, time,
} from '/js/common.js';
import { openMenuEditor } from '/js/kassa-menu.js';
import { normalizeMark, looksLikeMark, gtinMatches, markGtin } from '/js/marking.js';

const state = {
  user: null,
  settings: {},
  menu: { categories: [], products: [], modifierGroups: [] },
  cat: null,
  search: '',
  cart: [],            // [{ key, productId, name, price, qty, modifiers: [{id,name,price,qty}], comment }]
  orderType: 'takeaway',
  table: null,         // { id, name }
  guests: null,
  delivery: null,      // { address, phone, name }
  customer: null,      // { id, name, phone, bonus }
  discount: null,      // { id, name }
  discountPin: null,   // chegirma huquqi bo'lmasa — tasdiqlagan xodim PIN-kodi
  promoCode: null,
  bonusUse: 0,
  openOrder: null,     // to'lanmagan (ochiq) buyurtma
  quote: null,
  shift: null,
  payConfig: null,
  busy: false,
  receiptContact: null, // elektron chek: mijoz telefoni yoki emaili
};

const productById = (id) => state.menu.products.find((p) => p.id === id);
const groupById = (id) => state.menu.modifierGroups.find((g) => g.id === id);
const can = (perm) => state.user?.perms?.includes(perm);
const cartSubtotal = () => state.cart.reduce((a, l) => a + l.price * l.qty, 0);
const payTotal = () => state.quote?.total ?? 0;
const modsText = (mods) => mods.map((m) => (m.qty > 1 ? `${m.name} ×${m.qty}` : m.name)).join(', ');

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
  const q = state.search.trim().toLowerCase();
  const list = state.menu.products.filter((p) => (q ? p.name.toLowerCase().includes(q) || p.barcode === q : state.cat === null || p.categoryId === state.cat));
  $('#grid').innerHTML = list.length
    ? list.map((p) => `<button class="tile ${p.stop ? 'stop' : ''}" data-id="${p.id}">
        ${p.image ? `<span class="pic" style="background-image:url('${esc(p.image)}')"></span>` : ''}
        <span class="name">${esc(p.name)}</span>
        ${p.modifierGroupIds.length ? '<span class="mods">+ выбор</span>' : ''}
        <span class="price num">${p.stop ? '<span class="stopmark">СТОП</span>' : money(p.price)}</span></button>`).join('')
    : `<div class="empty">${q ? 'Ничего не найдено' : 'Меню пустое. Добавьте блюда через ☰ → Меню.'}</div>`;
  $$('#grid .tile').forEach((t) => t.addEventListener('click', () => addProduct(productById(Number(t.dataset.id)))));
}

function addProduct(p, mark = null) {
  if (!p) return;
  if (p.stop) return toast(`«${p.name}» в стоп-листе`, 'error');
  if (p.marked && !mark) return scanMark(p);
  if (p.modifierGroupIds.length && !p.marked) return chooseModifiers(p);
  addLine(p, [], null, 1, mark);
}

// --- Честный знак: har bir donaning kodi skanerlanadi ---
const cartMarks = () => new Set(state.cart.flatMap((l) => l.marks ?? []));

function acceptMark(p, raw) {
  const code = normalizeMark(raw);
  if (!code) { toast('Это не код маркировки. Сканируйте квадратный код DataMatrix на упаковке', 'error'); beep?.(); return null; }
  if (!gtinMatches(p.barcode, code)) { toast(`Код не от товара «${p.name}»`, 'error'); return null; }
  if (cartMarks().has(code)) { toast('Этот код уже в заказе', 'error'); return null; }
  return code;
}

// Разрешительный режим: kod Честный знак'da (ЛМ ЧЗ) tekshiriladi, keyin savatga qo'shiladi
async function permitOk(code) {
  if (state.settings.marking_lm !== '1') return true;
  try {
    await api('POST', '/marking/check', { code });
    return true;
  } catch (e) {
    toast(e.message, 'error');
    beep?.();
    return false;
  }
}

function scanMark(p) {
  const m = modal(`<h2>${esc(p.name)}</h2>
    <div class="center" style="font-size:42px;margin:6px 0">▦</div>
    <div class="center"><b>Сканируйте код маркировки</b><div class="muted">квадратный код DataMatrix на бутылке / упаковке</div></div>
    <input class="input" id="mk" autocomplete="off" style="margin-top:12px" placeholder="код появится здесь">
    <div class="actions"><button class="btn" data-close>Отмена</button><button class="btn primary" id="ok">Добавить</button></div>`);
  const input = $('#mk', m.el);
  input.focus();
  const go = async () => {
    const code = acceptMark(p, input.value);
    input.value = '';
    if (!code || !(await permitOk(code))) return input.focus();
    m.close();
    addLine(p, [], null, 1, code);
  };
  $('#ok', m.el).addEventListener('click', go);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
}

// Skaner bilan to'g'ridan-to'g'ri kod o'qilganda — mahsulotni GTIN bo'yicha topamiz
function addByMark(raw) {
  const code = normalizeMark(raw);
  if (!code) return false;
  const p = state.menu.products.find((x) => x.marked && x.barcode && gtinMatches(x.barcode, code));
  if (!p) { toast(`Товар с кодом ${markGtin(code)} не найден в меню. Укажите штрихкод в карточке блюда`, 'error'); return true; }
  if (p.stop) { toast(`«${p.name}» в стоп-листе`, 'error'); return true; }
  if (cartMarks().has(code)) { toast('Этот код уже в заказе', 'error'); return true; }
  permitOk(code).then((ok) => { if (ok) addLine(p, [], null, 1, code); });
  return true;
}

function addLine(p, modifiers, comment, qty = 1, mark = null) {
  const key = `${p.id}|${modifiers.map((m) => `${m.id}x${m.qty}`).join(',')}|${comment ?? ''}`;
  const line = state.cart.find((l) => l.key === key);
  if (line && mark) { line.marks.push(mark); line.qty = line.marks.length; }
  else if (line) line.qty += qty;
  else if (mark) {
    state.cart.push({ key, productId: p.id, name: p.name, price: p.price, qty: 1, modifiers: [], comment, marks: [mark] });
  } else {
    const price = p.price + modifiers.reduce((a, m) => a + m.price * m.qty, 0);
    state.cart.push({ key, productId: p.id, name: p.name, price, qty, modifiers, comment });
  }
  cartChanged();
}

// Modifikator tanlash oynasi (o'lcham, sous, qo'shimcha, kombo tanlovi)
function chooseModifiers(p) {
  const groups = p.modifierGroupIds.map(groupById).filter(Boolean);
  const chosen = new Map(); // modifierId -> qty
  // Majburiy bitta tanlovli guruhda birinchi variant oldindan tanlanadi
  for (const g of groups) if (g.min === 1 && g.max === 1 && g.modifiers[0]) chosen.set(g.modifiers[0].id, 1);
  const m = modal(`<h2>${esc(p.name)}</h2>
    <div id="groups"></div>
    <label class="field">Комментарий к блюду<input class="input" id="mc" maxlength="120" placeholder="Например: без лука"></label>
    <div class="actions"><span class="num" id="mprice" style="margin-right:auto;font-weight:700;font-size:18px"></span>
      <button class="btn" data-close>Отмена</button><button class="btn primary big" id="madd">Добавить</button></div>`, { wide: true });
  const countIn = (g) => g.modifiers.reduce((a, x) => a + (chosen.get(x.id) ?? 0), 0);
  const draw = () => {
    $('#groups', m.el).innerHTML = groups.map((g) => `<div class="mod-group">
        <h4>${esc(g.name)} <span class="small-muted">${g.min ? `обязательно${g.max > 1 ? `, до ${g.max}` : ''}` : `по желанию, до ${g.max}`}</span></h4>
        <div class="mod-opts">${g.modifiers.map((x) => `<button class="mod-opt ${chosen.has(x.id) ? 'on' : ''}" data-m="${x.id}" data-g="${g.id}">
          ${chosen.get(x.id) > 1 ? `<span class="q">×${chosen.get(x.id)}</span>` : ''}${esc(x.name)}<div class="small-muted num">${x.price ? '+' + money(x.price) : 'бесплатно'}</div></button>`).join('')}</div>
      </div>`).join('');
    const price = p.price + [...chosen].reduce((a, [id, q]) => a + (groups.flatMap((g) => g.modifiers).find((x) => x.id === id)?.price ?? 0) * q, 0);
    $('#mprice', m.el).textContent = money(price);
    $$('.mod-opt', m.el).forEach((b) => b.addEventListener('click', () => {
      const g = groupById(Number(b.dataset.g));
      const id = Number(b.dataset.m);
      if (g.max === 1) {
        const had = chosen.has(id);
        for (const x of g.modifiers) chosen.delete(x.id);
        if (!had || g.min === 1) chosen.set(id, 1);
      } else if (countIn(g) < g.max) {
        chosen.set(id, (chosen.get(id) ?? 0) + 1);
      } else if (chosen.has(id)) {
        chosen.delete(id);
      } else {
        toast(`Не больше ${g.max}`, 'error');
      }
      draw();
    }));
  };
  draw();
  $('#madd', m.el).addEventListener('click', () => {
    for (const g of groups) {
      if (countIn(g) < g.min) return toast(`Выберите: ${g.name}`, 'error');
    }
    const mods = [...chosen].map(([id, qty]) => {
      const x = groups.flatMap((g) => g.modifiers).find((y) => y.id === id);
      return { id, name: x.name, price: x.price, qty };
    }).sort((a, b) => a.id - b.id);
    addLine(p, mods, $('#mc', m.el).value.trim() || null);
    m.close();
  });
}

// ---------- Savat ----------
function changeQty(key, delta) {
  const l = state.cart.find((x) => x.key === key);
  if (!l) return;
  if (l.marks) {
    if (delta > 0) return scanMark(productById(l.productId));
    l.marks.pop();
  }
  l.qty += delta;
  if (l.qty <= 0) state.cart = state.cart.filter((x) => x !== l);
  cartChanged();
}

function resetOrder() {
  state.cart = [];
  state.openOrder = null;
  state.customer = null;
  state.discount = null;
  state.discountPin = null;
  state.promoCode = null;
  state.bonusUse = 0;
  state.receiptContact = null;
  state.delivery = null;
  state.table = null;
  state.guests = null;
  state.quote = null;
  if (state.orderType === 'hall') setType('takeaway', { silent: true });
  cartChanged();
}

function renderCart() {
  const o = state.openOrder;
  $('#cartTitle').textContent = o
    ? `Заказ №${o.number}${o.tableName ? ' · ' + o.tableName.split(' · ').pop() : ''}`
    : 'Новый заказ';
  const old = o ? o.items.map((i) => `
      <div class="line old">
        <div>${esc(i.name)}${i.modifiers.length ? `<div class="mods">${esc(modsText(i.modifiers))}</div>` : ''}
          ${i.comment ? `<div class="mods">! ${esc(i.comment)}</div>` : ''}<div class="muted num">${money(i.price)} × ${i.qty}</div></div>
        <div class="sum num">${money(i.sum)} <button class="x" data-rm="${i.id}" title="Убрать">✕</button></div>
      </div>`).join('') : '';
  const fresh = state.cart.map((l) => `
      <div class="line">
        <div>${esc(l.name)}${l.modifiers.length ? `<div class="mods">${esc(modsText(l.modifiers))}</div>` : ''}
          ${l.comment ? `<div class="mods">! ${esc(l.comment)}</div>` : ''}<div class="muted num">${money(l.price)}${l.marks ? ` · <span title="Коды маркировки отсканированы">▦ ${l.marks.length}</span>` : ''}</div></div>
        <div class="sum num">${money(l.price * l.qty)}</div>
        <div class="qty"><button data-minus="${esc(l.key)}">−</button><b class="num">${l.qty}</b><button data-plus="${esc(l.key)}">+</button></div>
      </div>`).join('');
  $('#lines').innerHTML = old || fresh
    ? `${old}${o && fresh ? '<div class="small-muted" style="padding:6px 16px">Будет добавлено:</div>' : ''}${fresh}`
    : '<div class="empty">Выберите блюда слева</div>';
  $$('[data-minus]').forEach((b) => b.addEventListener('click', () => changeQty(b.dataset.minus, -1)));
  $$('[data-plus]').forEach((b) => b.addEventListener('click', () => changeQty(b.dataset.plus, 1)));
  $$('[data-rm]').forEach((b) => b.addEventListener('click', () => removeOldItem(Number(b.dataset.rm))));

  // Kontekst tugmalari (stol / manzil). Mijoz, chegirma va elektron chek — oplata oynasida
  $('#tableBtn').classList.toggle('hidden', state.orderType !== 'hall' || Boolean(o));
  $('#tableBtn').textContent = state.table ? `Стол: ${state.table.name}${state.guests ? ` · ${state.guests} гост.` : ''}` : 'Выбрать стол';
  $('#delivBtn').classList.toggle('hidden', state.orderType !== 'delivery' || Boolean(o));
  $('#delivBtn').textContent = state.delivery ? `📍 ${state.delivery.address}` : 'Адрес доставки';

  // Summalar
  $('#sums').innerHTML = sumRows();
  const shown = o && state.cart.length ? o.subtotal + o.deliveryFee + cartSubtotal() : state.quote ? state.quote.total : cartSubtotal();
  $('#total').textContent = money(shown);

  // Harakatlar
  const acts = [];
  if (!o && state.cart.length) acts.push('<button class="btn" id="laterBtn">На кухню без оплаты</button>');
  if (o && state.cart.length) acts.push('<button class="btn primary" id="addToBtn">Добавить в заказ</button>');
  if (o && !state.cart.length) {
    acts.push('<button class="btn" id="prebillBtn">Пречек</button>');
    acts.push('<button class="btn" id="splitBtn">Разделить счёт</button>');
    acts.push('<button class="btn danger" id="cancelOrderBtn">Отменить заказ</button>');
  }
  if (o) acts.push('<button class="btn" id="leaveBtn">← Отложить</button>');
  $('#orderActs').innerHTML = acts.join('');
  $('#laterBtn')?.addEventListener('click', sendLater);
  $('#addToBtn')?.addEventListener('click', addToOpen);
  $('#splitBtn')?.addEventListener('click', splitOrder);
  $('#prebillBtn')?.addEventListener('click', printPrebill);
  $('#cancelOrderBtn')?.addEventListener('click', cancelOrder);
  $('#leaveBtn')?.addEventListener('click', resetOrder);

  const canPay = state.shift && !state.busy && (o ? state.cart.length === 0 : state.cart.length > 0) && payTotal() > 0;
  $('#payBtn').disabled = !canPay;
  $('#clearBtn').textContent = o ? 'Новый' : 'Очистить';
}

const refreshQuote = debounce(async () => {
  const o = state.openOrder;
  if (!o && !state.cart.length) { state.quote = null; renderCart(); return; }
  if (o && state.cart.length) { renderCart(); return; }
  const body = {
    discountId: state.discount?.id, promoCode: state.promoCode, customerId: state.customer?.id, bonusUse: state.bonusUse || undefined,
    ...(o ? { orderId: o.id } : { items: itemsPayload(), orderType: state.orderType, delivery: state.delivery ?? undefined }),
  };
  try {
    state.quote = await api('POST', '/orders/quote', body, { overridePin: state.discountPin ?? undefined, noOverride: true });
  } catch (e) {
    toast(e.message, 'error');
    if (state.promoCode || state.discount) { state.promoCode = null; state.discount = null; }
    state.bonusUse = 0;
    state.quote = null;
  }
  renderCart();
  pushDisplay();
}, 200);

function cartChanged() {
  renderCart();
  refreshQuote();
}

// Mijoz ekraniga (ikkinchi monitor) savatni yuborish
const pushDisplay = debounce(() => {
  const o = state.openOrder;
  const items = [
    ...(o ? o.items.map((i) => ({ name: i.name, qty: i.qty, sum: i.sum })) : []),
    ...state.cart.map((l) => ({ name: l.modifiers.length ? `${l.name} (${modsText(l.modifiers)})` : l.name, qty: l.qty, sum: l.price * l.qty })),
  ];
  const q = state.quote;
  api('POST', '/display', {
    items, subtotal: q?.subtotal ?? cartSubtotal(), discount: (q?.discountTotal ?? 0) + (q?.bonusUsed ?? 0), total: q?.total ?? cartSubtotal(),
  }).catch(() => {});
}, 300);

const itemsPayload = () => state.cart.map((l) => ({
  productId: l.productId, qty: l.qty, modifiers: l.modifiers.map((m) => ({ id: m.id, qty: m.qty })), comment: l.comment, marks: l.marks,
}));

function newOrderBody() {
  return {
    items: itemsPayload(),
    comment: '',
    orderType: state.orderType,
    tableId: state.table?.id,
    guests: state.guests ?? undefined,
    delivery: state.delivery ?? undefined,
    customerId: state.customer?.id,
    discountId: state.discount?.id,
    promoCode: state.promoCode ?? undefined,
    bonusUse: state.bonusUse || undefined,
  };
}

function readyForNew() {
  if (state.orderType === 'hall' && !state.table) { openTables(); toast('Выберите стол', 'error'); return false; }
  if (state.orderType === 'delivery' && !state.delivery) { deliveryForm(); return false; }
  return true;
}

// ---------- Buyurtma turi ----------
function setType(type, { silent = false } = {}) {
  state.orderType = type;
  $$('#typeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.type === type));
  if (type !== 'hall') { state.table = null; state.guests = null; }
  if (type !== 'delivery') state.delivery = null;
  if (silent) return;
  if (type === 'hall' && !state.table) openTables();
  if (type === 'delivery' && !state.delivery) deliveryForm();
  cartChanged();
}

function deliveryForm() {
  const d = state.delivery ?? { phone: state.customer?.phone ?? '', name: state.customer?.name ?? '', address: '' };
  const fee = Number(state.settings.delivery_fee) || 0;
  const m = modal(`<h2>Доставка</h2>
    <label class="field">Телефон<input class="input" id="dp" inputmode="tel" value="${esc(d.phone)}"></label>
    <label class="field">Имя<input class="input" id="dn" value="${esc(d.name ?? '')}"></label>
    <label class="field">Адрес (улица, дом, кв., подъезд, этаж)<input class="input" id="da" value="${esc(d.address)}"></label>
    <div class="muted" style="margin-top:8px">Стоимость доставки: <b>${money(fee)}</b> (меняется в настройках)</div>
    <div class="actions"><button class="btn" data-close>Отмена</button><button class="btn primary" id="dok">Сохранить</button></div>`);
  $('#dok', m.el).addEventListener('click', () => {
    const v = { phone: $('#dp', m.el).value.trim(), name: $('#dn', m.el).value.trim(), address: $('#da', m.el).value.trim() };
    if (!v.address) return toast('Укажите адрес', 'error');
    state.delivery = v;
    m.close();
    cartChanged();
  });
}

// ---------- Stollar ----------
async function openTables() {
  let halls;
  try { halls = await api('GET', '/tables'); } catch (e) { return toast(e.message, 'error'); }
  const view = $('#tablesView');
  if (!halls.length || !halls.some((h) => h.tables.length)) {
    toast('Столы не настроены. Добавьте зал и столы в админ-панели', 'error');
    if (state.orderType === 'hall') setType('takeaway');
    return;
  }
  let hallId = halls.find((h) => h.tables.some((t) => t.id === state.table?.id))?.id ?? halls[0].id;
  const draw = () => {
    $('#halls').innerHTML = halls.map((h) => `<button class="btn ${h.id === hallId ? 'primary' : ''}" data-h="${h.id}">${esc(h.name)}</button>`).join('');
    const h = halls.find((x) => x.id === hallId);
    $('#tablesGrid').innerHTML = h.tables.map((t) => `<button class="table-tile ${t.busy ? 'busy' : ''} ${state.table?.id === t.id ? 'cur' : ''}" data-t="${t.id}">
        <b>${esc(t.name)}</b>
        <span class="small-muted">${t.seats} мест</span>
        ${t.busy ? t.orders.map((o) => `<span class="num">№${o.number} · ${money(o.total)} · ${time(o.createdAt)}</span>`).join('') : '<span class="muted">свободен</span>'}
      </button>`).join('') || '<div class="empty">В зале нет столов</div>';
    $$('[data-h]').forEach((b) => b.addEventListener('click', () => { hallId = Number(b.dataset.h); draw(); }));
    $$('[data-t]').forEach((b) => b.addEventListener('click', () => pickTable(h, h.tables.find((t) => t.id === Number(b.dataset.t)))));
  };
  draw();
  view.classList.remove('hidden');
}

async function pickTable(hall, t) {
  if (t.busy) {
    let orderId = t.orders[0].id;
    if (t.orders.length > 1) {
      orderId = await new Promise((resolve) => {
        const m = modal(`<h2>${esc(t.name)}: счета</h2>${t.orders.map((o) => `<div class="list-row"><span>№${o.number} · ${money(o.total)}</span>
          <button class="btn primary small" data-o="${o.id}">Открыть</button></div>`).join('')}
          <div class="actions"><button class="btn" data-new>Новый счёт за этим столом</button><button class="btn" data-close>Отмена</button></div>`,
        { onClose: () => resolve(null) });
        $$('[data-o]', m.el).forEach((b) => b.addEventListener('click', () => { const v = Number(b.dataset.o); m.close(); resolve(v); }));
        $('[data-new]', m.el).addEventListener('click', () => { m.close(); resolve('new'); });
      });
      if (!orderId) return;
    }
    if (orderId !== 'new') {
      $('#tablesView').classList.add('hidden');
      return loadOpenOrder(orderId);
    }
  }
  if (state.openOrder) resetOrder();
  setType('hall', { silent: true });
  state.table = { id: t.id, name: t.name, hall: hall.name };
  $('#tablesView').classList.add('hidden');
  const g = await promptText(`${t.name}: сколько гостей?`, { label: 'Гостей', options: ['1', '2', '3', '4', '5', '6'], value: '2', required: false });
  state.guests = Number(g) > 0 ? Math.min(Number(g), 99) : null;
  cartChanged();
}

// ---------- Ochiq buyurtmalar ----------
async function loadOpenOrder(id) {
  try {
    const o = await api('GET', `/orders/${id}`);
    if (o.paymentStatus !== 'unpaid' || o.status === 'cancelled') { toast('Заказ уже закрыт', 'error'); return refreshOpenCount(); }
    state.cart = [];
    state.openOrder = o;
    state.customer = o.customer;
    state.discount = null;
    state.promoCode = null;
    state.bonusUse = 0;
    state.orderType = o.orderType;
    $$('#typeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.type === o.orderType));
    state.table = o.tableId ? { id: o.tableId, name: o.tableName } : null;
    cartChanged();
  } catch (e) { toast(e.message, 'error'); }
}

async function refreshOpenCount() {
  try {
    const list = await api('GET', '/orders/open');
    const n = list.length;
    $('#openCount').textContent = n;
    $('#openCount').classList.toggle('hidden', n === 0);
    return list;
  } catch { return []; }
}

async function showOpenOrders() {
  const list = await refreshOpenCount();
  const m = modal(`<h2>Открытые (неоплаченные) заказы</h2>
    ${list.length ? `<table class="table"><thead><tr><th>№</th><th>Тип</th><th>Где / кто</th><th>Время</th><th class="r">Сумма</th><th></th></tr></thead><tbody>
    ${list.map((o) => `<tr>
      <td><b>${o.number}</b> ${o.source !== 'pos' ? `<span class="pill site">${esc(SOURCE[o.source])}</span>` : ''}</td>
      <td>${esc(ORDER_TYPE[o.orderType])}</td>
      <td>${esc(o.tableName ?? o.deliveryAddress ?? o.clientName ?? '')}${o.deliveryStatus ? `<div class="small-muted">${esc(DELIVERY[o.deliveryStatus])}</div>` : ''}</td>
      <td>${time(o.createdAt)}</td>
      <td class="r num">${money(o.total)}</td>
      <td><button class="btn primary small" data-o="${o.id}">Открыть</button></td></tr>`).join('')}</tbody></table>`
    : '<div class="empty">Открытых заказов нет</div>'}
    <div class="actions"><button class="btn primary" data-close>Закрыть</button></div>`, { wide: true });
  $$('[data-o]', m.el).forEach((b) => b.addEventListener('click', () => { m.close(); loadOpenOrder(Number(b.dataset.o)); }));
}

async function sendLater() {
  if (!state.shift || state.busy || !readyForNew()) return;
  state.busy = true;
  try {
    const { order } = await api('POST', '/orders', { ...newOrderBody(), payLater: true });
    toast(`Заказ №${order.number} отправлен на кухню`, 'ok');
    resetOrder();
    refreshOpenCount();
  } catch (e) { toast(e.message, 'error'); } finally { state.busy = false; renderCart(); }
}

async function addToOpen() {
  const o = state.openOrder;
  try {
    state.openOrder = await api('POST', `/orders/${o.id}/items`, { items: itemsPayload() });
    state.cart = [];
    toast('Добавлено и отправлено на кухню', 'ok');
    cartChanged();
  } catch (e) { toast(e.message, 'error'); }
}

async function removeOldItem(itemId) {
  const o = state.openOrder;
  const it = o.items.find((i) => i.id === itemId);
  const reason = await promptText(`Убрать «${it.name}»?`, { label: 'Причина', options: ['Ошибка кассира', 'Гость отказался', 'Нет в наличии', 'Долго готовили'] });
  if (!reason) return;
  try {
    const next = await api('POST', `/orders/${o.id}/items/${itemId}/remove`, { reason });
    if (next.status === 'cancelled') { toast('Заказ отменён', 'ok'); resetOrder(); refreshOpenCount(); return; }
    state.openOrder = next;
    cartChanged();
  } catch (e) { toast(e.message, 'error'); }
}

async function cancelOrder() {
  const o = state.openOrder;
  const reason = await promptText(`Отменить заказ №${o.number}?`, { label: 'Причина отмены', options: ['Гость ушёл', 'Ошибка кассира', 'Дубль заказа', 'Нет продуктов'] });
  if (!reason) return;
  try {
    await api('POST', `/orders/${o.id}/cancel`, { reason });
    toast(`Заказ №${o.number} отменён`, 'ok');
    resetOrder();
    refreshOpenCount();
  } catch (e) { toast(e.message, 'error'); }
}

// Hisobni bo'lish: tanlangan pozitsiyalar alohida hisobga o'tadi
function splitOrder() {
  const o = state.openOrder;
  const m = modal(`<h2>Разделить счёт №${o.number}</h2>
    <div class="muted" style="margin-bottom:10px">Отметьте, что переносится в новый счёт (оплачивается отдельно).</div>
    ${o.items.map((i) => `<div class="list-row"><label><input type="checkbox" data-i="${i.id}"> ${esc(i.name)}${i.modifiers.length ? ` <span class="small-muted">(${esc(modsText(i.modifiers))})</span>` : ''}</label>
      <span>${i.qty > 1 ? `<input class="input" style="width:70px" type="number" min="1" max="${i.qty}" value="${i.qty}" data-q="${i.id}"> из ${i.qty}` : '1 шт.'}</span></div>`).join('')}
    <div class="actions"><button class="btn" data-close>Отмена</button><button class="btn primary" id="sgo">Разделить</button></div>`);
  $('#sgo', m.el).addEventListener('click', async () => {
    const items = $$('[data-i]', m.el).filter((c) => c.checked).map((c) => ({ itemId: Number(c.dataset.i), qty: Number($(`[data-q="${c.dataset.i}"]`, m.el)?.value) || undefined }));
    if (!items.length) return toast('Ничего не выбрано', 'error');
    try {
      const r = await api('POST', `/orders/${o.id}/split`, { items });
      m.close();
      toast(`Создан счёт №${r.order.number}`, 'ok');
      state.openOrder = r.from;
      cartChanged();
      refreshOpenCount();
    } catch (e) { toast(e.message, 'error'); }
  });
}

// ---------- Mijoz va bonuslar ----------
function customerDialog({ pick = true } = {}) {
  const m = modal(`<h2>Гость</h2>
    <div class="row"><input class="input" id="cq" style="flex:1" placeholder="Телефон или имя" inputmode="tel"><button class="btn" id="cfind">Найти</button></div>
    <div id="cres" style="margin-top:10px"></div>
    <div id="csel"></div>
    <div class="actions">${state.customer && pick ? '<button class="btn danger" id="cdel">Убрать гостя</button>' : ''}<button class="btn" data-close>Закрыть</button></div>`, { wide: true });
  const showSelected = () => {
    const c = state.customer;
    if (!c || !pick) { $('#csel', m.el).innerHTML = ''; return; }
    const max = state.quote?.bonusMax ?? 0;
    $('#csel', m.el).innerHTML = `<div class="card" style="margin-top:12px">
      <b>${esc(c.name || 'Без имени')}</b> · ${esc(c.phone)} · бонусов: <b>${Math.floor(c.bonus / 100)}</b>
      ${c.bonus > 0 ? `<div class="row" style="margin-top:10px"><label class="field" style="flex:1">Списать бонусов (1 бонус = 1 ₽, макс. ${Math.floor(max / 100)})
        <input class="input" id="bu" inputmode="numeric" value="${Math.floor(state.bonusUse / 100) || ''}"></label>
        <button class="btn" id="bmax">Макс.</button><button class="btn primary" id="bok">Применить</button></div>` : ''}</div>`;
    $('#bmax', m.el)?.addEventListener('click', () => { $('#bu', m.el).value = Math.floor((state.quote?.bonusMax ?? 0) / 100); });
    $('#bok', m.el)?.addEventListener('click', () => {
      state.bonusUse = Math.max(0, Math.floor(Number($('#bu', m.el).value) || 0)) * 100;
      m.close();
      cartChanged();
    });
  };
  const find = async () => {
    const q = $('#cq', m.el).value.trim();
    let list;
    try { list = await api('GET', `/customers?q=${encodeURIComponent(q)}`); } catch (e) { return toast(e.message, 'error'); }
    $('#cres', m.el).innerHTML = (list.length ? list.map((c) => `<div class="list-row"><span><b>${esc(c.name || 'Без имени')}</b> · ${esc(c.phone)}
        <span class="small-muted">· бонусов ${Math.floor(c.bonus / 100)} · визитов ${c.visits} · всего ${money(c.totalSpent)}</span></span>
        ${pick ? `<button class="btn primary small" data-c="${c.id}">Выбрать</button>` : ''}</div>`).join('') : '<div class="muted">Не найден</div>')
      + `<div class="row" style="margin-top:12px"><input class="input" id="cnp" placeholder="Телефон" inputmode="tel" value="${/\d/.test(q) ? esc(q) : ''}">
         <input class="input" id="cnn" placeholder="Имя" value="${/\d/.test(q) ? '' : esc(q)}"><button class="btn" id="cnew">+ Новый гость</button></div>
         <label class="small-muted" style="display:flex;gap:6px;align-items:center;margin-top:6px"><input type="checkbox" id="cagree"> Гость согласен на обработку персональных данных (номер для бонусов)</label>`;
    $$('[data-c]', m.el).forEach((b) => b.addEventListener('click', () => {
      state.customer = list.find((c) => c.id === Number(b.dataset.c));
      state.bonusUse = 0;
      cartChanged();
      setTimeout(showSelected, 300);
    }));
    $('#cnew', m.el).addEventListener('click', async () => {
      try {
        if (!$('#cagree', m.el).checked) return toast('Спросите у гостя согласие и отметьте галочку', 'error');
        const c = await api('POST', '/customers', { phone: $('#cnp', m.el).value, name: $('#cnn', m.el).value, consent: true });
        toast('Гость добавлен', 'ok');
        if (pick) { state.customer = c; cartChanged(); setTimeout(showSelected, 300); }
        $('#cq', m.el).value = c.phone;
        find();
      } catch (e) { toast(e.message, 'error'); }
    });
  };
  $('#cfind', m.el).addEventListener('click', find);
  $('#cq', m.el).addEventListener('keydown', (e) => { if (e.key === 'Enter') find(); });
  $('#cdel', m.el)?.addEventListener('click', () => { state.customer = null; state.bonusUse = 0; m.close(); cartChanged(); });
  showSelected();
}

// ---------- Chegirma va promokod ----------
async function discountDialog() {
  let list;
  try { list = await api('GET', '/discounts'); } catch (e) { return toast(e.message, 'error'); }
  const m = modal(`<h2>Скидка</h2>
    ${list.map((d) => `<div class="list-row"><span><b>${esc(d.name)}</b> · ${d.kind === 'percent' ? `${d.value}%` : money(d.value)}
      ${d.minTotal ? `<span class="small-muted">от ${money(d.minTotal)}</span>` : ''}</span><button class="btn small primary" data-d="${d.id}">Применить</button></div>`).join('') || '<div class="muted">Ручных скидок нет (настраиваются в админ-панели)</div>'}
    <div class="row" style="margin-top:14px"><input class="input" id="promo" placeholder="Промокод" style="flex:1;text-transform:uppercase"><button class="btn" id="pok">Применить код</button></div>
    <div class="muted small-muted" style="margin-top:8px">Автоматические скидки (например, «счастливые часы») применяются сами.</div>
    <div class="actions">${state.discount || state.promoCode ? '<button class="btn danger" id="dno">Без скидки</button>' : ''}<button class="btn" data-close>Закрыть</button></div>`);
  $$('[data-d]', m.el).forEach((b) => b.addEventListener('click', async () => {
    if (!can('discount')) {
      const pin = await askPin('Скидку подтверждает администратор', 'Введите PIN сотрудника с правом давать скидку');
      if (!pin) return;
      try {
        const r = await api('POST', '/auth/check-pin', { pin });
        if (!r.perms.includes('discount')) return toast('У этого сотрудника нет права давать скидку', 'error');
        state.discountPin = pin;
      } catch (e) { return toast(e.message, 'error'); }
    }
    const d = list.find((x) => x.id === Number(b.dataset.d));
    state.discount = { id: d.id, name: d.name };
    state.promoCode = null;
    m.close();
    cartChanged();
  }));
  $('#pok', m.el).addEventListener('click', () => {
    const code = $('#promo', m.el).value.trim().toUpperCase();
    if (!code) return;
    state.promoCode = code;
    state.discount = null;
    m.close();
    cartChanged();
  });
  $('#dno', m.el)?.addEventListener('click', () => { state.discount = null; state.promoCode = null; state.discountPin = null; m.close(); cartChanged(); });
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
  $('#cashOpBtn').disabled = !s;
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
      <span>Возвраты (${r.refundsCount})</span><span>${r.refundsTotal ? '−' : ''}${money(r.refundsTotal)}</span>
      ${r.discounts || r.bonusUsed ? `<span>Скидки / бонусы</span><span>${money(r.discounts)} / ${money(r.bonusUsed)}</span>` : ''}
      ${r.cancelledCount ? `<span>Отменённых заказов</span><span>${r.cancelledCount}</span>` : ''}
      ${r.cashIn || r.cashOut ? `<span>Внесено / изъято</span><span>${money(r.cashIn)} / ${money(r.cashOut)}</span>` : ''}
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
  const run = async (force) => {
    const { report } = await api('POST', '/shifts/close', { force });
    modal(`${shiftReportHtml(report, 'Z-отчёт · смена закрыта')}
      <div class="actions"><button class="btn primary" data-close>Готово</button></div>`);
    await loadShift();
  };
  try { await run(false); } catch (e) {
    if (e.data?.code === 'open_orders') {
      if (await confirmBox(`${e.message}. Всё равно закрыть смену?`, { ok: 'Закрыть', danger: true })) {
        try { await run(true); } catch (e2) { toast(e2.message, 'error'); }
      }
    } else toast(e.message, 'error');
  }
}

async function xReport() {
  try {
    const { report } = await api('POST', '/shifts/x-report');
    modal(`${shiftReportHtml(report, 'X-отчёт (без закрытия смены)')}
      <div class="actions"><button class="btn primary" data-close>Закрыть</button></div>`);
  } catch (e) { toast(e.message, 'error'); }
}

function cashOpDialog() {
  const m = modal(`<h2>Внесение / изъятие наличных</h2>
    <div class="seg" id="ck" style="margin-bottom:12px"><button data-k="in" class="on">Внесение</button><button data-k="out">Изъятие</button></div>
    <label class="field">Сумма (₽)<input class="input" id="ca" inputmode="decimal"></label>
    <label class="field" style="margin-top:8px">Комментарий<input class="input" id="cc" placeholder="Размен / инкассация"></label>
    <div class="muted" style="margin-top:8px">Сейчас в кассе: <b>${money(state.shift?.cashInDrawer)}</b></div>
    <div class="actions"><button class="btn" data-close>Отмена</button><button class="btn primary" id="cgo">Провести</button></div>`);
  let kind = 'in';
  $$('[data-k]', m.el).forEach((b) => b.addEventListener('click', () => {
    kind = b.dataset.k;
    $$('[data-k]', m.el).forEach((x) => x.classList.toggle('on', x === b));
  }));
  $('#cgo', m.el).addEventListener('click', async () => {
    const amount = toKopecks($('#ca', m.el).value);
    if (!Number.isInteger(amount) || amount <= 0) return toast('Неверная сумма', 'error');
    try {
      const r = await api('POST', '/shifts/cash', { kind, amount, comment: $('#cc', m.el).value });
      state.shift = r.shift;
      m.close();
      toast(kind === 'in' ? 'Внесено' : 'Изъято', 'ok');
      renderShift();
    } catch (e) { toast(e.message, 'error'); }
  });
}

// Elektron chek: SMS yoki email (OFD yuboradi)
async function receiptDialog() {
  const v = await promptText('Электронный чек', {
    label: 'Телефон или e-mail гостя (чек придёт от ОФД)', value: state.receiptContact ?? state.customer?.phone ?? '', required: false,
  });
  if (v === null) return;
  const t = v.trim();
  if (t && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) && ![10, 11].includes(t.replace(/\D/g, '').length)) return toast('Укажите телефон или e-mail', 'error');
  state.receiptContact = t || null;
  renderCart();
}

// Пречек — mehmonga hisob (fiskal chek emas)
async function printPrebill() {
  const o = state.openOrder;
  if (!o) return;
  try {
    const r = await api('POST', `/orders/${o.id}/prebill`);
    if (r.printed === false || r.ok === false) {
      modal(`<h2>Пречек · заказ №${o.number}</h2><pre style="font-size:13px;white-space:pre-wrap">${esc((r.lines ?? []).join('\n'))}</pre>
        <div class="muted">${esc(r.error ?? 'Принтер для пречека не выбран — покажите гостю экран')}</div>
        <div class="actions"><button class="btn primary" data-close>Закрыть</button></div>`);
    } else toast('Пречек напечатан', 'ok');
  } catch (e) { toast(e.message, 'error'); }
}

// ---------- To'lov ----------
async function submit(payment) {
  if (state.busy) return null;
  state.busy = true;
  renderCart();
  const o = state.openOrder;
  const opts = { overridePin: state.discountPin ?? undefined };
  try {
    const extra = { discountId: state.discount?.id, promoCode: state.promoCode ?? undefined, customerId: state.customer?.id, bonusUse: state.bonusUse || undefined,
      receiptContact: state.receiptContact ?? undefined };
    const body = Array.isArray(payment) ? { payments: payment } : { payment };
    const res = o
      ? await api('POST', `/orders/${o.id}/pay`, { ...extra, ...body }, opts)
      : await api('POST', '/orders', { ...newOrderBody(), ...body, receiptContact: state.receiptContact ?? undefined }, opts);
    resetOrder();
    showDone(res);
    refreshOpenCount();
    loadShift().catch(() => {});
    return res;
  } finally {
    state.busy = false;
    renderCart();
  }
}

function showDone({ order, fiscal }) {
  const fiscalOk = fiscal?.ok;
  const cash = order.payments.find((p) => p.method === 'cash');
  api('POST', '/display', { items: [], total: order.total, message: 'Спасибо за покупку!' }).catch(() => {});
  const m = modal(`<div class="center">
      <div class="pill ok">Оплачено · ${esc(METHOD[order.paymentMethod])}</div>
      <div class="bigsum">Заказ №${order.number}</div>
      <div class="num">Сумма: <b>${money(order.total)}</b>${order.discountTotal || order.bonusUsed ? ` <span class="muted">(скидка ${money(order.discountTotal + order.bonusUsed)})</span>` : ''}</div>
      ${order.paymentMethod === 'mixed' ? `<div class="muted num">${order.payments.map((p) => `${METHOD[p.method]}: ${money(p.amount)}`).join(' · ')}</div>` : ''}
      ${cash ? `<div class="change num">Сдача: ${money(order.change ?? 0)}</div>` : ''}
      ${order.bonusEarned ? `<div class="muted">Начислено бонусов: ${Math.floor(order.bonusEarned / 100)}</div>` : ''}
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

// Chegirma, bonus va yetkazish qatorlari (kassa va oplata oynasi uchun)
function sumRows() {
  const q = state.quote;
  if (!q || !(q.discountTotal || q.bonusUsed || q.deliveryFee)) return '';
  const rows = [`<div class="sumrow"><span>Сумма</span><span class="num">${money(q.subtotal)}</span></div>`];
  if (q.discountTotal) rows.push(`<div class="sumrow disc"><span>Скидка: ${esc(q.discount?.name ?? '')}</span><span class="num">−${money(q.discountTotal)}</span></div>`);
  if (q.bonusUsed) rows.push(`<div class="sumrow disc"><span>Бонусами</span><span class="num">−${money(q.bonusUsed)}</span></div>`);
  if (q.deliveryFee) rows.push(`<div class="sumrow"><span>Доставка</span><span class="num">${money(q.deliveryFee)}</span></div>`);
  return rows.join('');
}

// «Оплатить»: alohida oyna — usul tanlash, chegirma, mijoz (bonus), elektron chek
function payDialog() {
  if ($('#payBtn').disabled) return;
  const o = state.openOrder;
  const extra = [];
  if (!o) {
    extra.push(`<button class="btn ${state.customer ? 'primary' : ''}" data-x="cust">${state.customer ? `👤 ${esc(state.customer.name || state.customer.phone)} · ${Math.floor(state.customer.bonus / 100)} б.` : '👤 Гость / бонусы'}</button>`);
    extra.push(`<button class="btn ${state.discount || state.promoCode ? 'primary' : ''}" data-x="disc">${state.discount ? `％ ${esc(state.discount.name)}` : state.promoCode ? `％ ${esc(state.promoCode)}` : '％ Скидка'}</button>`);
  }
  if (state.settings.receipt_send === '1') extra.push(`<button class="btn ${state.receiptContact ? 'primary' : ''}" data-x="rcpt">${state.receiptContact ? `🧾 ${esc(state.receiptContact)}` : '🧾 Эл. чек'}</button>`);
  const m = modal(`<h2>Оплата</h2>
    <div class="pm-rows">${o ? '' : sumRows()}</div>
    <div class="pm-sum"><div class="muted">К оплате</div><div class="num">${money(payTotal())}</div></div>
    ${extra.length ? `<div class="pm-extra">${extra.join('')}</div>` : ''}
    <div class="pm-methods">
      <button class="btn ok" data-m="cash">Наличные</button>
      <button class="btn primary" data-m="card">Карта</button>
      <button class="btn primary" data-m="sbp">QR (СБП)</button>
      <button class="btn" data-m="mixed">Смешанная</button>
    </div>
    <div class="actions"><button class="btn" data-close>Отмена</button></div>`);
  $$('[data-m]', m.el).forEach((b) => b.addEventListener('click', () => { m.close(); startPay(b.dataset.m); }));
  const FN = { cust: () => customerDialog(), disc: discountDialog, rcpt: receiptDialog };
  $$('[data-x]', m.el).forEach((b) => b.addEventListener('click', async () => {
    m.close();
    await FN[b.dataset.x]();
    // Oyna yopilgach (summa qayta hisoblangach) — yana oplata oynasi
    const wait = setInterval(() => {
      if (document.querySelector('.modal-back')) return;
      clearInterval(wait);
      setTimeout(payDialog, 450);
    }, 200);
  }));
}

function startPay(kind) {
  if (!state.openOrder && !readyForNew()) return;
  ({ cash: payCash, card: payCard, sbp: paySbp, mixed: payMixed })[kind]();
}

function payCash() {
  const total = payTotal();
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
    try { if (await submit({ method: 'cash', cashReceived: v })) m.close(); } catch (e) { toast(e.message, 'error'); }
  };
  $('#go', m.el).addEventListener('click', go);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  input.select();
}

async function payCard() {
  const total = payTotal();
  const manual = state.payConfig?.terminal.requiresConfirmation;
  if (!manual) {
    const m = modal(`<h2>Оплата картой</h2><div class="bigsum num">${money(total)}</div>
      <div class="center muted">Приложите карту к терминалу…</div>`);
    try { await submit({ method: 'card' }); } catch (e) { toast(e.message, 'error'); }
    m.close();
    return;
  }
  const m = modal(`<h2>Оплата картой</h2>
    <div class="center muted">Введите сумму на терминале и дождитесь одобрения</div>
    <div class="bigsum num">${money(total)}</div>
    <div class="actions"><button class="btn" data-close>Отмена</button>
    <button class="btn ok big" id="go">Оплата прошла</button></div>`);
  $('#go', m.el).addEventListener('click', async () => {
    try { if (await submit({ method: 'card', terminalConfirmed: true })) m.close(); } catch (e) { toast(e.message, 'error'); }
  });
}

// QR to'lovini kutish. Qaytaradi: to'lov id yoki null (bekor qilindi)
async function waitSbp(amount, title = 'Оплата по QR (СБП)') {
  let payment;
  try { payment = await api('POST', '/payments/sbp', { amount }); } catch (e) { toast(e.message, 'error'); return null; }
  return new Promise((resolve) => {
    let stopped = false;
    const m = modal(`<h2>${esc(title)}</h2>
      <div class="bigsum num">${money(amount)}</div>
      <div class="qr">${payment.qrSvg}</div>
      <div class="center muted">Покажите QR гостю. Ожидаем оплату…</div>
      <div class="actions"><button class="btn" data-close>Отмена</button></div>`,
    { onClose: () => {
      if (stopped) return;
      stopped = true;
      api('POST', `/payments/sbp/${encodeURIComponent(payment.id)}/cancel`).catch(() => {});
      resolve(null);
    } });
    (async () => {
      while (!stopped) {
        await new Promise((r) => setTimeout(r, 1500));
        if (stopped) return;
        try {
          const st = await api('GET', `/payments/sbp/${encodeURIComponent(payment.id)}`);
          if (st.status === 'paid') { stopped = true; m.close(); resolve(payment.id); }
          else if (st.status !== 'pending') { stopped = true; m.close(); toast('Оплата по QR отменена', 'error'); resolve(null); }
        } catch { /* tarmoq uzilishi — qayta urinamiz */ }
      }
    })();
  });
}

async function paySbp() {
  const id = await waitSbp(payTotal());
  if (!id) return;
  try { await submit({ method: 'sbp', sbpPaymentId: id }); } catch (e) { toast(e.message, 'error'); }
}

// Aralash to'lov: bir qismi naqd, bir qismi karta va/yoki QR
function payMixed() {
  const total = payTotal();
  const m = modal(`<h2>Смешанная оплата</h2>
    <div class="bigsum num">${money(total)}</div>
    <div class="grid3">
      <label class="field">Наличные, ₽<input class="input" id="mx-cash" inputmode="decimal"></label>
      <label class="field">Карта, ₽<input class="input" id="mx-card" inputmode="decimal"></label>
      <label class="field">QR (СБП), ₽<input class="input" id="mx-sbp" inputmode="decimal"></label>
    </div>
    <label class="field" style="margin-top:8px">Получено наличными (для сдачи), ₽<input class="input" id="mx-rcv" inputmode="decimal"></label>
    <div class="change num" id="mx-left"></div>
    <div class="actions"><button class="btn" data-close>Отмена</button><button class="btn ok big" id="mx-go">Оплатить</button></div>`, { wide: true });
  const val = (id) => { const v = toKopecks($(id, m.el).value || 0); return Number.isInteger(v) && v > 0 ? v : 0; };
  const upd = () => {
    const left = total - val('#mx-cash') - val('#mx-card') - val('#mx-sbp');
    $('#mx-left', m.el).textContent = left === 0 ? 'Сумма сходится ✓' : left > 0 ? `Осталось: ${money(left)}` : `Лишнее: ${money(-left)}`;
  };
  // Bitta maydon to'ldirilsa — qolgani keyingi bo'sh maydonga
  $$('input', m.el).forEach((i) => i.addEventListener('input', upd));
  $('#mx-cash', m.el).addEventListener('change', () => {
    if (!$('#mx-card', m.el).value && !$('#mx-sbp', m.el).value) $('#mx-card', m.el).value = rubles(Math.max(0, total - val('#mx-cash')));
    upd();
  });
  upd();
  $('#mx-go', m.el).addEventListener('click', async () => {
    const parts = [['cash', val('#mx-cash')], ['card', val('#mx-card')], ['sbp', val('#mx-sbp')]].filter(([, v]) => v > 0);
    if (parts.reduce((a, [, v]) => a + v, 0) !== total) return toast('Сумма частей не равна сумме заказа', 'error');
    const payments = [];
    for (const [method, amount] of parts) {
      if (method === 'cash') {
        const rcv = val('#mx-rcv') || amount;
        if (rcv < amount) return toast('Получено наличными меньше, чем часть наличными', 'error');
        payments.push({ method, amount, cashReceived: rcv });
      } else if (method === 'card') {
        if (state.payConfig?.terminal.requiresConfirmation && !(await confirmBox(`Проведите ${money(amount)} на терминале. Оплата прошла?`, { ok: 'Да, прошла' }))) return;
        payments.push({ method, amount, terminalConfirmed: true });
      } else {
        const id = await waitSbp(amount, 'Часть оплаты по QR');
        if (!id) return;
        payments.push({ method, amount, sbpPaymentId: id });
      }
    }
    try { if (await submit(payments)) m.close(); } catch (e) { toast(e.message, 'error'); }
  });
}

// ---------- Smena buyurtmalari (chek, qaytarish) ----------
async function showOrders() {
  let orders;
  try { orders = await api('GET', '/orders'); } catch (e) { return toast(e.message, 'error'); }
  const m = modal(`<h2>Заказы текущей смены</h2>
    ${orders.length ? `<table class="table"><thead><tr><th>№</th><th>Время</th><th>Состав</th><th>Оплата</th><th class="r">Сумма</th><th>Статус</th><th></th></tr></thead><tbody>
    ${orders.map((o) => `<tr>
      <td><b>${o.number}</b>${o.source !== 'pos' ? ` <span class="pill ${o.source === 'yandex' ? 'yandex' : 'site'}">${esc(SOURCE[o.source])}</span>` : ''}<div class="small-muted">${esc(ORDER_TYPE[o.orderType])}</div></td>
      <td>${time(o.createdAt)}</td>
      <td>${o.items.map((i) => `${esc(i.name)} × ${i.qty}`).join('<br>')}</td>
      <td>${o.paymentStatus === 'unpaid' ? '<span class="pill warn">Не оплачен</span>' : esc(METHOD[o.paymentMethod] ?? '')}</td>
      <td class="r num">${money(o.total)}</td>
      <td>${o.paymentStatus === 'refunded' ? `<span class="pill danger">Возврат</span><div class="small-muted">${esc(o.refundReason ?? '')}</div>`
        : o.status === 'cancelled' ? `<span class="pill danger">Отменён</span><div class="small-muted">${esc(o.cancelReason ?? '')}</div>` : esc(STATUS[o.status])}</td>
      <td>${o.source === 'yandex' && o.extStatus === 'NEW' && o.status !== 'cancelled' ? `<button class="btn small primary" data-accept="${o.id}">Принять</button>` : ''}
        ${o.paymentStatus === 'paid' && o.source !== 'yandex' ? `
        ${o.fiscal?.ok ? '' : `<button class="btn small" data-retry="${o.id}">Чек</button>`}
        <button class="btn small danger" data-refund="${o.id}">Возврат</button>` : ''}</td>
    </tr>`).join('')}</tbody></table>` : '<div class="empty">Заказов пока нет</div>'}
    <div class="actions"><button class="btn primary" data-close>Закрыть</button></div>`, { wide: true });
  $$('[data-accept]', m.el).forEach((b) => b.addEventListener('click', async () => {
    try { await api('POST', `/orders/${b.dataset.accept}/accept-external`); toast('Заказ принят — Яндекс уведомлён', 'ok'); m.close(); showOrders(); } catch (e) { toast(e.message, 'error'); }
  }));
  $$('[data-retry]', m.el).forEach((b) => b.addEventListener('click', async () => {
    try {
      const r = await api('POST', `/orders/${b.dataset.retry}/fiscal-retry`);
      toast(r.fiscal.ok ? 'Чек напечатан' : `Ошибка: ${r.fiscal.error}`, r.fiscal.ok ? 'ok' : 'error');
      m.close();
    } catch (e) { toast(e.message, 'error'); }
  }));
  $$('[data-refund]', m.el).forEach((b) => b.addEventListener('click', async () => {
    const o = orders.find((x) => x.id === Number(b.dataset.refund));
    const reason = await promptText(`Возврат заказа №${o.number} на ${money(o.total)}?`, { label: 'Причина возврата', options: ['Гость недоволен', 'Ошибка кассира', 'Блюдо не приготовлено'] });
    if (!reason) return;
    const needsCard = o.payments.some((p) => p.method === 'card') && state.payConfig?.terminal.requiresConfirmation;
    if (needsCard && !(await confirmBox('Проведите возврат на терминале. Возврат на карту прошёл?', { ok: 'Да' }))) return;
    try {
      const r = await api('POST', `/orders/${o.id}/refund`, { reason, terminalConfirmed: true });
      toast(`Возврат проведён${r.fiscal?.ok ? ', чек возврата напечатан' : ''}`, 'ok');
      m.close();
      loadShift();
    } catch (e) { toast(e.message, 'error'); }
  }));
}

// Yandex buyurtmasi qo'lda qabul qilinadigan rejimda
const askedAccept = new Set();
function askAcceptYandex(o) {
  if (askedAccept.has(o.id)) return;
  askedAccept.add(o.id);
  const m = modal(`<h2>Новый заказ Яндекс Еды №${o.number}</h2>
    <div>${o.items.map((i) => `${esc(i.name)} × ${i.qty}`).join('<br>')}</div>
    <div class="bigsum num" style="margin-top:8px">${money(o.total)}</div>
    <div class="actions"><button class="btn" data-close>Позже</button><button class="btn primary big" id="acc">Принять заказ</button></div>`);
  $('#acc', m.el).addEventListener('click', async () => {
    try { await api('POST', `/orders/${o.id}/accept-external`); toast('Заказ принят', 'ok'); m.close(); } catch (e) { toast(e.message, 'error'); }
  });
}

// ---------- Stop-list ----------
async function stopListDialog() {
  const m = modal(`<h2>Стоп-лист</h2><div class="muted" style="margin-bottom:10px">Отметьте блюда, которые закончились. Их нельзя будет продать, пока не снимете отметку.</div>
    <input class="input" id="sq" placeholder="Поиск" style="width:100%;margin-bottom:8px"><div id="sl"></div>
    <div class="actions"><button class="btn primary" data-close>Готово</button></div>`, { wide: true });
  const draw = () => {
    const q = $('#sq', m.el).value.trim().toLowerCase();
    $('#sl', m.el).innerHTML = state.menu.products.filter((p) => !q || p.name.toLowerCase().includes(q)).map((p) => `<div class="list-row">
      <span>${esc(p.name)} ${p.stop ? '<span class="pill danger">СТОП</span>' : ''}</span>
      <button class="btn small ${p.stop ? 'ok' : 'danger'}" data-s="${p.id}">${p.stop ? 'Вернуть в продажу' : 'В стоп'}</button></div>`).join('');
    $$('[data-s]', m.el).forEach((b) => b.addEventListener('click', async () => {
      const p = productById(Number(b.dataset.s));
      try {
        const next = await api('PATCH', `/products/${p.id}/stop`, { stop: !p.stop });
        p.stop = next.stop;
        draw();
        renderGrid();
      } catch (e) { toast(e.message, 'error'); }
    }));
  };
  $('#sq', m.el).addEventListener('input', draw);
  draw();
}

// ---------- Yetkazib berish ----------
async function deliveryDialog() {
  let list; let couriers;
  try { [list, couriers] = await Promise.all([api('GET', '/delivery'), api('GET', '/couriers')]); } catch (e) { return toast(e.message, 'error'); }
  const m = modal(`<h2>Доставка</h2>
    ${list.length ? `<table class="table"><thead><tr><th>№</th><th>Адрес / гость</th><th class="r">Сумма</th><th>Курьер</th><th>Статус</th><th></th></tr></thead><tbody>
    ${list.map((o) => `<tr>
      <td><b>${o.number}</b> ${o.source !== 'pos' ? `<span class="pill site">${esc(SOURCE[o.source])}</span>` : ''}<div class="small-muted">${time(o.createdAt)} · ${esc(STATUS[o.status])}</div></td>
      <td>${esc(o.deliveryAddress ?? '')}<div class="small-muted">${esc(o.clientName ?? '')} ${esc(o.clientPhone ?? '')}</div></td>
      <td class="r num">${money(o.total)}<div class="small-muted">${o.paymentStatus === 'paid' ? 'оплачен' : 'не оплачен'}</div></td>
      <td><select class="input" data-cour="${o.id}"><option value="">—</option>${couriers.map((c) => `<option value="${c.id}" ${c.id === o.courierId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></td>
      <td><select class="input" data-st="${o.id}">${Object.entries(DELIVERY).map(([k, v]) => `<option value="${k}" ${k === o.deliveryStatus ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
      <td>${o.paymentStatus === 'unpaid' ? `<button class="btn small primary" data-pay="${o.id}">Оплата</button>` : ''}</td>
    </tr>`).join('')}</tbody></table>` : '<div class="empty">Доставок нет</div>'}
    ${couriers.length ? '' : '<div class="muted" style="margin-top:8px">Курьеров нет: добавьте сотрудника с ролью «Курьер» в админ-панели.</div>'}
    <div class="actions"><button class="btn primary" data-close>Закрыть</button></div>`, { wide: true });
  const save = async (id, patch) => {
    try { await api('PATCH', `/delivery/${id}`, patch); toast('Сохранено', 'ok'); } catch (e) { toast(e.message, 'error'); }
  };
  $$('[data-cour]', m.el).forEach((s) => s.addEventListener('change', () => save(s.dataset.cour, { courierId: s.value ? Number(s.value) : null })));
  $$('[data-st]', m.el).forEach((s) => s.addEventListener('change', () => save(s.dataset.st, { status: s.value })));
  $$('[data-pay]', m.el).forEach((b) => b.addEventListener('click', () => { m.close(); loadOpenOrder(Number(b.dataset.pay)); }));
}

async function clockDialog() {
  const pin = await askPin('Пришёл / Ушёл', 'Введите свой PIN — отметим начало или конец рабочего времени');
  if (!pin) return;
  try {
    const r = await api('POST', '/timeclock/punch', { pin });
    toast(r.onShift ? `${r.name}: начало смены отмечено` : `${r.name}: ушёл, отработано ${Math.floor(r.minutes / 60)} ч ${r.minutes % 60} мин`, 'ok');
  } catch (e) { toast(e.message, 'error'); }
}

// ---------- Shtrix-kod skaneri: tez yoziladigan belgilar + Enter ----------
function setupScanner() {
  let buf = '';
  let last = 0;
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && t.id !== 'search') || document.querySelector('.modal-back')) return;
    const nowT = Date.now();
    if (nowT - last > 60) buf = '';
    last = nowT;
    if (e.key === 'Enter') {
      if (looksLikeMark(buf)) { e.preventDefault(); addByMark(buf); $('#search').value = ''; state.search = ''; renderGrid(); buf = ''; return; }
      if (buf.length >= 4) {
        const p = state.menu.products.find((x) => x.barcode === buf);
        if (p) { e.preventDefault(); addProduct(p); $('#search').value = ''; state.search = ''; renderGrid(); }
      }
      buf = '';
    } else if (e.key.length === 1) buf += e.key;
    else if (e.key === 'Unidentified' || e.key === 'F8') buf += '\x1d'; // GS ajratgich
  });
}

async function reloadMenu() {
  state.menu = await api('GET', '/menu');
  state.cart = state.cart.filter((l) => productById(l.productId));
  if (state.cat !== null && !state.menu.categories.some((c) => c.id === state.cat)) state.cat = null;
  renderCats();
  renderGrid();
  cartChanged();
}

// Test rejimi ogohlantirishi: kassa/terminal/SBP haqiqiy qurilmaga ulanmagan bo'lsa — qizil chiziq.
// Aks holda kassir chek chiqmayotganini (yoki kartadan pul yechilmayotganini) bilmay sotishi mumkin.
function renderTestBar(cfg) {
  const bar = $('#testBar');
  if (window.__DEMO_SESSION__ !== undefined) return; // demo — doim test rejimi
  const off = [];
  if (cfg?.fiscal?.driver === 'mock') off.push('чеки не печатаются и не уходят в налоговую');
  if (cfg?.terminal?.driver === 'mock') off.push('оплата картой не настоящая');
  if (cfg?.sbp?.driver === 'mock') off.push('оплата по QR не настоящая');
  if (!off.length) { bar.classList.add('hidden'); return; }
  bar.innerHTML = `<span>⚠️ <b>ТЕСТОВЫЙ РЕЖИМ:</b> ${off.join('; ')}.</span>`
    + (state.user?.role === 'admin' ? '<a href="/admin#settings">Подключить в настройках →</a>' : '<span style="margin-left:auto">Сообщите администратору</span>');
  bar.classList.remove('hidden');
}

// ---------- Ishga tushirish ----------
async function init() {
  state.user = await requireLogin(['cashier']);
  $('#userName').textContent = state.user.name;
  // Demoda admin paneli alohida sessiya bilan ochiladi, shuning uchun u yerda ham ko'rinadi
  if (state.user.role === 'admin' || window.__DEMO_SESSION__ !== undefined) {
    $('#adminLink').classList.remove('hidden');
    $('#ownerLink').classList.remove('hidden');
  }

  const [settings, menu, payConfig] = await Promise.all([
    api('GET', '/settings'), api('GET', '/menu'), api('GET', '/payments/config'),
  ]);
  state.settings = settings;
  document.title = `Касса — ${settings.company_name} · Kassapro`;
  state.menu = menu;
  state.payConfig = payConfig;
  renderTestBar(payConfig);
  renderCats();
  renderGrid();
  await loadShift();
  refreshOpenCount();

  // O'ng burchakdagi ☰: alohida "Bosh menyu" ekrani
  const mainMenu = $('#mainMenu');
  const closeMenu = () => mainMenu.classList.add('hidden');
  $('#menuBtn').addEventListener('click', () => {
    mainMenu.classList.remove('hidden');
    renderMenuInfo();
    loadShift().then(renderMenuInfo).catch(() => {});
  });
  $('#menuClose').addEventListener('click', closeMenu);
  $$('.mm-tile', mainMenu).forEach((t) => t.addEventListener('click', closeMenu));
  $('#tablesClose').addEventListener('click', () => {
    $('#tablesView').classList.add('hidden');
    if (state.orderType === 'hall' && !state.table && !state.openOrder) setType('takeaway');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.querySelector('.modal-back')) { closeMenu(); $('#tablesView').classList.add('hidden'); }
  });

  $('#menuEditBtn').addEventListener('click', () => openMenuEditor({ user: state.user, onChange: reloadMenu }));
  $('#clearBtn').addEventListener('click', resetOrder);
  $('#logoutBtn').addEventListener('click', logout);
  $('#ordersBtn').addEventListener('click', showOrders);
  $('#tablesTile').addEventListener('click', openTables);
  $('#deliveryTile').addEventListener('click', deliveryDialog);
  $('#cashOpBtn').addEventListener('click', cashOpDialog);
  $('#stopBtn').addEventListener('click', stopListDialog);
  $('#custTile').addEventListener('click', () => customerDialog({ pick: false }));
  $('#clockBtn').addEventListener('click', clockDialog);
  $('#xBtn').addEventListener('click', xReport);
  $('#shiftBtn').addEventListener('click', () => (state.shift ? closeShift() : openShiftDialog()));
  $('#openShiftBig').addEventListener('click', openShiftDialog);
  $('#openOrdersBtn').addEventListener('click', showOpenOrders);
  $('#tableBtn').addEventListener('click', openTables);
  $('#delivBtn').addEventListener('click', deliveryForm);
  $$('#typeSeg button').forEach((b) => b.addEventListener('click', () => {
    if (state.openOrder) return toast('Тип открытого заказа не меняется', 'error');
    setType(b.dataset.type);
  }));
  $('#payBtn').addEventListener('click', payDialog);
  $('#search').addEventListener('input', (e) => { state.search = e.target.value; renderGrid(); });
  $('#search').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const v = e.target.value.trim();
    if (looksLikeMark(v)) { addByMark(v); e.target.value = ''; state.search = ''; renderGrid(); return; }
    const p = state.menu.products.find((x) => x.barcode === v) ?? state.menu.products.filter((x) => x.name.toLowerCase().includes(v.toLowerCase()))[0];
    if (p && v) { addProduct(p); e.target.value = ''; state.search = ''; renderGrid(); }
  });
  setupScanner();

  listen({
    order(o) {
      refreshOpenCount();
      if (o.status === 'new' && o.source !== 'pos' && Date.now() - new Date(o.createdAt.replace(' ', 'T')).getTime() < 15000) {
        beep();
        toast(`Новый заказ ${SOURCE[o.source]} №${o.number} · ${money(o.total)}`, o.source === 'yandex' ? 'yandex' : 'ok');
        if (o.source === 'yandex' && o.extStatus === 'NEW') askAcceptYandex(o);
      }
      if (state.openOrder?.id === o.id && !state.busy) {
        if (o.paymentStatus !== 'unpaid' || o.status === 'cancelled') resetOrder();
        else { state.openOrder = o; renderCart(); }
      }
    },
    ready: (r) => toast(`Заказ №${r.number} готов`, 'ok'),
    menu: () => reloadMenu().catch(() => {}),
    'stock-low': (list) => toast(`Заканчивается на складе: ${list.map((i) => i.name).join(', ')}`, 'error'),
    shift: () => loadShift(),
  });
  setInterval(() => loadShift().catch(() => {}), 60000);
  cartChanged();
}

init().catch((e) => toast(e.message, 'error'));
