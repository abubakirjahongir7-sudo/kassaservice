// SINOV fiskal registratori: haqiqiy printer yo'q, chek ma'lumoti faqat dasturda saqlanadi.
// Haqiqiy chek chiqmaydi va soliqqa (OFD) hech narsa yuborilmaydi.
export function createMockFiscal() {
  let docNumber = 0;
  let shiftOpen = false;
  let shiftNumber = 0;
  const doc = (extra = {}) => ({
    ok: true,
    mock: true,
    fiscalDocumentNumber: ++docNumber,
    fiscalDocumentSign: String(1000000000 + Math.floor(Math.random() * 8999999999)),
    shiftNumber,
    printedAt: new Date().toISOString(),
    ...extra,
  });

  return {
    name: 'mock',
    title: 'Тестовый режим (без принтера)',
    async status() {
      return { ok: true, mock: true, shiftOpen, shiftNumber };
    },
    async openShift() {
      shiftOpen = true;
      shiftNumber += 1;
      return doc();
    },
    async closeShift() {
      shiftOpen = false;
      return doc({ report: 'Z' });
    },
    async xReport() {
      return doc({ report: 'X' });
    },
    async cashIn({ amount }) { return doc({ operation: 'cashIn', amount }); },
    async cashOut({ amount }) { return doc({ operation: 'cashOut', amount }); },
    async receipt({ type, items, payments, total, clientContact }) {
      if (!shiftOpen) shiftOpen = true; // sinovda smena avtomatik ochiladi
      const marks = items.reduce((a, i) => a + (i.marks?.length ?? 0), 0);
      return doc({ type, items: items.length, payments, total, ...(marks ? { marks } : {}), ...(clientContact ? { sentTo: clientContact } : {}) });
    },
    async correction({ kind, total }) {
      return doc({ type: kind, total });
    },
    // Sinovda qog'ozga chiqmaydi — oxirgi chop etilgan matn saqlanadi
    async printText(lines) {
      this.lastPrinted = lines.map((l) => (typeof l === 'string' ? l : l.text));
      return { ok: true, mock: true };
    },
  };
}
