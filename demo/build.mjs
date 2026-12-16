// Brauzerda serversiz ishlaydigan demo: bitta HTML fayl (dist/demo.html).
// Ishga tushirish: npm run build:demo
import { build } from 'esbuild';
import { gzipSync } from 'node:zlib';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUB = join(ROOT, 'public');
const read = (p) => readFileSync(p, 'utf8');
const safe = (js) => js.replace(/<\/script/gi, '<\\/script');

async function bundle(opts) {
  const r = await build({ bundle: true, write: false, minify: true, platform: 'browser', target: 'es2022', logLevel: 'error', ...opts });
  return r.outputFiles[0].text;
}

// public/ dagi "/js/..." importlarini fayl yo'liga o'girish
const publicResolver = {
  name: 'public',
  setup(b) {
    b.onResolve({ filter: /^\/js\// }, (a) => ({ path: join(PUB, a.path) }));
  },
};

async function pageScript(html) {
  const ext = html.match(/<script type="module" src="([^"]+)"><\/script>/);
  if (ext) return bundle({ entryPoints: [join(PUB, ext[1])], format: 'esm', plugins: [publicResolver] });
  const inline = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  return bundle({ stdin: { contents: inline[1], resolveDir: PUB, loader: 'js' }, format: 'esm', plugins: [publicResolver] });
}

const css = read(join(PUB, 'css/style.css'));
const prelude = read(join(ROOT, 'demo/prelude.js'));
// Demoda chiqish va boshqa sahifaga o'tish tugmalari kerak emas — tepada yorliqlar bor
const hide = '<style>#logoutBtn, #adminLink, .topbar a.btn { display: none !important; }</style>';

async function page(file) {
  const html = read(join(PUB, file));
  const js = await pageScript(html);
  return html
    .replace(/<link rel="stylesheet" href="\/css\/style.css">/, () => `<style>${css}</style>${hide}`)
    .replace(/<script type="module"[\s\S]*?<\/script>/, '')
    .replace('</body>', () => `<script>/*DEMO_SESSION*/</script><script>${safe(prelude)}</script><script type="module">${safe(js)}</script></body>`);
}

const backend = await bundle({
  entryPoints: [join(ROOT, 'demo/entry.js')],
  format: 'iife',
  alias: { 'node:crypto': join(ROOT, 'demo/node-crypto-shim.js') },
  define: { 'process.env.NODE_ENV': '"production"' },
  // sql.js ichidagi Node.js qismi brauzerda ishlamaydi va kerak ham emas
  external: ['node:fs', 'node:fs/promises', 'node:path', 'node:crypto', 'node:url', 'node:net', 'node:child_process', 'fs', 'path'],
});

const pages = {
  login: await page('index.html'),
  kassa: await page('kassa.html'),
  kitchen: await page('kitchen.html'),
  admin: await page('admin.html'),
  display: await page('display.html'),
  board: await page('board.html'),
  courier: await page('courier.html'),
  site: await page('order.html'),
};

// Yon panel katta fayllarni to'liq ochmaydi, shuning uchun hammasi gzip bilan siqiladi
// va brauzerda (DecompressionStream) ochiladi.
const gz = (buf) => gzipSync(buf, { level: 9 }).toString('base64');
const payload = gz(Buffer.from(JSON.stringify({ pages, backend })));
const wasm = gz(readFileSync(join(ROOT, 'node_modules/sql.js/dist/sql-wasm.wasm')));

const out = read(join(ROOT, 'demo/shell.html'))
  .replace('/*PAYLOAD*/', () => JSON.stringify(payload))
  .replace('/*WASM*/', () => JSON.stringify(wasm));

mkdirSync(join(ROOT, 'dist'), { recursive: true });
writeFileSync(join(ROOT, 'dist/demo.html'), out);
console.log(`dist/demo.html tayyor (${(out.length / 1024 / 1024).toFixed(1)} MB)`);
