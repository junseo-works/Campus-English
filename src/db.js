const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const SCHEMA_VERSION = 1;

function openDb(file) {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  // shortcut: only handles a fresh DB (version 0), add per-version ALTER steps when SCHEMA_VERSION becomes 2
  if (db.pragma('user_version', { simple: true }) < SCHEMA_VERSION) {
    db.transaction(() => {
      db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
      db.pragma(`user_version = ${SCHEMA_VERSION}`);
    })();
  }
  return db;
}

module.exports = { openDb };
