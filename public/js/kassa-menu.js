// Kassadan menyuni boshqarish: kategoriya va taom qo'shish, narxni o'zgartirish, sotuvdan olish.
// Menyuni o'zgartirish administrator huquqini talab qiladi: kassir bo'lsa, administrator PIN-kodi so'raladi.
import { api, money, toKopecks, rubles, esc, $, $$, toast, modal, confirmBox } from '/js/common.js';

const VAT = { none: 'Без НДС', vat0: '0%', vat5: '5%', vat7: '7%', vat10: '10%', vat20: '20%', vat22: '22%' };

// Administrator PIN-kodini so'rash. Qaytaradi: administrator tokeni yoki null.
function askAdminPin() {
  return new Promise((resolve) => {
    let done = false;
    const m = modal(`<h2>Нужны права администратора</h2>
      <div class="muted" style="margin-bottom:12px">Изменять меню может только администратор. Введите его PIN-код.</div>
      <label class="field">PIN администратора<input class="input" id="pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off"></label>
      <div class="actions"><button class="btn" data-close>Отмена</button><button class="btn primary" id="ok">Войти</button></div>`,
    { onClose: () => { if (!done) resolve(null); } });
    const go = async () => {
      try {
        const { token, perms } = await api('POST', '/auth/login', { pin: $('#pin', m.el).value });
        if (!perms?.includes('menu_edit')) {
          await api('POST', '/auth/logout', undefined, { token }).catch(() => {});
          return toast('Это не PIN администратора', 'error');
        }
        done = true;
        m.close();
        resolve(token);
      } catch (e) { toast(e.message, 'error'); }
    };
    $('#ok', m.el).addEventListener('click', go);
    $('#pin', m.el).addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
}

/**
 * Menyu boshqaruvi ekranini ochish.
 * @param {object} o
 * @param {object} o.user     joriy xodim
 * @param {Function} o.onChange  menyu o'zgarganda (kassa menyusini yangilash uchun)
 */
export async function openMenuEditor({ user, onChange }) {
  let token = null;
  let ownToken = false;
  if (!user.perms?.includes('menu_edit')) {
    token = await askAdminPin();
    if (!token) return;
    ownToken = true;
  }
  const call = (method, path, body) => api(method, path, body, token ? { token } : {});

  const root = document.createElement('div');
  root.className = 'main-menu menu-editor';
  root.innerHTML = `
    <div class="topbar">
      <span class="brand">Kassa<span class="pro">pro</span></span>
      <h2 style="font-size:18px;margin-left:8px">Меню: категории и блюда</h2>
      <span class="spacer"></span>
      <button class="btn big" data-back>← Готово</button>
    </div>
    <div class="me-body">
      <aside class="me-cats">
        <button class="btn primary" data-add-cat>+ Категория</button>
        <div class="me-cat-list"></div>
      </aside>
      <section class="me-products">
        <div class="me-head"><h3 class="me-title"></h3><button class="btn primary big" data-add-prod>+ Блюдо</button></div>
        <div class="me-grid"></div>
      </section>
    </div>`;
  document.body.append(root);

  let data = { categories: [], products: [] };
  let current = null; // tanlangan kategoriya id (null = kategoriyasiz)

  async function close() {
    document.removeEventListener('keydown', onKey);
    root.remove();
    if (ownToken) await api('POST', '/auth/logout', undefined, { token }).catch(() => {});
  }
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal-back')) close(); };
  document.addEventListener('keydown', onKey);
  $('[data-back]', root).addEventListener('click', close);

  async function reload() {
    data = await call('GET', '/menu?all=1');
    if (current !== null && !data.categories.some((c) => c.id === current)) current = data.categories[0]?.id ?? null;
    if (current === null && data.categories.length && !data.products.some((p) => p.categoryId === null)) current = data.categories[0].id;
    render();
  }

  async function changed() {
    await reload();
    onChange?.();
  }

  function render() {
    const uncategorized = data.products.filter((p) => p.categoryId === null);
    const cats = [...data.categories.map((c) => ({ ...c, count: data.products.filter((p) => p.categoryId === c.id).length }))];
    if (uncategorized.length) cats.push({ id: null, name: 'Без категории', count: uncategorized.length, active: true, virtual: true });

    $('.me-cat-list', root).innerHTML = cats.map((c) => `
      <div class="me-cat ${c.id === current ? 'on' : ''}" data-cat="${c.id ?? ''}">
        <span>${esc(c.name)} <span class="muted">(${c.count})</span>${c.active ? '' : ' <span class="pill">скрыта</span>'}</span>
        ${c.virtual ? '' : `<button class="btn small" data-edit-cat="${c.id}">✎</button>`}
      </div>`).join('') || '<div class="muted" style="padding:10px">Категорий пока нет</div>';

    const cat = data.categories.find((c) => c.id === current);
    $('.me-title', root).textContent = cat ? cat.name : 'Без категории';
    const list = data.products.filter((p) => p.categoryId === current);
    $('.me-grid', root).innerHTML = list.map((p) => `
      <button class="me-prod ${p.active ? '' : 'off'}" data-prod="${p.id}">
        <b>${esc(p.name)}</b>
        <span class="num">${money(p.price)}</span>
        ${p.active ? '' : '<span class="pill">снято с продажи</span>'}
      </button>`).join('') || '<div class="muted">В этой категории пока нет блюд. Нажмите «+ Блюдо».</div>';

    $$('[data-cat]', root).forEach((el) => el.addEventListener('click', (e) => {
      if (e.target.closest('[data-edit-cat]')) return;
      current = el.dataset.cat ? Number(el.dataset.cat) : null;
      render();
    }));
    $$('[data-edit-cat]', root).forEach((b) => b.addEventListener('click', () => catForm(data.categories.find((c) => c.id === Number(b.dataset.editCat)))));
    $$('[data-prod]', root).forEach((b) => b.addEventListener('click', () => prodForm(data.products.find((p) => p.id === Number(b.dataset.prod)))));
  }

  function catForm(c) {
    const m = modal(`<h2>${c ? 'Категория' : 'Новая категория'}</h2>
      <div class="row">
        <label class="field" style="flex:1">Название<input class="input" id="n" value="${esc(c?.name ?? '')}" maxlength="60" placeholder="Например: Шаверма"></label>
        <label class="field" style="width:100px">Порядок<input class="input" id="s" type="number" value="${c?.sort ?? data.categories.length + 1}"></label>
      </div>
      ${c ? `<label style="display:block;margin-top:12px"><input type="checkbox" id="a" ${c.active ? 'checked' : ''}> Показывать на кассе</label>` : ''}
      <div class="actions">${c ? '<button class="btn danger" id="del" style="margin-right:auto">Удалить</button>' : ''}
        <button class="btn" data-close>Отмена</button><button class="btn primary" id="save">Сохранить</button></div>`);
    const save = async () => {
      const body = { name: $('#n', m.el).value, sort: $('#s', m.el).value };
      if (c) body.active = $('#a', m.el).checked;
      try {
        const saved = await (c ? call('PATCH', `/categories/${c.id}`, body) : call('POST', '/categories', body));
        m.close();
        current = saved.id;
        toast(c ? 'Категория сохранена' : 'Категория добавлена', 'ok');
        await changed();
      } catch (e) { toast(e.message, 'error'); }
    };
    $('#save', m.el).addEventListener('click', save);
    $('#n', m.el).addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    $('#del', m.el)?.addEventListener('click', async () => {
      try {
        await call('DELETE', `/categories/${c.id}`);
        m.close();
        toast('Категория удалена', 'ok');
        await changed();
      } catch (e) { toast(e.message, 'error'); }
    });
  }

  function prodForm(p) {
    const m = modal(`<h2>${p ? 'Блюдо' : 'Новое блюдо'}</h2>
      <div style="display:grid;gap:12px">
        <label class="field">Название<input class="input" id="n" value="${esc(p?.name ?? '')}" maxlength="120" placeholder="Например: Шаверма классика"></label>
        <div class="row">
          <label class="field" style="flex:1">Цена (₽)<input class="input" id="pr" inputmode="decimal" value="${p ? rubles(p.price) : ''}" placeholder="0"></label>
          <label class="field" style="flex:1">Категория<select class="input" id="c"><option value="">Без категории</option>
            ${data.categories.map((c) => `<option value="${c.id}" ${(p ? p.categoryId : current) === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        </div>
        <label class="field">НДС<select class="input" id="v">${Object.entries(VAT).map(([k, v]) => `<option value="${k}" ${(p?.vat ?? 'none') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        ${p ? `<label><input type="checkbox" id="a" ${p.active ? 'checked' : ''}> В продаже (видно на кассе)</label>` : ''}
      </div>
      <div class="actions">${p ? '<button class="btn danger" id="del" style="margin-right:auto">Удалить</button>' : ''}
        <button class="btn" data-close>Отмена</button><button class="btn primary" id="save">Сохранить</button></div>`);
    const save = async () => {
      const price = toKopecks($('#pr', m.el).value);
      if (!Number.isInteger(price) || price < 0) return toast('Введите цену', 'error');
      const body = {
        name: $('#n', m.el).value, price, vat: $('#v', m.el).value,
        categoryId: $('#c', m.el).value ? Number($('#c', m.el).value) : null,
      };
      if (p) body.active = $('#a', m.el).checked;
      try {
        const saved = await (p ? call('PATCH', `/products/${p.id}`, body) : call('POST', '/products', body));
        m.close();
        current = saved.categoryId;
        toast(p ? 'Блюдо сохранено' : 'Блюдо добавлено', 'ok');
        await changed();
      } catch (e) { toast(e.message, 'error'); }
    };
    $('#save', m.el).addEventListener('click', save);
    $('#pr', m.el).addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    $('#del', m.el)?.addEventListener('click', async () => {
      if (!(await confirmBox(`Удалить «${p.name}»? Можно просто снять с продажи.`, { ok: 'Удалить', danger: true }))) return;
      try {
        await call('DELETE', `/products/${p.id}`);
        m.close();
        toast('Блюдо удалено', 'ok');
        await changed();
      } catch (e) { toast(e.message, 'error'); }
    });
  }

  $('[data-add-cat]', root).addEventListener('click', () => catForm(null));
  $('[data-add-prod]', root).addEventListener('click', () => prodForm(null));

  try { await reload(); } catch (e) { toast(e.message, 'error'); close(); }
}
