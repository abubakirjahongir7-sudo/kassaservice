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

export function optionalText(value, max = 300) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s ? s.slice(0, max) : null;
}

// Telefon raqami: faqat raqamlar, Rossiya formatiga keltiriladi (8XXXXXXXXXX -> 7XXXXXXXXXX).
export function normalizePhone(value) {
  let d = String(value ?? '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('8')) d = '7' + d.slice(1);
  if (d.length === 10) d = '7' + d;
  if (d.length < 10 || d.length > 15) throw badRequest('Неверный номер телефона');
  return d;
}

export function quantity(value, field = 'количество') {
  const n = typeof value === 'string' ? Number(value.replace(',', '.')) : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw badRequest(`Неверное значение: ${field}`);
  return Math.round(n * 1000) / 1000;
}
