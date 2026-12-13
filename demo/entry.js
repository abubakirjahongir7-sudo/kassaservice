import { createDemoBackend } from './backend.js';

// SQLite dvigateli (wasm) demo.html ichida siqilgan holda keladi, shell uni ochib beradi.
window.KassaDemoReady = createDemoBackend({ wasmBinary: window.__SQL_WASM__ }).then((b) => {
  window.KassaDemo = b;
  return b;
});
