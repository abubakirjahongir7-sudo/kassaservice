// HTTP server: API (/api/...) va ekranlar (public/ papkasi).
import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDb } from './db.js';
import { AppError } from './errors.js';
import { sseStream } from './events.js';
import { createApi } from './api.js';
import { createBackup } from './backup.js';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import QRCode from 'qrcode';

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

export function createApp({ dbFile = 'data/kassa.db', sbpOptions, log = console, fetchImpl } = {}) {
  const db = openDb(dbFile);
  const backup = createBackup(db, dbFile);
  // Taom rasmlari: data/images/ (bazaning yonida)
  const imgDir = join(dbFile === ':memory:' ? 'data' : dirname(dbFile), 'images');
  const images = {
    save(name, bytes) { mkdirSync(imgDir, { recursive: true }); writeFileSync(join(imgDir, name), bytes); },
    remove(name) { rmSync(join(imgDir, name), { force: true }); },
  };
  const api = createApi({ db, sbpOptions, log, backup, images, fetchImpl });

  const app = express();
  app.disable('x-powered-by');
  // Yandex Eda o'z turidagi JSON yuboradi (application/vnd.eats.order.v2+json), tokenni esa forma bilan so'raydi
  app.use('/img', express.static(imgDir, { maxAge: '7d', fallthrough: false }));
  app.use(express.json({ limit: '4mb', type: ['application/json', 'application/*+json'] }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  const toReq = (req) => ({
    method: req.method,
    path: req.path,
    query: req.query,
    body: req.body,
    ip: req.ip,
    get: (name) => req.get(name),
  });

  // Real vaqt hodisalari (oshxona ekrani, kassa)
  app.get('/api/events', (req, res) => {
    try {
      api.canListen(toReq(req));
    } catch (err) {
      return res.status(err instanceof AppError ? err.status : 500).json({ error: err.message });
    }
    sseStream(api.bus, res);
  });

  // Egasining telefoni uchun havola va QR-kod (kafe Wi-Fi tarmog'idagi manzil)
  app.get('/api/owner-link', async (req, res) => {
    const ips = Object.values(networkInterfaces()).flat().filter((n) => n?.family === 'IPv4' && !n.internal).map((n) => n.address);
    const urls = ips.map((ip) => `http://${ip}:${req.socket.localPort}/owner`);
    const url = urls[0] ?? `${req.protocol}://${req.get('host')}/owner`;
    res.json({ url, urls, qrSvg: await QRCode.toString(url, { type: 'svg', margin: 1 }) });
  });

  app.use('/api', async (req, res) => {
    const out = await api.handle(toReq(req));
    if (out.json) {
      // Aniq Content-Type kerak (Yandex tekshiradi) — Buffer bilan yuboriladi, Express charset qo'shmaydi
      res.status(out.status);
      res.setHeader('Content-Type', out.contentType);
      return out.body === undefined ? res.end() : res.send(Buffer.from(JSON.stringify(out.body)));
    }
    if (out.raw) {
      res.status(out.status).type(out.contentType);
      if (out.filename) res.attachment(out.filename);
      return res.send(out.body);
    }
    res.status(out.status).json(out.body);
  });

  app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));

  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Неверный JSON' });
    log.error?.(err);
    res.status(500).json({ error: 'Внутренняя ошибка' });
  });

  return { app, db, bus: api.bus, defaultPin: api.defaultPin, ctx: api.ctx, api, backup };
}
