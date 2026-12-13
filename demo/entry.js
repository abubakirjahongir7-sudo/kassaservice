import { createDemoBackend } from './backend.js';

window.KassaDemoReady = createDemoBackend().then((b) => {
  window.KassaDemo = b;
  return b;
});
