// Run: npm test  (runs under Electron's Node with TZ=Asia/Seoul)
const assert = require('node:assert');
const path = require('node:path');
const { openDb } = require('../src/db');
const { grade } = require('../src/grade');
const e = require('../src/engine');

// --- grading ---
const translate = { answer: 'My hobby is playing soccer.', accepted_answers: '["My hobby is soccer.", "My hobby is football."]' };
assert(grade(translate, 'my hobby is playing soccer'));
assert(grade(translate, '  My   hobby is FOOTBALL!! '));
assert(!grade(translate, 'I like soccer.'), 'unlisted translation is wrong for now');
assert(!grade(translate, '...'), 'punctuation-only is not an answer');
const dictation = { answer: 'I am a first-year student.', accepted_answers: null };
assert(grade(dictation, 'i am a first year student'));
assert(grade(dictation, 'I am a first-year student'));
assert(!grade(dictation, 'I am a firstyear student'));
assert(grade({ answer: 'When is the assignment due?', accepted_answers: '["When\'s the assignment due?"]' }, 'When’s the assignment due')); // curly apostrophe
assert(grade({ answer: "I'm majoring in business", accepted_answers: null }, "I'm majoring in business"));
assert(!grade({ answer: 'is', accepted_answers: null }, 'am'));

// --- seed shape ---
const TYPES = ['meaning', 'word_order', 'fill_blank', 'dictation', 'translate'];
const seed = require('../data/seed/unit1.json');
for (const l of seed.lessons) {
  assert.deepStrictEqual([...new Set(l.questions.map((q) => q.type))].sort(), [...TYPES].sort(), l.title);
  for (const q of l.questions) {
    if (q.type === 'meaning' || q.type === 'fill_blank') assert(q.choices.includes(q.answer), q.prompt);
    if (q.type === 'word_order') assert.deepStrictEqual([...q.choices].sort(), q.answer.split(' ').sort(), q.prompt);
  }
}

// --- engine ---
const db = openDb(':memory:');
e.seedIfEmpty(db, path.join(__dirname, '..', 'data', 'seed'));
e.seedIfEmpty(db, path.join(__dirname, '..', 'data', 'seed')); // second call is a no-op
assert.strictEqual(db.prepare('SELECT count(*) FROM questions').pluck().get(), 16);

let [unit] = e.getPath(db);
const [l1, l2] = unit.lessons;
assert(l1.unlocked && !l2.unlocked);

const qs = e.getLessonQuestions(db, l1.id);
assert.strictEqual(qs.length, 8);
assert(qs.every((q) => !('answer' in q)), 'answers must not reach the renderer');
const dict = qs.find((q) => q.type === 'dictation');
assert(dict.prompt === null && dict.speak === 'I am a first-year student.');

// wrong answer -> review tomorrow (local date), stage 0
const r = e.submitAnswer(db, dict.id, 'I am a student', '2026-12-07');
assert(!r.correct && r.answer === 'I am a first-year student.');
assert.deepStrictEqual(db.prepare('SELECT stage, due_date FROM review_queue').get(), { stage: 0, due_date: '2026-12-08' });
assert(e.submitAnswer(db, dict.id, 'i am a first year student', '2026-12-07').correct);
assert.strictEqual(db.prepare('SELECT count(*) FROM attempts').pluck().get(), 2);
assert.throws(() => e.submitAnswer(db, dict.id, 42), /string/);

assert.throws(() => e.finishLesson(db, l1.id, { correctCount: '7', totalCount: 8, durationSec: 60 }), /invalid/);
const done = e.finishLesson(db, l1.id, { correctCount: 7, totalCount: 8, durationSec: 312.4 });
assert.strictEqual(done.xp, 70);
[unit] = e.getPath(db);
assert(unit.lessons[0].done && unit.lessons[1].unlocked);

// --- streak and daily totals use the local (KST) day ---
db.prepare('DELETE FROM lesson_results').run();
const finishedAt = (utc) => db.prepare('INSERT INTO lesson_results (lesson_id, finished_at, xp, correct_count, total_count, duration_sec) VALUES (?, ?, 10, 1, 1, 300)').run(l1.id, utc);
finishedAt('2026-12-04 15:30:00'); // 12-05 00:30 KST
finishedAt('2026-12-06 01:00:00'); // 12-06 10:00 KST
finishedAt('2026-12-06 23:30:00'); // 12-07 08:30 KST (still 12-06 in UTC)
let s = e.getStats(db, '2026-12-07');
assert.strictEqual(s.streak, 3);
assert.strictEqual(s.todayXp, 10);
assert.strictEqual(s.todayMinutes, 5);
assert.strictEqual(e.getStats(db, '2026-12-08').streak, 3, 'not studied yet today: streak survives');
assert.strictEqual(e.getStats(db, '2026-12-09').streak, 0, 'missed a whole day: streak resets');
assert.strictEqual(s.reviewDue, 0); // due tomorrow, not today
assert.strictEqual(e.getStats(db, '2026-12-08').reviewDue, 1);

assert.strictEqual(e.addDays('2026-12-31', 1), '2027-01-01');
assert.strictEqual(e.addDays('2026-03-01', -1), '2026-02-28');

console.log('engine check: ok');
