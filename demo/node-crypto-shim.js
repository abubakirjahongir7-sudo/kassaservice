// Demo (brauzer) uchun node:crypto o'rnini bosuvchi oddiy funksiyalar.
// DIQQAT: faqat demo uchun — bu yerdagi "hash" kriptografik jihatdan xavfsiz emas.
const hex = (s) => ({ hex: s, toString: () => s });

export function randomUUID() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 3) | 8).toString(16);
  });
}

export function randomBytes(n) {
  let s = '';
  for (let i = 0; i < n; i++) s += ((Math.random() * 256) | 0).toString(16).padStart(2, '0');
  return hex(s);
}

export function scryptSync(pin, salt) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const str = `${salt}:${pin}`;
  for (let i = 0; i < str.length; i++) {
    h1 = Math.imul(h1 ^ str.charCodeAt(i), 16777619) >>> 0;
    h2 = Math.imul(h2 + str.charCodeAt(i), 2246822519) >>> 0;
  }
  return hex(h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0'));
}

export function timingSafeEqual(a, b) {
  return String(a) === String(b);
}

// auth.js "Buffer.from(hex, 'hex')" ishlatadi
if (!globalThis.Buffer) globalThis.Buffer = { from: (s) => hex(String(s)) };
