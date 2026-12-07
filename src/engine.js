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
  const days = db.prepare("SELECT DISTINCT date(finished_at, 'localtime') d FROM lesson_results").pluck().all();
  const todayRow = db.prepare(`SELECT COALESCE(SUM(xp), 0) xp, COALESCE(SUM(duration_sec), 0) sec
                               FROM lesson_results WHERE date(finished_at, 'localtime') = ?`).get(today);
  const goal = db.prepare("SELECT value FROM settings WHERE key = 'daily_goal_minutes'").pluck().get();
  const studied = new Set(days);
  // Hidden questions keep their review rows but are not counted: they can no longer be shown.
  const visibleQueue = 'review_queue rq JOIN questions q ON q.id = rq.question_id AND q.hidden = 0';
  const reviewDue = db.prepare(`SELECT count(*) FROM ${visibleQueue} WHERE rq.due_date <= ?`).pluck().get(today);
  const upcoming = db.prepare(`SELECT rq.due_date day, count(*) count FROM ${visibleQueue} WHERE rq.due_date > ?
                               GROUP BY rq.due_date ORDER BY rq.due_date LIMIT 1`).get(today);
  return {
    totalXp: db.prepare('SELECT COALESCE(SUM(xp), 0) FROM lesson_results').pluck().get(),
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

// Answers stay in the main process; the renderer only gets what it needs to draw the question.
function getLessonQuestions(db, lessonId) {
  return db.prepare('SELECT id, type, prompt, choices FROM questions WHERE lesson_id = ? AND reported = 0 AND hidden = 0 ORDER BY order_index, id')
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

module.exports = { localDate, addDays, readSeed, syncSeed, getPath, getStats, getLessonQuestions, submitAnswer, finishLesson, streakFrom };
