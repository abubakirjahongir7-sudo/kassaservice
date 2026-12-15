// Честный знак: skaner yuborgan DataMatrix kodini tozalash.
// Server (src/services/orders.js) va kassa ekrani bir xil qoidadan foydalanadi.
//  - Skaner ruscha klaviatura rejimida yozsa, harflar kirillga aylanib qoladi (ЙЦУКЕН) — qaytaramiz.
//  - Skaner prefiksi (]d2) olib tashlanadi.
//  - GS (\x1d) ajratgich yo'qolgan bo'lsa (ko'p skanerlar klaviatura rejimida yubormaydi), ma'lum uzunliklar bo'yicha qayta qo'yiladi.

const RU = 'ЙЦУКЕНГШЩЗХЪФЫВАПРОЛДЖЭЯЧСМИТЬБЮйцукенгшщзхъфывапролджэячсмитьбю.ё,Ё"№;:?';
const EN = 'QWERTYUIOP{}ASDFGHJKL:"ZXCVBNM<>qwertyuiop[]asdfghjkl;\'zxcvbnm,./`?~@#$^&';
const LAYOUT = new Map([...RU].map((c, i) => [c, EN[i]]));

export const GS = '\x1d';

export function fixLayout(s) {
  return [...String(s ?? '')].map((c) => LAYOUT.get(c) ?? c).join('');
}

export function normalizeMark(raw) {
  let code = fixLayout(raw).replace(/[\r\n]/g, '').replace(/^\](d2|C1|Q3)/, '').trim();
  // Ba'zi skanerlar GS o'rniga boshqa belgi yuboradi
  code = code.replace(/[\u001d␝]|<GS>|\{GS\}/g, GS);
  if (!code.includes(GS)) {
    // 01 GTIN(14) 21 seriya(13) 93 kalit(4) — suv, sut, sharbat (qisqa format)
    if (code.length === 37 && code.slice(31, 33) === '93') code = `${code.slice(0, 31)}${GS}${code.slice(31)}`;
    // 01 GTIN(14) 21 seriya(6) 93 kalit(4) — pivo, ichimliklar (qisqa)
    else if (code.length === 30 && code.slice(24, 26) === '93') code = `${code.slice(0, 24)}${GS}${code.slice(24)}`;
    // 01 GTIN(14) 21 seriya(13) 91 kalit(4) 92 kripto(44) — uzun format
    else if (code.length === 83 && code.slice(31, 33) === '91' && code.slice(37, 39) === '92') {
      code = `${code.slice(0, 31)}${GS}${code.slice(31, 37)}${GS}${code.slice(37)}`;
    }
  }
  if (!/^01\d{14}21[\x1d\x20-\x7e]{6,}$/.test(code) || code.length > 200) return null;
  return code;
}

export const markGtin = (code) => code.slice(2, 16);
export const looksLikeMark = (raw) => /^01\d{14}21/.test(fixLayout(raw).replace(/^\](d2|C1|Q3)/, ''));

// Mahsulot shtrix-kodi (EAN-13 / GTIN-14) va kod ichidagi GTIN mosligi
export function gtinMatches(barcode, code) {
  if (!barcode || !/^\d{8,14}$/.test(barcode)) return true;
  return markGtin(code).endsWith(barcode.padStart(13, '0').slice(-13));
}
