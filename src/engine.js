const fs = require('node:fs');
const path = require('node:path');
const { grade } = require('./grade');

const XP_PER_CORRECT = 10;
const DEFAULT_DAILY_GOAL_MIN = 10;

// Local calendar date 'YYYY-MM-DD' (not UTC): studying at 08:00 KST counts for that KST day.
function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addDays(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// data/seed: version.json plus one file per unit, in file-name order (unit1, unit2, ... unit10).
function readSeed(dir) {
  const { version } = JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8'));
  const units = fs.readdirSync(dir)
    .filter((f) => f.endsWith('.json') && f !== 'version.json')
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  return { version: String(version), units };
}

// Brings the DB in line with data/seed when the content version changes. Rows are matched by seed id:
// new ids are added, existing ones updated in place (same DB id, so attempts/results/review rows stay linked),
// and ids no longer in data/seed are hidden, never deleted. `reported` is left as the user set it.
function syncSeed(db, dir) {
  const { version, units } = readSeed(dir);
  if (db.prepare("SELECT value FROM settings WHERE key = 'content_version'").pluck().get() === version) return false;

  const upsertUnit = db.prepare(`
    INSERT INTO units (seed_id, order_index, title, topic) VALUES (?, ?, ?, ?)
    ON CONFLICT(seed_id) DO UPDATE SET order_index = excluded.order_index, title = excluded.title, topic = excluded.topic, hidden = 0
    RETURNING id`);
  const upsertLesson = db.prepare(`
    INSERT INTO lessons (seed_id, unit_id, order_index, title) VALUES (?, ?, ?, ?)
    ON CONFLICT(seed_id) DO UPDATE SET unit_id = excluded.unit_id, order_index = excluded.order_index, title = excluded.title, hidden = 0
    RETURNING id`);
  const upsertQuestion = db.prepare(`
    INSERT INTO questions (seed_id, lesson_id, order_index, type, prompt, choices, answer, accepted_answers, explanation)
    VALUES (@id, @lessonId, @order, @type, @prompt, @choices, @answer, @accepted, @explanation)
    ON CONFLICT(seed_id) DO UPDATE SET lesson_id = excluded.lesson_id, order_index = excluded.order_index, type = excluded.type,
      prompt = excluded.prompt, choices = excluded.choices, answer = excluded.answer,
      accepted_answers = excluded.accepted_answers, explanation = excluded.explanation, hidden = 0`);

  db.transaction(() => {
    // Negative order frees the UNIQUE order slots so units and lessons can be reordered; hide all, then unhide what is in seed.
    db.exec(`UPDATE units SET order_index = -id, hidden = 1;
             UPDATE lessons SET order_index = -id, hidden = 1;
             UPDATE questions SET hidden = 1;`);
    units.forEach(({ unit, lessons }, ui) => {
      const unitId = upsertUnit.get(unit.id, ui + 1, unit.title, unit.topic).id;
      lessons.forEach((l, li) => {
        const lessonId = upsertLesson.get(l.id, unitId, li + 1, l.title).id;
        l.questions.forEach((q, qi) => upsertQuestion.run({
          id: q.id, lessonId, order: qi + 1, type: q.type, prompt: q.prompt,
          choices: q.choices ? JSON.stringify(q.choices) : null, answer: q.answer,
          accepted: q.accepted_answers ? JSON.stringify(q.accepted_answers) : null, explanation: q.explanation ?? null,
        }));
      });
    });
    db.prepare(`INSERT INTO settings (key, value) VALUES ('content_version', ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(version);
  })();
  return true;
}

// Units with lessons in path order. A lesson is unlocked if it is the first one or the previous one is done.
function getPath(db) {
  const rows = db.prepare(`
    SELECT u.id unit_id, u.order_index unit_no, u.title unit_title, l.id, l.order_index no, l.title,
           (SELECT count(*) FROM questions q WHERE q.lesson_id = l.id AND q.reported = 0 AND q.hidden = 0) question_count,
           (SELECT r.correct_count * 100.0 / r.total_count FROM lesson_results r
             WHERE r.lesson_id = l.id ORDER BY r.id DESC LIMIT 1) last_accuracy,
           EXISTS (SELECT 1 FROM lesson_results r WHERE r.lesson_id = l.id) done
    FROM lessons l JOIN units u ON u.id = l.unit_id
    WHERE u.hidden = 0 AND l.hidden = 0
    ORDER BY u.order_index, l.order_index`).all();
  const units = [];
  rows.forEach((r, i) => {
    if (units.at(-1)?.id !== r.unit_id) units.push({ id: r.unit_id, no: r.unit_no, title: r.unit_title, lessons: [] });
    units.at(-1).lessons.push({
      id: r.id, no: r.no, title: r.title, questionCount: r.question_count,
      lastAccuracy: r.last_accuracy == null ? null : Math.round(r.last_accuracy),
      done: !!r.done, unlocked: i === 0 || !!rows[i - 1].done,
    });
  });
  return units;
}

function streakFrom(days, today) {
  const set = new Set(days);
  let day = set.has(today) ? today : addDays(today, -1); // not studied yet today: yesterday keeps the streak alive
  let n = 0;
  while (set.has(day)) { n++; day = addDays(day, -1); }
  return n;
}

function getStats(db, today = localDate()) {
  // `sessions` = lesson_results + review_results, so a review-only day counts for XP, minutes and the streak.
  const days = db.prepare("SELECT DISTINCT date(finished_at, 'localtime') d FROM sessions").pluck().all();
  const todayRow = db.prepare(`SELECT COALESCE(SUM(xp), 0) xp, COALESCE(SUM(duration_sec), 0) sec
                               FROM sessions WHERE date(finished_at, 'localtime') = ?`).get(today);
  const goal = db.prepare("SELECT value FROM settings WHERE key = 'daily_goal_minutes'").pluck().get();
  const studied = new Set(days);
  const reviewDue = db.prepare(`SELECT count(*) FROM ${VISIBLE_QUEUE} WHERE rq.due_date <= ?`).pluck().get(today);
  const upcoming = db.prepare(`SELECT rq.due_date day, count(*) count FROM ${VISIBLE_QUEUE} WHERE rq.due_date > ?
                               GROUP BY rq.due_date ORDER BY rq.due_date LIMIT 1`).get(today);
  return {
    totalXp: db.prepare('SELECT COALESCE(SUM(xp), 0) FROM sessions').pluck().get(),
    todayXp: todayRow.xp,
    todayMinutes: Math.floor(todayRow.sec / 60),
    dailyGoalMinutes: Number(goal) || DEFAULT_DAILY_GOAL_MIN,
    streak: streakFrom(days, today),
    reviewDue,
    // Next review day: today if anything is due (overdue included), else the earliest future day, else null.
    nextReview: reviewDue > 0 ? { day: today, count: reviewDue } : upcoming ?? null,
    // Last 7 local days, oldest first, for the streak card.
    week: [6, 5, 4, 3, 2, 1, 0].map((n) => addDays(today, -n)).map((day) => ({ day, studied: studied.has(day) })),
    today,
  };
}

// Hidden or reported questions keep their review rows but are not shown or counted.
const VISIBLE_QUEUE = 'review_queue rq JOIN questions q ON q.id = rq.question_id AND q.hidden = 0 AND q.reported = 0';

// Answers stay in the main process; the renderer only gets what it needs to draw the question.
const forRenderer = (q) => ({
  id: q.id, type: q.type, choices: JSON.parse(q.choices),
  prompt: q.type === 'dictation' ? null : q.prompt, speak: q.type === 'dictation' ? q.prompt : null,
});

function getLessonQuestions(db, lessonId) {
  return db.prepare('SELECT * FROM questions WHERE lesson_id = ? AND reported = 0 AND hidden = 0 ORDER BY order_index, id')
    .all(lessonId).map(forRenderer);
}

// Everything due up to and including `today` (local date), oldest due first.
function getReviewQuestions(db, today = localDate()) {
  return db.prepare(`SELECT q.* FROM ${VISIBLE_QUEUE} WHERE rq.due_date <= ? ORDER BY rq.due_date, q.id`)
    .all(today).map(forRenderer);
}

// Spaced repetition. stage 0 = due 1 day later, 1 = 3 days, 2 = 7 days.
// A wrong answer anywhere puts the question at stage 0, due tomorrow.
// In a review, a correct first try moves it up a stage; correct at stage 2 removes it.
// A retry (the second showing at the end of a session) is recorded but never changes the schedule.
const INTERVALS = [1, 3, 7];

function submitAnswer(db, questionId, userAnswer, { mode = 'lesson', retry = false, today = localDate() } = {}) {
  if (typeof userAnswer !== 'string') throw new Error('answer must be a string');
  const q = db.prepare('SELECT * FROM questions WHERE id = ?').get(questionId);
  if (!q) throw new Error('unknown question');
  const correct = grade(q, userAnswer);
  let schedule = null; // what happened to the review entry, for the result screen
  db.transaction(() => {
    db.prepare('INSERT INTO attempts (question_id, user_answer, is_correct) VALUES (?, ?, ?)').run(q.id, userAnswer, correct ? 1 : 0);
    if (retry) return;
    const entry = db.prepare('SELECT stage FROM review_queue WHERE question_id = ?').get(q.id);
    if (!correct) {
      db.prepare(`INSERT INTO review_queue (question_id, stage, due_date) VALUES (?, 0, ?)
                  ON CONFLICT(question_id) DO UPDATE SET stage = 0, due_date = excluded.due_date`).run(q.id, addDays(today, INTERVALS[0]));
      schedule = 'reset';
    } else if (mode === 'review' && entry) {
      if (entry.stage + 1 < INTERVALS.length) {
        db.prepare('UPDATE review_queue SET stage = ?, due_date = ? WHERE question_id = ?')
          .run(entry.stage + 1, addDays(today, INTERVALS[entry.stage + 1]), q.id);
        schedule = 'next';
      } else {
        db.prepare('DELETE FROM review_queue WHERE question_id = ?').run(q.id);
        schedule = 'done';
      }
    }
  })();
  return { correct, answer: q.answer, explanation: q.explanation, schedule };
}

// UTC 'YYYY-MM-DD HH:MM:SS', the same format CURRENT_TIMESTAMP writes. `now` lets tests and --today pick the day.
const utcStamp = (now) => now.toISOString().slice(0, 19).replace('T', ' ');

// Values come from the renderer: SQLite would store a non-number string and the CHECKs would not catch it.
function checkResult({ correctCount, totalCount, durationSec }) {
  if (![correctCount, totalCount].every(Number.isInteger) || !(durationSec >= 0)) throw new Error('invalid result');
}

function finishLesson(db, lessonId, result, now = new Date()) {
  checkResult(result);
  if (!Number.isInteger(lessonId)) throw new Error('invalid result');
  const xp = result.correctCount * XP_PER_CORRECT;
  db.prepare('INSERT INTO lesson_results (lesson_id, finished_at, xp, correct_count, total_count, duration_sec) VALUES (?, ?, ?, ?, ?, ?)')
    .run(lessonId, utcStamp(now), xp, result.correctCount, result.totalCount, Math.round(result.durationSec));
  return { xp, ...getStats(db, localDate(now)) };
}

function finishReview(db, result, now = new Date()) {
  checkResult(result);
  const xp = result.correctCount * XP_PER_CORRECT; // same rule as lessons: first-try correct answers
  db.prepare('INSERT INTO review_results (finished_at, xp, correct_count, total_count, duration_sec) VALUES (?, ?, ?, ?, ?)')
    .run(utcStamp(now), xp, result.correctCount, result.totalCount, Math.round(result.durationSec));
  return { xp, ...getStats(db, localDate(now)) };
}

// ---------- Settings ----------
const GOAL_CHOICES = [5, 10, 15];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// dailyGoalMinutes is null until onboarding picks one; reminderTime null = no reminder.
function getSettings(db) {
  const get = (key) => db.prepare('SELECT value FROM settings WHERE key = ?').pluck().get(key) ?? null;
  const goal = get('daily_goal_minutes');
  return { dailyGoalMinutes: goal === null ? null : Number(goal), reminderTime: get('reminder_time') };
}

// Values come from the renderer: only known keys with valid values are stored.
function setSettings(db, { dailyGoalMinutes, reminderTime } = {}) {
  const put = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  if (dailyGoalMinutes !== undefined) {
    if (!GOAL_CHOICES.includes(dailyGoalMinutes)) throw new Error('invalid daily goal');
    put.run('daily_goal_minutes', String(dailyGoalMinutes));
  }
  if (reminderTime !== undefined) {
    if (reminderTime === null) db.prepare("DELETE FROM settings WHERE key = 'reminder_time'").run();
    else if (TIME_RE.test(reminderTime)) put.run('reminder_time', reminderTime);
    else throw new Error('invalid reminder time');
  }
  return getSettings(db);
}

// Study history only. Content, settings and the report flags stay.
function resetProgress(db) {
  db.transaction(() => {
    for (const t of ['attempts', 'lesson_results', 'review_results', 'review_queue']) db.prepare(`DELETE FROM ${t}`).run();
  })();
}

// Reminder: once a day, at or after the set time, only if nothing was studied that day.
// `time` is the local 'HH:MM' now; `notifiedDay` is the day a reminder was last sent.
function reminderDue(db, { today, time, notifiedDay }) {
  const { reminderTime } = getSettings(db);
  if (!reminderTime || time < reminderTime || notifiedDay === today) return false;
  return db.prepare("SELECT count(*) FROM sessions WHERE date(finished_at, 'localtime') = ?").pluck().get(today) === 0;
}

// ---------- Stats screen ----------
// XP and study days come from `sessions` (lessons + reviews), the same source as the streak.
function getStatsDetail(db, today = localDate()) {
  // 40 days back covers both the last 7 days and the whole current month.
  const xpByDay = new Map(db.prepare(`SELECT date(finished_at, 'localtime') day, SUM(xp) xp FROM sessions
                                      WHERE date(finished_at, 'localtime') BETWEEN ? AND ? GROUP BY day`)
    .all(addDays(today, -40), today).map((r) => [r.day, r.xp]));
  const monthStart = `${today.slice(0, 8)}01`;
  const days = [];
  for (let d = monthStart; d.slice(0, 7) === today.slice(0, 7); d = addDays(d, 1)) days.push(d);
  // Every attempt counts, retries included: it is how often the type is answered right.
  const types = db.prepare(`SELECT q.type, count(*) total, SUM(a.is_correct) correct
                            FROM attempts a JOIN questions q ON q.id = a.question_id GROUP BY q.type`).all();
  const byType = new Map(types.map((t) => [t.type, t]));
  return {
    today,
    week: [6, 5, 4, 3, 2, 1, 0].map((n) => addDays(today, -n)).map((day) => ({ day, xp: xpByDay.get(day) ?? 0 })),
    types: ['meaning', 'word_order', 'fill_blank', 'dictation', 'translate']
      .map((type) => ({ type, total: byType.get(type)?.total ?? 0, correct: byType.get(type)?.correct ?? 0 })),
    month: days.map((day) => ({ day, studied: xpByDay.has(day) })), // a 0-XP session still has a row: it counts
  };
}

module.exports = {
  localDate, addDays, readSeed, syncSeed, getPath, getStats, getLessonQuestions, getReviewQuestions,
  submitAnswer, finishLesson, finishReview, streakFrom,
  getSettings, setSettings, resetProgress, reminderDue, getStatsDetail, utcStamp,
};
