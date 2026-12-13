// Yandex Eda buyurtmalari.
// Yandex bilan hamkorlik shartnomasi tuzilgach, ular API hujjati va kalitlarini beradi.
// Shundan keyin shu fayldagi "toOrder" (ularning formatini bizning formatga o'girish)
// va "notifyStatus" (holatni Yandex'ga qaytarish) aniq hujjat bo'yicha to'ldiriladi.
// Hozircha: kirish nuqtasi tayyor (POST /api/integrations/yandex/orders) va sinov buyurtma generatori bor.

export function createYandex(settings, { log = console } = {}) {
  return {
    name: settings.yandex_token ? 'webhook' : 'mock',

    // Kelgan so'rov haqiqatan Yandex'danmi — maxfiy kalit bilan tekshiriladi.
    verify(req) {
      const token = settings.yandex_token;
      if (!token) return false;
      const header = req.get('authorization') ?? '';
      return header === `Bearer ${token}`;
    },

    // Yandex formatidan ichki formatga. Hozircha oddiy taxminiy format:
    // { id, comment, items: [{ id?, name, price (kopeyka), quantity }] }
    toOrder(payload) {
      return {
        externalId: String(payload.id ?? payload.eatsId ?? ''),
        comment: payload.comment ?? null,
        items: (payload.items ?? []).map((it) => ({
          externalId: it.id != null ? String(it.id) : null,
          name: String(it.name ?? ''),
          price: Number(it.price),
          qty: Number(it.quantity ?? it.qty ?? 1),
        })),
      };
    },

    async notifyStatus(order) {
      // TODO: Yandex hujjati kelgach — buyurtma holatini ularga yuborish.
      log.info?.(`[yandex] заказ ${order.external_id}: статус ${order.status}`);
    },
  };
}
