// Admin: Yandex Eda ulanishi, uskunalarni tekshirish, kassa hujjatlari (chek korreksiyasi).
import { api, money, toKopecks, esc, $, toast, modal, confirmBox, dateTime, todayStr } from '/js/common.js';

const okPill = (ok, yes = 'Готово', no = 'Нет') => (ok ? `<span class="pill ok">${yes}</span>` : `<span class="pill danger">${no}</span>`);

// ===================== Yandex Eda =====================
export async function pageYandex(main) {
  const [y, s] = await Promise.all([api('GET', '/integrations/yandex'), api('GET', '/settings')]);
  const base = s.public_url ? `${s.public_url.replace(/\/$/, '')}/api/yandex-eda` : '';
  const opt = (name, list) => Object.entries(list).map(([k, v]) => `<option value="${k}" ${s[name] === k ? 'selected' : ''}>${v}</option>`).join('');
  main.innerHTML = `<h1>Яндекс Еда</h1>
    <div class="card section" style="max-width:760px;display:grid;gap:12px">
      <h3>1. Данные для Яндекса</h3>
      <div class="muted">Яндекс сам присылает заказы в Kassapro и забирает меню (протокол «POS-интеграция»). Передайте менеджеру Яндекса эти данные:</div>
      <table class="table"><tbody>
        <tr><td>Адрес API (Base URL)</td><td>${base ? `<code>${esc(base)}</code>` : '<span class="neg">Сначала укажите публичный адрес в «Настройках»</span>'}</td></tr>
        <tr><td>client_id</td><td>${y.clientId ? `<code>${esc(y.clientId)}</code>` : '<span class="muted">не создан</span>'}</td></tr>
        <tr><td>client_secret</td><td>${y.configured ? '<span class="muted">показывается один раз при создании</span>' : '<span class="muted">не создан</span>'}</td></tr>
        <tr><td>ID ресторана</td><td><code>${esc(y.restaurantId)}</code></td></tr>
      </tbody></table>
      <div><button class="btn primary" id="gen">${y.configured ? 'Создать новые ключи (старые перестанут работать)' : 'Создать ключи для Яндекса'}</button></div>

      <h3>2. Заведение</h3>
      <div class="row">
        <label class="field" style="flex:1">ID ресторана<input class="input" id="yandex_restaurant_id" value="${esc(s.yandex_restaurant_id)}" maxlength="40"></label>
        <label class="field" style="flex:1">Часы работы для Яндекса<input class="input" id="yandex_schedule" value="${esc(s.yandex_schedule)}" placeholder="10:00-23:00"></label>
      </div>
      <label class="field">Адрес заведения<input class="input" id="yandex_address" value="${esc(s.yandex_address)}" maxlength="200"></label>
      <label class="field">Новые заказы<select class="input" id="yandex_auto_accept">${opt('yandex_auto_accept', { 1: 'Принимать автоматически (сразу на кухню)', 0: 'Кассир нажимает «Принять»' })}</select></label>
      <div><button class="btn primary" id="save">Сохранить</button> <button class="btn" id="test">Тестовый заказ Яндекса</button></div>

      <h3>3. Меню для Яндекса</h3>
      ${y.noMeasure.length ? `<div class="neg">У этих блюд не указан вес/объём — Яндекс его требует (раздел «Меню»): ${y.noMeasure.map((p) => esc(p.name)).join(', ')}</div>` : '<div>Вес/объём указан у всех блюд ✓</div>'}
      <div class="muted">Цены, стоп-лист и модификаторы Яндекс берёт из Kassapro автоматически. Фото блюд — загрузите в «Меню».</div>
    </div>
    <div class="section">
      <h3>Журнал обмена с Яндексом</h3>
      <table class="table"><thead><tr><th>Время</th><th>Запрос</th><th>Ответ</th><th></th></tr></thead><tbody>
      ${y.journal.map((j) => `<tr><td>${dateTime(j.at)}</td><td><code>${esc(j.method)} ${esc(j.path)}</code></td>
        <td>${j.status < 300 ? `<span class="pill ok">${j.status}</span>` : `<span class="pill danger">${j.status}</span>`}</td>
        <td class="r"><button class="btn small" data-j="${j.id}">Подробно</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Яндекс ещё не обращался</td></tr>'}
      </tbody></table>
    </div>`;
  $('#gen').addEventListener('click', async () => {
    if (y.configured && !(await confirmBox('Создать новые ключи? Старые перестанут работать — их нужно будет заменить у Яндекса.', { ok: 'Создать' }))) return;
    const r = await api('POST', '/integrations/yandex/credentials');
    const m = modal(`<h2>Ключи для Яндекс Еды</h2>
      <div class="muted" style="margin-bottom:10px">Сохраните секрет сейчас — повторно он не показывается.</div>
      <table class="table"><tbody><tr><td>client_id</td><td><code>${esc(r.clientId)}</code></td></tr>
      <tr><td>client_secret</td><td><code style="word-break:break-all">${esc(r.clientSecret)}</code></td></tr>
      ${base ? `<tr><td>Base URL</td><td><code>${esc(base)}</code></td></tr>` : ''}</tbody></table>
      <div class="actions"><button class="btn" id="copy">Копировать</button><button class="btn primary" data-close>Готово</button></div>`, { onClose: () => pageYandex(main) });
    $('#copy', m.el).addEventListener('click', () => navigator.clipboard?.writeText(`client_id: ${r.clientId}\nclient_secret: ${r.clientSecret}${base ? `\nBase URL: ${base}` : ''}`).then(() => toast('Скопировано')));
  });
  $('#save').addEventListener('click', async () => {
    const body = Object.fromEntries(['yandex_restaurant_id', 'yandex_schedule', 'yandex_address', 'yandex_auto_accept'].map((k) => [k, $(`#${k}`).value]));
    try { await api('PATCH', '/settings', body); toast('Сохранено'); pageYandex(main); } catch (e) { toast(e.message, 'error'); }
  });
  $('#test').addEventListener('click', async () => {
    try { const o = await api('POST', '/integrations/yandex/test-order'); toast(`Тестовый заказ Яндекс №${o.number} создан`); pageYandex(main); } catch (e) { toast(e.message, 'error'); }
  });
  main.querySelectorAll('[data-j]').forEach((b) => b.addEventListener('click', () => {
    const j = y.journal.find((x) => x.id === Number(b.dataset.j));
    const pretty = (t) => { try { return JSON.stringify(JSON.parse(t), null, 2); } catch { return t ?? ''; } };
    modal(`<h2>${esc(j.method)} ${esc(j.path)}</h2>
      <div class="muted">Запрос</div><pre style="max-height:220px;overflow:auto;background:#f6f7f9;padding:8px;font-size:12px">${esc(pretty(j.request))}</pre>
      <div class="muted">Ответ (${j.status})</div><pre style="max-height:220px;overflow:auto;background:#f6f7f9;padding:8px;font-size:12px">${esc(pretty(j.response))}</pre>
      <div class="actions"><button class="btn primary" data-close>Закрыть</button></div>`);
  }));
}

// ===================== Uskunalarni tekshirish =====================
const DRV = {
  mock: 'тестовый режим', atol: 'АТОЛ', manual: 'отдельный терминал', sber_upos: 'Сбербанк UPOS', tbank: 'Т-Банк',
  escpos: 'сетевой принтер', none: 'не выбран',
};
export async function pageDevices(main) {
  main.innerHTML = '<h1>Проверка оборудования</h1><div class="muted">Проверяем…</div>';
  const c = await api('GET', '/devices/check');
  const row = (name, ok, info, hint = '') => `<tr><td><b>${name}</b><div class="muted">${info}</div></td><td>${ok}</td><td class="muted">${hint}</td></tr>`;
  const mock = (d) => d === 'mock';
  const f = c.fiscal;
  main.innerHTML = `<h1>Проверка оборудования</h1>
    ${c.adminPinDefault ? '<div class="card neg" style="margin-bottom:12px">У администратора стандартный PIN 1234 — смените его в «Сотрудниках».</div>' : ''}
    <table class="table"><thead><tr><th>Устройство</th><th>Состояние</th><th>Что сделать</th></tr></thead><tbody>
      ${row('Касса (фискальный регистратор)', mock(f.driver) ? '<span class="pill">тест</span>' : okPill(f.ok, 'На связи', 'Нет связи'),
    `${DRV[f.driver] ?? f.driver}${f.shift ? ` · смена ${f.shift.state === 'opened' ? 'открыта' : f.shift.state === 'expired' ? '<b class="neg">истекла (24 ч)</b>' : 'закрыта'}` : ''}${f.fnWarnings ? ` · <span class="neg">${esc(JSON.stringify(f.fnWarnings))}</span>` : ''}${f.error ? ` · ${esc(f.error)}` : ''}`,
    mock(f.driver) ? 'Подключите АТОЛ и выберите его в «Настройках»' : (f.ok ? '' : 'Проверьте, что запущен ATOL Web Server и касса включена'))}
      ${row('Банковский терминал', mock(c.terminal.driver) ? '<span class="pill">тест</span>' : okPill(c.terminal.ok), DRV[c.terminal.driver] ?? c.terminal.driver,
    mock(c.terminal.driver) ? 'Подключите пинпад банка' : '')}
      ${row('QR / СБП', mock(c.sbp.driver) ? '<span class="pill">тест</span>' : okPill(c.sbp.ok, 'Ключи есть', 'Нет ключей'), DRV[c.sbp.driver] ?? c.sbp.driver,
    mock(c.sbp.driver) ? 'Нужен договор эквайринга и ключи банка' : '')}
      ${row('Принтер кухни', c.kitchenPrinter.driver === 'none' ? '<span class="pill">нет</span>' : okPill(c.kitchenPrinter.ok), DRV[c.kitchenPrinter.driver] ?? c.kitchenPrinter.driver, '')}
      ${row('Яндекс Еда', okPill(c.yandex.ok, 'Ключи созданы', 'Не подключено'),
    c.yandex.lastRequest ? `последний запрос: ${dateTime(c.yandex.lastRequest.created_at)} (${c.yandex.lastRequest.status})` : 'запросов не было', c.yandex.ok ? '' : 'Раздел «Яндекс Еда»')}
      ${row('Честный знак (ЛМ ЧЗ)', c.marking.off ? '<span class="pill">выключен</span>' : okPill(c.marking.ok, 'На связи', 'Нет связи'),
    c.marking.off ? 'разрешительный режим выключен' : `${c.marking.status ? `статус: ${esc(c.marking.status)}` : ''}${c.marking.error ? esc(c.marking.error) : ''}`,
    c.marking.off ? 'Нужен, если продаёте воду, соки, молочку' : (c.marking.ok ? '' : 'Проверьте, что запущен локальный модуль'))}
      ${row('Telegram-отчёты', okPill(c.telegram.ok, 'Настроен', 'Нет'), '', c.telegram.ok ? '' : 'Токен бота и Chat ID в «Настройках»')}
      ${row('Резервные копии', okPill(c.backup.ok, 'Включены', 'Нет'), c.backup.last ? `последняя: ${esc(c.backup.last.name)}` : (c.backup.error ?? ''), '')}
    </tbody></table>
    <div style="margin-top:12px"><button class="btn" id="again">Проверить ещё раз</button></div>`;
  $('#again').addEventListener('click', () => pageDevices(main));
}

// ===================== Kassa hujjatlari =====================
export async function pageFiscal(main) {
  const docs = await api('GET', '/fiscal/docs');
  const KIND = { sellCorrection: 'Коррекция прихода', sellReturnCorrection: 'Коррекция возврата' };
  main.innerHTML = `<h1>Кассовые документы</h1>
    <div class="card section" style="max-width:760px">
      <h3>Чек коррекции</h3>
      <div class="muted" style="margin-bottom:10px">Если продажа прошла без чека (касса не работала, свет отключили) — пробейте чек коррекции, пока налоговая сама не нашла нарушение. Это освобождает от штрафа.</div>
      <div><button class="btn primary" id="corr">Пробить чек коррекции</button></div>
    </div>
    <div class="section"><h3>История</h3>
      <table class="table"><thead><tr><th>Дата</th><th>Документ</th><th class="r">Сумма</th><th>Основание</th><th>Результат</th></tr></thead><tbody>
      ${docs.map((d) => `<tr><td>${dateTime(d.created_at)}</td><td>${KIND[d.kind] ?? esc(d.kind)}</td><td class="r num">${money(d.data.total)}</td>
        <td>${d.data.correctionType === 'instruction' ? 'предписание' : 'самостоятельно'}, за ${esc(d.data.baseDate)}${d.data.baseNumber ? ` № ${esc(d.data.baseNumber)}` : ''}</td>
        <td>${d.result?.ok ? `<span class="pill ok">пробит</span>${d.result.fiscalDocumentNumber ? ` ФД ${esc(d.result.fiscalDocumentNumber)}` : ''}` : `<span class="pill danger">ошибка</span> <span class="muted">${esc(d.result?.error ?? '')}</span>`}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Документов нет</td></tr>'}
      </tbody></table></div>`;
  $('#corr').addEventListener('click', () => {
    const m = modal(`<h2>Чек коррекции</h2>
      <div style="display:grid;gap:12px">
        <label class="field">Тип<select class="input" id="k"><option value="sellCorrection">Приход (продали без чека)</option><option value="sellReturnCorrection">Возврат прихода (вернули деньги без чека)</option></select></label>
        <div class="row">
          <label class="field" style="flex:1">Сумма, ₽<input class="input" id="a" inputmode="decimal"></label>
          <label class="field" style="flex:1">Оплата<select class="input" id="pm"><option value="cash">Наличные</option><option value="electronically">Безналичные</option></select></label>
        </div>
        <label class="field">Наименование<input class="input" id="n" value="Товары / услуги общепита" maxlength="128"></label>
        <div class="row">
          <label class="field" style="flex:1">Дата продажи без чека<input class="input" type="date" id="d" value="${todayStr()}"></label>
          <label class="field" style="flex:1">Номер документа-основания<input class="input" id="bn" placeholder="необязательно" maxlength="32"></label>
        </div>
        <label><input type="checkbox" id="ins"> По предписанию налоговой</label>
      </div>
      <div class="actions"><button class="btn" data-close>Отмена</button><button class="btn primary" id="go">Пробить</button></div>`);
    $('#go', m.el).addEventListener('click', async () => {
      const amount = toKopecks($('#a', m.el).value);
      if (!Number.isInteger(amount) || amount <= 0) return toast('Укажите сумму', 'error');
      try {
        await api('POST', '/fiscal/correction', { kind: $('#k', m.el).value, amount, method: $('#pm', m.el).value, name: $('#n', m.el).value,
          baseDate: $('#d', m.el).value, baseNumber: $('#bn', m.el).value, instruction: $('#ins', m.el).checked });
        toast('Чек коррекции пробит', 'ok'); m.close(); pageFiscal(main);
      } catch (e) { toast(e.message, 'error'); }
    });
  });
}
