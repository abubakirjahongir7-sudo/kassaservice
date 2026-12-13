// Ma'lumotlar bazasi fayli (SQLite, Node.js ichidagi node:sqlite).
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { SCHEMA, SCHEMA_VERSION } from './sql.js';

export { tx, now } from './sql.js';

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  let db = new DatabaseSync(file);
  const version = db.prepare('PRAGMA user_version').get().user_version;
  const hasTables = db.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table'").get().c > 0;
  if (hasTables && version < SCHEMA_VERSION && file !== ':memory:') {
    // Eski (1-versiya) baza: yangi tuzilma bilan mos emas. Eski fayl saqlab qo'yiladi, yangisi ochiladi.
    db.close();
    const old = `${file}.v${version}-${Date.now()}.bak`;
    renameSync(file, old);
    for (const ext of ['-wal', '-shm']) if (existsSync(file + ext)) renameSync(file + ext, old + ext);
    console.warn(`Eski baza ${old} nomi bilan saqlandi, yangi baza yaratildi.`);
    db = new DatabaseSync(file);
  }
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  return db;
}
