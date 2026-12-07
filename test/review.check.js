// Run: npm test (TZ=Asia/Seoul). Review schedule 1 -> 3 -> 7 days, driven by a fake "today".
const assert = require('node:assert');
const path = require('node:path');
const { openDb } = require('../src/db');
const e = require('../src/engine');

const db = openDb(':memory:');
e.syncSeed(db, path.join(__dirname, '..', 'data', 'seed'));
const lesson = e.getPath(db)[0].lessons[0];
const [qa, qb] = e.getLessonQuestions(db, lesson.id);
const answerOf = (q) => db.prepare('SELECT answer FROM questions WHERE id = ?').pluck().get(q.id);
const entry = (q) => db.prepare('SELECT stage, due_date FROM review_queue WHERE question_id = ?').get(q.id) ?? null;
const due = (today) => e.getReviewQuestions(db, today).map((q) => q.id);
const right = (q, today, opts = {}) => e.submitAnswer(db, q.id, answerOf(q), { mode: 'review', today, ...opts });
const wrong = (q, today, opts = {}) => e.submitAnswer(db, q.id, 'wrong', { mode: 'review', today, ...opts });

// Day 0 (12-07): both wrong in the lesson -> stage 0, due tomorrow
e.submitAnswer(db, qa.id, 'wrong', { today: '2026-12-07' });
e.submitAnswer(db, qb.id, 'wrong', { today: '2026-12-07' });
assert.deepStrictEqual(entry(qa), { stage: 0, due_date: '2026-12-08' });
assert.deepStrictEqual(due('2026-12-07'), [], 'nothing due on the same day');
assert.deepStrictEqual(due('2026-12-08'), [qa.id, qb.id]);
const review = e.getReviewQuestions(db, '2026-12-08')[0];
assert(!('answer' in review), 'answers must not reach the renderer');

// 12-08: qa right -> stage 1, +3 days. qb wrong, then right on the retry -> schedule follows the first try.
assert.strictEqual(right(qa, '2026-12-08').schedule, 'next');
assert.deepStrictEqual(entry(qa), { stage: 1, due_date: '2026-12-11' });
assert.strictEqual(wrong(qb, '2026-12-08').schedule, 'reset');
assert.strictEqual(right(qb, '2026-12-08', { retry: true }).schedule, null, 'retry does not move the schedule');
assert.deepStrictEqual(entry(qb), { stage: 0, due_date: '2026-12-09' });
assert.strictEqual(db.prepare('SELECT count(*) FROM attempts WHERE question_id = ?').pluck().get(qb.id), 3, 'retry is still recorded');

// 12-09 .. 12-10: only qb (due 12-09) shows; qa waits for 12-11
assert.deepStrictEqual(due('2026-12-09'), [qb.id]);
assert.deepStrictEqual(due('2026-12-10'), [qb.id], 'missed day: still due (overdue)');

// 12-11: qa right -> stage 2, +7 days
assert.strictEqual(right(qa, '2026-12-11').schedule, 'next');
assert.deepStrictEqual(entry(qa), { stage: 2, due_date: '2026-12-18' });
assert(!due('2026-12-17').includes(qa.id));

// 12-18: qa right at the 7-day stage -> removed
assert.strictEqual(right(qa, '2026-12-18').schedule, 'done');
assert.strictEqual(entry(qa), null);

// Wrong at a later stage goes back to the start: qb up to stage 1, then wrong
right(qb, '2026-12-10');
assert.deepStrictEqual(entry(qb), { stage: 1, due_date: '2026-12-13' });
wrong(qb, '2026-12-13');
assert.deepStrictEqual(entry(qb), { stage: 0, due_date: '2026-12-14' });

// A correct answer in a lesson (not a review) leaves the schedule alone
assert.strictEqual(e.submitAnswer(db, qb.id, answerOf(qb), { today: '2026-12-13' }).schedule, null);
assert.deepStrictEqual(entry(qb), { stage: 0, due_date: '2026-12-14' });

// Reported questions are not served for review
db.prepare('UPDATE questions SET reported = 1 WHERE id = ?').run(qb.id);
assert.deepStrictEqual(due('2026-12-14'), []);
assert.strictEqual(e.getStats(db, '2026-12-14').reviewDue, 0);
db.prepare('UPDATE questions SET reported = 0 WHERE id = ?').run(qb.id);

// --- XP and streak: a review-only day counts ---
const at = (day) => new Date(`${day}T12:00:00`);
const s1 = e.finishLesson(db, lesson.id, { correctCount: 6, totalCount: 8, durationSec: 300 }, at('2026-12-13'));
assert.strictEqual(s1.xp, 60);
const s2 = e.finishReview(db, { correctCount: 1, totalCount: 1, durationSec: 30 }, at('2026-12-14'));
assert.strictEqual(s2.xp, 10, 'review XP: first-try correct x 10');
assert.strictEqual(s2.streak, 2, 'review-only day continues the streak');
assert.strictEqual(s2.todayXp, 10);
assert.strictEqual(e.getStats(db, '2026-12-14').totalXp, 70);
assert.throws(() => e.finishReview(db, { correctCount: '1', totalCount: 1, durationSec: 1 }), /invalid/);
// Early-morning local time still counts for that local day (stored as UTC the previous day)
e.finishReview(db, { correctCount: 0, totalCount: 1, durationSec: 30 }, new Date('2026-12-15T07:00:00'));
assert.strictEqual(e.getStats(db, '2026-12-15').streak, 3);

// --- next review shown when nothing is due today ---
assert.deepStrictEqual(e.getStats(db, '2026-12-13').nextReview, { day: '2026-12-14', count: 1 });
assert.deepStrictEqual(e.getStats(db, '2026-12-14').nextReview, { day: '2026-12-14', count: 1 });

console.log('review check: ok');
