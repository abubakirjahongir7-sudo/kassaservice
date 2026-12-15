// Tasodifiy kalit (hex). Node.js va brauzerda (demo) bir xil ishlaydi.
export function randomBytes(n = 32) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}
