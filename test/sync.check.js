// Run: npm test. Content sync (engine.syncSeed) and the v1 -> v2 migration.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { openDb, SCHEMA_VERSION } = require('../src/db');
const e = require('../src/engine');

const SEED = path.join(__dirname, '..', 'data', 'seed');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sync-'));
const seedTotal = e.readSeed(SEED).units.flatMap((u) => u.lessons.flatMap((l) => l.questions)).length;
const bySeed = (db, id) => db.prepare('SELECT * FROM questions WHERE seed_id = ?').get(id);
const count = (db, sql, ...args) => db.prepare(sql).pluck().get(...args);

// Writes a seed dir: version + units, after letting `edit` change a copy of the real content.
function seedDir(version, edit = () => {}) {
  const dir = tmpDir();
  const { units } = e.readSeed(SEED);
  edit(units);
  fs.writeFileSync(path.join(dir, 'version.json'), JSON.stringify({ version }));
  units.forEach((u, i) => fs.writeFileSync(path.join(dir, `unit${i + 1}.json`), JSON.stringify(u)));
  return dir;
}

// --- first sync, then no-op while the version is unchanged ---
const db = openDb(':memory:');
assert.strictEqual(e.syncSeed(db, seedDir(1)), true);
assert.strictEqual(count(db, 'SELECT count(*) FROM questions'), seedTotal);
assert.strictEqual(e.syncSeed(db, seedDir(1, (units) => { units[0].unit.title = 'changed'; })), false, 'same version: no sync');
assert.notStrictEqual(db.prepare("SELECT title FROM units WHERE seed_id = 'u1'").pluck().get(), 'changed');

// History on questions that are about to change or disappear
const q1 = bySeed(db, 'u1-l1-q1');
const q2 = bySeed(db, 'u1-l1-q2');
const l1 = e.getPath(db)[0].lessons[0];
e.submitAnswer(db, q2.id, 'wrong', { today: '2026-12-07' }); // attempt + review row (due 12-08)
e.finishLesson(db, l1.id, { correctCount: 8, totalCount: 8, durationSec: 60 });
db.prepare('UPDATE questions SET reported = 1 WHERE id = ?').run(bySeed(db, 'u1-l1-q3').id);

// --- version 2: edit q1, drop q2, add a new first question, drop lesson u2-l4 ---
const v2 = seedDir(2, (units) => {
  const qs = units[0].lessons[0].questions;
  qs[0] = { ...qs[0], prompt: 'major (전공)', explanation: '바뀐 해설' };
  qs.splice(1, 1);
  qs.unshift({ id: 'u1-l1-q9', type: 'meaning', prompt: 'campus', choices: ['캠퍼스', '교실'], answer: '캠퍼스', explanation: '캠퍼스' });
  units[1].lessons.pop();
});
assert.strictEqual(e.syncSeed(db, v2), true);

const q1After = bySeed(db, 'u1-l1-q1');
assert.strictEqual(q1After.id, q1.id, 'edited question keeps its DB id');
assert.deepStrictEqual([q1After.prompt, q1After.explanation, q1After.hidden], ['major (전공)', '바뀐 해설', 0]);
assert.strictEqual(bySeed(db, 'u1-l1-q2').hidden, 1, 'removed question is hidden, not deleted');
assert.strictEqual(bySeed(db, 'u1-l1-q3').reported, 1, 'sync keeps the user report flag');
assert.strictEqual(count(db, 'SELECT count(*) FROM attempts WHERE question_id = ?', q2.id), 1, 'attempts kept');
assert.strictEqual(count(db, 'SELECT count(*) FROM review_queue WHERE question_id = ?', q2.id), 1, 'review row kept');
assert.strictEqual(e.getStats(db, '2026-12-08').reviewDue, 0, 'hidden question is not counted for review');
assert.strictEqual(count(db, 'SELECT count(*) FROM lesson_results'), 1, 'lesson results kept');

const lesson = e.getLessonQuestions(db, l1.id);
assert.strictEqual(lesson[0].prompt, 'campus', 'questions follow seed order');
assert(!lesson.some((q) => q.id === q2.id));
const path2 = e.getPath(db);
assert(path2[0].lessons[0].done, 'lesson stays done');
assert.strictEqual(path2[1].lessons.length, 3, 'removed lesson is hidden from the path');

// --- version 3: back to the real content; hidden rows come back, the extra question is hidden ---
assert.strictEqual(e.syncSeed(db, seedDir(3)), true);
assert.strictEqual(bySeed(db, 'u1-l1-q2').id, q2.id);
assert.strictEqual(bySeed(db, 'u1-l1-q2').hidden, 0);
assert.strictEqual(bySeed(db, 'u1-l1-q9').hidden, 1);
assert.strictEqual(e.getPath(db)[1].lessons.length, 4);
assert.strictEqual(count(db, 'SELECT count(*) FROM questions WHERE hidden = 0'), seedTotal);

// --- v1 database (before seed ids): migrate, then sync without duplicating anything ---
const file = path.join(tmpDir(), 'old.db');
const old = new Database(file);
old.exec(fs.readFileSync(path.join(__dirname, '..', 'src', 'schema.sql'), 'utf8'));
old.pragma('user_version = 1');
const { units } = e.readSeed(SEED);
const firstTwo = units[0].lessons.slice(0, 2); // what v1 imported: unit 1, lessons 1-2
old.prepare("INSERT INTO units (id, order_index, title, topic) VALUES (1, 1, '캠퍼스 첫걸음', '대학 캠퍼스 생활')").run();
firstTwo.forEach((l, li) => {
  const lessonId = old.prepare('INSERT INTO lessons (unit_id, order_index, title) VALUES (1, ?, ?)').run(li + 1, l.title).lastInsertRowid;
  for (const q of l.questions) {
    old.prepare('INSERT INTO questions (lesson_id, type, prompt, choices, answer) VALUES (?, ?, ?, ?, ?)')
      .run(lessonId, q.type, q.prompt, q.choices ? JSON.stringify(q.choices) : null, q.answer);
  }
});
const oldDictation = old.prepare("SELECT id FROM questions WHERE prompt = 'I am a first-year student.'").pluck().get();
old.prepare("INSERT INTO attempts (question_id, user_answer, is_correct) VALUES (?, 'x', 0)").run(oldDictation);
old.prepare('INSERT INTO lesson_results (lesson_id, xp, correct_count, total_count, duration_sec) VALUES (1, 70, 7, 8, 60)').run();
old.close();

const migrated = openDb(file);
assert.strictEqual(migrated.pragma('user_version', { simple: true }), SCHEMA_VERSION);
assert.strictEqual(bySeed(migrated, 'u1-l1-q7').id, oldDictation, 'v1 rows get seed ids from their position');
e.syncSeed(migrated, SEED);
assert.strictEqual(count(migrated, 'SELECT count(*) FROM questions'), seedTotal, 'no duplicates after migrating');
assert.strictEqual(count(migrated, 'SELECT count(*) FROM units'), units.length);
assert.strictEqual(count(migrated, 'SELECT count(*) FROM attempts WHERE question_id = ?', oldDictation), 1);
assert(e.getPath(migrated)[0].lessons[0].done, 'old lesson result still counts');
migrated.close();

console.log('sync check: ok');
