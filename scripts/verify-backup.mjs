import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync(process.argv[2], { readOnly: true });
try {
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw Error('SQLite integrity check failed.');
  db.prepare('SELECT key, value FROM kv LIMIT 1').get();
} finally {
  db.close();
}
