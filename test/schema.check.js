// Run: npm test  (runs under Electron's Node with TZ=Asia/Seoul)
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb, SCHEMA_VERSION } = require('../src/db');

const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ce-')), 'test.db');
let db = openDb(file);
assert.strictEqual(db.pragma('user_version', { simple: true }), SCHEMA_VERSION);
db.close();
db = openDb(file); // reopening must not re-run the schema

db.prepare("INSERT INTO units (id, order_index, title, topic) VALUES (1, 1, '첫 수업', 'campus')").run();
db.prepare("INSERT INTO lessons (id, unit_id, order_index, title) VALUES (1, 1, 1, '인사')").run();
db.prepare("INSERT INTO questions (id, lesson_id, type, prompt, choices, answer) VALUES (1, 1, 'meaning', 'syllabus', '[\"강의계획서\",\"과제\"]', '강의계획서')").run();

const rejects = (sql) => assert.throws(() => db.prepare(sql).run(), /constraint/i, sql);
rejects("INSERT INTO questions (lesson_id, type, prompt, answer) VALUES (99, 'meaning', 'x', 'y')"); // FK
rejects("INSERT INTO questions (lesson_id, type, prompt, answer) VALUES (1, 'essay', 'x', 'y')");   // type
rejects("INSERT INTO questions (lesson_id, type, prompt, choices, answer) VALUES (1, 'meaning', 'x', 'not json', 'y')");
rejects("INSERT INTO review_queue (question_id, stage, due_date) VALUES (1, 3, '2026-12-08')");
rejects("INSERT INTO review_queue (question_id, stage, due_date) VALUES (1, 0, '2026-12-08T00:00')");
rejects("INSERT INTO lesson_results (lesson_id, xp, correct_count, total_count, duration_sec) VALUES (1, 10, 6, 5, 60)");

// Local-date rule: 08:30 KST on Dec 7 is 23:30 UTC on Dec 6, and must count as Dec 7.
db.prepare("INSERT INTO lesson_results (lesson_id, finished_at, xp, correct_count, total_count, duration_sec) VALUES (1, '2026-12-06 23:30:00', 10, 5, 5, 60)").run();
assert.strictEqual(db.prepare("SELECT date(finished_at, 'localtime') d FROM lesson_results").get().d, '2026-12-07');

// due_date from SQL matches the JS local calendar date.
const t = new Date();
t.setDate(t.getDate() + 3);
const local = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
db.prepare("INSERT INTO review_queue (question_id, stage, due_date) VALUES (1, 1, date('now', 'localtime', '+3 days'))").run();
assert.strictEqual(db.prepare('SELECT due_date FROM review_queue').get().due_date, local);

db.prepare('DELETE FROM lessons WHERE id = 1').run(); // cascade clears questions/queue
assert.strictEqual(db.prepare('SELECT count(*) n FROM review_queue').get().n, 0);

db.close();
console.log('schema check: ok');
