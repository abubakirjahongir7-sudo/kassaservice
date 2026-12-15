// Bank karta terminali.
//  - mock:   SINOV. To'lov doim "o'tdi" deb qaytadi.
//  - manual: terminal alohida ishlaydi. Kassir summani terminalga o'zi kiritadi,
//            to'lov o'tgach kassada "Оплата прошла" tugmasini bosadi.
//  - sber_upos: Sberbank pinpadi (UPOS, sb_pilot.exe) — summa terminalga avtomatik boradi.
//  Boshqa banklar (VTB, PSB, T-Bank ...) uchun hozircha "manual" rejimi.
import { randomUUID } from 'node:crypto';
import { createSberUpos } from './sber-upos.js';

function createMockTerminal() {
  return {
    name: 'mock',
    title: 'Тестовый терминал',
    requiresConfirmation: false,
    async pay({ amount }) {
      return { ok: true, mock: true, ref: `MOCK-${randomUUID().slice(0, 8)}`, amount };
    },
    async refund({ amount, ref }) {
      return { ok: true, mock: true, ref: `MOCK-R-${randomUUID().slice(0, 8)}`, original: ref, amount };
    },
  };
}

function createManualTerminal() {
  return {
    name: 'manual',
    title: 'Отдельный терминал (подтверждение кассиром)',
    requiresConfirmation: true,
    async pay({ amount, confirmed }) {
      if (!confirmed) return { ok: false, error: 'Подтвердите, что оплата на терминале прошла' };
      return { ok: true, manual: true, ref: null, amount };
    },
    async refund({ amount, confirmed }) {
      if (!confirmed) return { ok: false, error: 'Сделайте возврат на терминале и подтвердите' };
      return { ok: true, manual: true, ref: null, amount };
    },
  };
}

export function createTerminal(settings) {
  if (settings.terminal_driver === 'sber_upos') {
    return createSberUpos({ dir: settings.terminal_path, timeoutSec: Number(settings.terminal_timeout) || 120 });
  }
  return settings.terminal_driver === 'manual' ? createManualTerminal() : createMockTerminal();
}
