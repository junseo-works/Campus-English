const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

// Step N brings the DB to user_version N. A fresh DB runs all of them; an old one runs only what it lacks.
const MIGRATIONS = ['schema.sql', 'migrate-2-seed-sync.sql', 'migrate-3-review.sql'];

function openDb(file) {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  const from = db.pragma('user_version', { simple: true });
  MIGRATIONS.slice(from).forEach((name, i) => {
    db.transaction(() => {
      db.exec(fs.readFileSync(path.join(__dirname, name), 'utf8'));
      db.pragma(`user_version = ${from + i + 1}`);
    })();
  });
  return db;
}

module.exports = { openDb, SCHEMA_VERSION: MIGRATIONS.length };
