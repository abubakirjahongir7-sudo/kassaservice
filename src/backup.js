// Zaxira nusxa: har kuni bazaning nusxasi data/backups/ papkasiga (oxirgi 14 kun saqlanadi).
// Noutbuk buzilsa — shu fayldan tiklash mumkin. Nusxani flesh/bulutga ham ko'chirib turing.
import { mkdirSync, readdirSync, statSync, unlinkSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { now } from './sql.js';

const KEEP = 14;

export function createBackup(db, dbFile) {
  const dir = join(dirname(dbFile), 'backups');
  const list = () => {
    if (!existsSync(dir)) return { supported: true, dir, files: [] };
    const files = readdirSync(dir).filter((f) => f.endsWith('.db')).sort().reverse()
      .map((f) => ({ name: f, size: statSync(join(dir, f)).size }));
    return { supported: true, dir, files };
  };
  return {
    list,
    run() {
      if (dbFile === ':memory:') return { ok: false, error: 'База в памяти' };
      mkdirSync(dir, { recursive: true });
      const name = `kassa-${now().replace(/[: ]/g, '-')}.db`;
      db.exec(`VACUUM INTO '${join(dir, name).replaceAll("'", "''")}'`);
      const files = list().files;
      for (const f of files.slice(KEEP)) unlinkSync(join(dir, f.name));
      return { ok: true, file: name, path: join(dir, name) };
    },
    // Bugun nusxa bo'lmasa — qiladi
    daily() {
      const day = now().slice(0, 10);
      if (list().files.some((f) => f.name.startsWith(`kassa-${day}`))) return null;
      return this.run();
    },
  };
}
