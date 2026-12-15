// Telegram: egasiga kunlik hisobot (bot orqali). Bot @BotFather'da yaratiladi, kalit sozlamalarga kiritiladi.
// DIQQAT: haqiqiy bot bilan hali sinovdan o'tmagan (bu muhitda api.telegram.org ga ulanib bo'lmadi).

const rub = (k) => `${new Intl.NumberFormat('ru-RU').format(Math.round((k ?? 0) / 100))} ₽`;

export function dailyReportText(company, r) {
  const lines = [
    `📊 ${company} — отчёт за ${r.from.split('-').reverse().join('.')}`,
    '',
    `Выручка: ${rub(r.revenue)}`,
    `Заказов: ${r.ordersCount}, средний чек: ${rub(r.averageCheck)}`,
    `Наличные: ${rub(r.byMethod.cash)} · Карта: ${rub(r.byMethod.card)} · СБП: ${rub(r.byMethod.sbp)} · Яндекс: ${rub(r.byMethod.yandex)}`,
  ];
  if (r.discounts || r.bonusUsed) lines.push(`Скидки: ${rub(r.discounts)}, бонусами: ${rub(r.bonusUsed)}`);
  if (r.refunds.count) lines.push(`Возвраты: ${r.refunds.count} на ${rub(r.refunds.sum)}`);
  if (r.cancelled.count) lines.push(`Отмены: ${r.cancelled.count}`);
  if (r.costTotal) lines.push(`Себестоимость: ${rub(r.costTotal)} (фудкост ${r.foodCost}%)`);
  lines.push(`Расходы: ${rub(r.expenses)}`, `Прибыль: ${rub(r.profit)}`);
  if (r.products.length) {
    lines.push('', 'Топ блюд:');
    for (const p of r.products.slice(0, 5)) lines.push(`• ${p.name} — ${p.qty} шт., ${rub(p.sum)}`);
  }
  return lines.join('\n');
}

export function createTelegram(settings, { fetchImpl = globalThis.fetch } = {}) {
  return {
    configured: Boolean(settings.telegram_token && settings.telegram_chat_id),
    async send(text) {
      if (!settings.telegram_token || !settings.telegram_chat_id) throw new Error('Не указан токен бота или chat id');
      const res = await fetchImpl(`https://api.telegram.org/bot${settings.telegram_token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: settings.telegram_chat_id, text }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) throw new Error(`Telegram: ${body?.description ?? `HTTP ${res.status}`}`);
      return { ok: true };
    },
    // Fayl yuborish (zaxira nusxa). Telegram bot cheklovi — 50 MB.
    async sendDocument(bytes, filename, caption = '') {
      if (!settings.telegram_token || !settings.telegram_chat_id) throw new Error('Не указан токен бота или chat id');
      const form = new FormData();
      form.append('chat_id', settings.telegram_chat_id);
      if (caption) form.append('caption', caption);
      form.append('document', new Blob([bytes]), filename);
      const res = await fetchImpl(`https://api.telegram.org/bot${settings.telegram_token}/sendDocument`, { method: 'POST', body: form });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) throw new Error(`Telegram: ${body?.description ?? `HTTP ${res.status}`}`);
      return { ok: true };
    },
  };
}
