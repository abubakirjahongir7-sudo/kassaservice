// Oshxona (va bar) printeri: buyurtma kelganda "бегунок" chiqaradi. Bu fiskal chek EMAS.
// escpos — tarmoqdagi oddiy chek printeri (ESC/POS, TCP 9100). mock — faqat dastur jurnaliga yoziladi.
// DIQQAT: haqiqiy printerda hali sinovdan o'tmagan.

// Kirill harflari uchun CP866 kodlash (ko'pchilik ESC/POS printerlar shu kod sahifasini biladi)
function cp866(text) {
  const out = [];
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (c < 0x80) out.push(c);
    else if (c >= 0x410 && c <= 0x43f) out.push(c - 0x410 + 0x80); // А-п
    else if (c >= 0x440 && c <= 0x44f) out.push(c - 0x440 + 0xe0); // р-я
    else if (c === 0x401) out.push(0xf0); // Ё
    else if (c === 0x451) out.push(0xf1); // ё
    else if (c === 0x2116) out.push(0xfc); // №
    else out.push(0x3f); // ?
  }
  return out;
}

export const TYPE_LABEL = { takeaway: 'С СОБОЙ', hall: 'В ЗАЛЕ', delivery: 'ДОСТАВКА' };

// Bеgunok matni (ikkala drayver uchun bir xil)
export function ticketText({ station, order, items }) {
  const lines = [];
  lines.push(station === 'bar' ? '*** БАР ***' : '*** КУХНЯ ***');
  lines.push(`ЗАКАЗ № ${order.number}   ${TYPE_LABEL[order.orderType] ?? ''}`);
  if (order.tableName) lines.push(`Стол: ${order.tableName}${order.guests ? `, гостей: ${order.guests}` : ''}`);
  lines.push(new Date().toLocaleString('ru-RU'));
  lines.push('-'.repeat(32));
  for (const i of items) {
    lines.push(`${i.qty} x ${i.name}`);
    for (const m of i.modifiers ?? []) lines.push(`   + ${m.name}${m.qty > 1 ? ` x${m.qty}` : ''}`);
    if (i.comment) lines.push(`   ! ${i.comment}`);
  }
  if (order.comment) { lines.push('-'.repeat(32)); lines.push(`Комментарий: ${order.comment}`); }
  return lines.join('\n');
}

function createEscpos(hosts, { timeoutMs = 5000 } = {}) {
  async function send(target, text, big) {
    if (!target) throw new Error('Не указан адрес принтера');
    const [host, port = '9100'] = target.split(':');
    const { connect } = await import('node:net');
    const data = Buffer.from([
      0x1b, 0x40, // init
      0x1b, 0x74, 17, // code page CP866
      ...(big ? [0x1d, 0x21, 0x11] : []), // katta shrift
      ...cp866(text),
      0x0a, 0x0a, 0x0a, 0x0a,
      0x1d, 0x56, 0x42, 0x00, // qog'ozni kesish
    ]);
    await new Promise((resolve, reject) => {
      const sock = connect({ host, port: Number(port) }, () => sock.end(data, resolve));
      sock.setTimeout(timeoutMs, () => { sock.destroy(); reject(new Error(`принтер ${target} не отвечает`)); });
      sock.on('error', reject);
    });
    return { ok: true };
  }
  return {
    name: 'escpos',
    print: (job) => send(hosts[job.station] || hosts.kitchen, ticketText(job), true),
    // Oddiy matn (пречек va h.k.) — oshxona printerida
    printText: (lines) => send(hosts.kitchen, lines.join('\n'), false),
  };
}

export function createKitchenPrinter(settings, { log = console } = {}) {
  if (settings.kitchen_printer === 'escpos') {
    return createEscpos({ kitchen: settings.kitchen_printer_host, bar: settings.bar_printer_host || settings.kitchen_printer_host });
  }
  if (settings.kitchen_printer === 'mock') {
    const printed = [];
    return {
      name: 'mock',
      printed,
      async print(job) {
        const text = ticketText(job);
        printed.push(text);
        if (printed.length > 50) printed.shift();
        log.info?.(`[Принтер ${job.station}]\n${text}`);
        return { ok: true };
      },
      async printText(lines) {
        printed.push(lines.join('\n'));
        return { ok: true };
      },
    };
  }
  return null;
}
