// Pul: API va bazada hamma summa KOPEYKADA (butun son). 15000 = 150,00 ₽.
import { badRequest } from './errors.js';

export function kopecks(value, field = 'сумма', { allowZero = true } = {}) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(n) || n < 0 || (!allowZero && n === 0)) {
    throw badRequest(`Неверное значение: ${field}`);
  }
  return n;
}

export function positiveInt(value, field) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(n) || n <= 0) throw badRequest(`Неверное значение: ${field}`);
  return n;
}

export function requiredText(value, field, max = 200) {
  if (typeof value !== 'string' || value.trim() === '') throw badRequest(`Заполните поле: ${field}`);
  const s = value.trim();
  if (s.length > max) throw badRequest(`Слишком длинное значение: ${field}`);
  return s;
}

export const VAT_TYPES = ['none', 'vat0', 'vat5', 'vat7', 'vat10', 'vat20', 'vat22'];
