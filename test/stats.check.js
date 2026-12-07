// Run: npm test (TZ=Asia/Seoul). Settings, reset, reminder rule, stats screen data, --fill-days history.
const assert = require('node:assert');
const path = require('node:path');
const { openDb } = require('../src/db');
const e = require('../src/engine');
const { fillHistory, fillDemo } = require('../src/demo');

const db = openDb(':memory:');
e.syncSeed(db, path.join(__dirname, '..', 'data', 'seed'));
const count = (t) => db.prepare(`SELECT count(*) FROM ${t}`).pluck().get();

// --- settings: goal unset until onboarding, then used by getStats ---
assert.deepStrictEqual(e.getSettings(db), { dailyGoalMinutes: null, reminderTime: null });
e.setSettings(db, { dailyGoalMinutes: 15 });
assert.strictEqual(e.getStats(db, '2026-12-20').dailyGoalMinutes, 15);
assert.throws(() => e.setSettings(db, { dailyGoalMinutes: 7 }), /goal/);
assert.throws(() => e.setSettings(db, { dailyGoalMinutes: '10' }), /goal/);
for (const bad of ['24:00', '9:00', '20:60', 'x']) assert.throws(() => e.setSettings(db, { reminderTime: bad }), /time/);
assert.deepStrictEqual(e.setSettings(db, { reminderTime: '20:30' }), { dailyGoalMinutes: 15, reminderTime: '20:30' });

// --- reminder: at/after the time, once a day, only if nothing studied that day ---
const due = (today, time, notifiedDay = null) => e.reminderDue(db, { today, time, notifiedDay });
assert(!due('2026-12-05', '20:29'));
assert(due('2026-12-05', '20:30'));
assert(due('2026-12-05', '23:10'));
assert(!due('2026-12-05', '21:00', '2026-12-05'), 'already sent today');

// --- --fill-days: lessons on past days through the real engine ---
assert.strictEqual(fillHistory(db, '2026-12-20', 14), 12, '14 days minus n = 9 and 14');
assert.strictEqual(fillHistory(db, '2026-12-20', 14), 0, 'never fills on top of existing records');
assert(count('review_queue') > 0, 'wrong answers went to review');
const s = e.getStats(db, '2026-12-20');
assert.strictEqual(s.streak, 8, 'days 1-8 studied, day 9 skipped');
assert(s.reviewDue > 0 && s.reviewDue < 15, `a few reviews due today: ${s.reviewDue}`);
assert(count('review_results') > 0, 'demo days include reviews');
assert(!due('2026-12-19', '21:00'), 'studied that day: no reminder');

// --- stats screen data ---
const d = e.getStatsDetail(db, '2026-12-20');
assert.deepStrictEqual(d.week.map((x) => x.day), ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
assert.strictEqual(d.week[6].xp, 0, 'today: nothing yet');
assert(d.week[5].xp > 0);
assert.strictEqual(d.week.reduce((a, x) => a + x.xp, 0),
  db.prepare("SELECT SUM(xp) FROM sessions WHERE date(finished_at, 'localtime') BETWEEN '2026-12-14' AND '2026-12-20'").pluck().get());
assert.deepStrictEqual(d.types.map((t) => t.type), ['meaning', 'word_order', 'fill_blank', 'dictation', 'translate']);
assert.strictEqual(d.types.reduce((a, t) => a + t.total, 0), count('attempts'));
assert.strictEqual(d.types.reduce((a, t) => a + t.correct, 0), db.prepare('SELECT SUM(is_correct) FROM attempts').pluck().get());
assert.strictEqual(d.month.length, 31);
assert.strictEqual(d.month[0].day, '2026-12-01');
// December days studied: 12-06 .. 12-19 except 12-06 (n=14) and 12-11 (n=9)
assert.deepStrictEqual(d.month.filter((x) => x.studied).map((x) => Number(x.day.slice(8))), [7, 8, 9, 10, 12, 13, 14, 15, 16, 17, 18, 19]);
assert.strictEqual(e.getStatsDetail(db, '2027-02-10').month.length, 28);
// A review-only day shows in the chart and calendar
e.finishReview(db, { correctCount: 2, totalCount: 2, durationSec: 60 }, new Date('2026-12-20T09:00:00'));
assert.strictEqual(e.getStatsDetail(db, '2026-12-20').week[6].xp, 20);

// --- demo button: replaces existing records with two weeks ending yesterday ---
assert.strictEqual(fillDemo(db, '2026-12-25'), 12);
assert.strictEqual(e.getStats(db, '2026-12-25').streak, 8);
assert.strictEqual(db.prepare("SELECT count(*) FROM sessions WHERE date(finished_at, 'localtime') < '2026-12-11'").pluck().get(), 0, 'old records were replaced');

// --- reset: history gone, content and settings stay ---
const questions = count('questions');
e.resetProgress(db);
for (const t of ['attempts', 'lesson_results', 'review_results', 'review_queue']) assert.strictEqual(count(t), 0, t);
assert.strictEqual(count('questions'), questions);
assert.deepStrictEqual(e.getSettings(db), { dailyGoalMinutes: 15, reminderTime: '20:30' });
assert.strictEqual(e.getStats(db, '2026-12-20').totalXp, 0);
e.setSettings(db, { reminderTime: null });
assert.strictEqual(e.getSettings(db).reminderTime, null);
assert(!due('2026-12-21', '23:00'), 'reminder off');

console.log('stats check: ok');
