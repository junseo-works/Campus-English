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

// Same JSON shape as data/seed/*.json; reused in week 3 for Claude-generated units.
function insertUnit(db, { unit, lessons }) {
  db.transaction(() => {
    const order = db.prepare('SELECT COALESCE(MAX(order_index), 0) + 1 n FROM units').get().n;
    const unitId = db.prepare('INSERT INTO units (order_index, title, topic) VALUES (?, ?, ?)')
      .run(order, unit.title, unit.topic).lastInsertRowid;
    const insLesson = db.prepare('INSERT INTO lessons (unit_id, order_index, title) VALUES (?, ?, ?)');
    const insQ = db.prepare(`INSERT INTO questions (lesson_id, type, prompt, choices, answer, accepted_answers, explanation)
                             VALUES (?, ?, ?, ?, ?, ?, ?)`);
    lessons.forEach((l, i) => {
      const lessonId = insLesson.run(unitId, i + 1, l.title).lastInsertRowid;
      for (const q of l.questions) {
        insQ.run(lessonId, q.type, q.prompt, q.choices ? JSON.stringify(q.choices) : null, q.answer,
          q.accepted_answers ? JSON.stringify(q.accepted_answers) : null, q.explanation ?? null);
      }
    });
  })();
}

function seedIfEmpty(db, dir) {
  if (db.prepare('SELECT count(*) n FROM units').get().n > 0) return;
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    insertUnit(db, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  }
}

// Units with lessons in path order. A lesson is unlocked if it is the first one or the previous one is done.
function getPath(db) {
  const rows = db.prepare(`
    SELECT u.id unit_id, u.title unit_title, l.id, l.title,
           EXISTS (SELECT 1 FROM lesson_results r WHERE r.lesson_id = l.id) done
    FROM lessons l JOIN units u ON u.id = l.unit_id
    ORDER BY u.order_index, l.order_index`).all();
  const units = [];
  rows.forEach((r, i) => {
    if (units.at(-1)?.id !== r.unit_id) units.push({ id: r.unit_id, title: r.unit_title, lessons: [] });
    units.at(-1).lessons.push({ id: r.id, title: r.title, done: !!r.done, unlocked: i === 0 || !!rows[i - 1].done });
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
  const days = db.prepare("SELECT DISTINCT date(finished_at, 'localtime') d FROM lesson_results").pluck().all();
  const todayRow = db.prepare(`SELECT COALESCE(SUM(xp), 0) xp, COALESCE(SUM(duration_sec), 0) sec
                               FROM lesson_results WHERE date(finished_at, 'localtime') = ?`).get(today);
  const goal = db.prepare("SELECT value FROM settings WHERE key = 'daily_goal_minutes'").pluck().get();
  return {
    totalXp: db.prepare('SELECT COALESCE(SUM(xp), 0) FROM lesson_results').pluck().get(),
    todayXp: todayRow.xp,
    todayMinutes: Math.floor(todayRow.sec / 60),
    dailyGoalMinutes: Number(goal) || DEFAULT_DAILY_GOAL_MIN,
    streak: streakFrom(days, today),
    reviewDue: db.prepare('SELECT count(*) FROM review_queue WHERE due_date <= ?').pluck().get(today),
  };
}

// Answers stay in the main process; the renderer only gets what it needs to draw the question.
function getLessonQuestions(db, lessonId) {
  return db.prepare('SELECT id, type, prompt, choices FROM questions WHERE lesson_id = ? AND reported = 0 ORDER BY id')
    .all(lessonId)
    .map((q) => ({ ...q, prompt: q.type === 'dictation' ? null : q.prompt, speak: q.type === 'dictation' ? q.prompt : null, choices: JSON.parse(q.choices) }));
}

function submitAnswer(db, questionId, userAnswer, today = localDate()) {
  if (typeof userAnswer !== 'string') throw new Error('answer must be a string');
  const q = db.prepare('SELECT * FROM questions WHERE id = ?').get(questionId);
  if (!q) throw new Error('unknown question');
  const correct = grade(q, userAnswer);
  db.transaction(() => {
    db.prepare('INSERT INTO attempts (question_id, user_answer, is_correct) VALUES (?, ?, ?)').run(q.id, userAnswer, correct ? 1 : 0);
    if (!correct) {
      // Wrong answer (re)starts the 1/3/7-day cycle tomorrow.
      db.prepare(`INSERT INTO review_queue (question_id, stage, due_date) VALUES (?, 0, ?)
                  ON CONFLICT(question_id) DO UPDATE SET stage = 0, due_date = excluded.due_date`).run(q.id, addDays(today, 1));
    }
  })();
  return { correct, answer: q.answer, explanation: q.explanation };
}

function finishLesson(db, lessonId, { correctCount, totalCount, durationSec }) {
  // Values come from the renderer: SQLite would store a non-number string and the CHECKs would not catch it.
  if (![lessonId, correctCount, totalCount].every(Number.isInteger) || !(durationSec >= 0)) throw new Error('invalid lesson result');
  const xp = correctCount * XP_PER_CORRECT;
  db.prepare('INSERT INTO lesson_results (lesson_id, xp, correct_count, total_count, duration_sec) VALUES (?, ?, ?, ?, ?)')
    .run(lessonId, xp, correctCount, totalCount, Math.round(durationSec));
  return { xp, ...getStats(db) };
}

module.exports = { localDate, addDays, insertUnit, seedIfEmpty, getPath, getStats, getLessonQuestions, submitAnswer, finishLesson, streakFrom };
