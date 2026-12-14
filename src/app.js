// HTTP server: API (/api/...) va ekranlar (public/ papkasi).
import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDb } from './db.js';
import { AppError } from './errors.js';
import { sseStream } from './events.js';
import { createApi } from './api.js';
import { createBackup } from './backup.js';

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

export function createApp({ dbFile = 'data/kassa.db', sbpOptions, log = console, fetchImpl } = {}) {
  const db = openDb(dbFile);
  const backup = createBackup(db, dbFile);
  const api = createApi({ db, sbpOptions, log, backup, fetchImpl });

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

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

  app.use('/api', async (req, res) => {
    const out = await api.handle(toReq(req));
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
