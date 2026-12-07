// Demo and test records: lessons and reviews played through the real engine on the N days before `today`,
// so XP, attempts, the streak and the review schedule look like real use.
// Used by `npm start -- --today=YYYY-MM-DD --fill-days=N` and the settings button "시연용 기록 넣기".
// Days 9 and 14 back are skipped, so the streak is 8 days (n = 1..8) when N >= 9.
const e = require('./engine');

const MISS_RATE = { meaning: 0.1, fill_blank: 0.2, word_order: 0.3, dictation: 0.4, translate: 0.5 };
const SKIP = new Set([9, 14]);

function fillHistory(db, today, days) {
  if (db.prepare('SELECT count(*) FROM sessions').pluck().get() > 0) return 0; // only into an empty record
  const lessons = e.getPath(db).flatMap((u) => u.lessons);
  const answerOf = db.prepare('SELECT answer FROM questions WHERE id = ?').pluck();
  // Fixed pattern: harder types are missed more often.
  const isRight = (q, n, i, rate) => ((q.id * 7 + n * 3 + i) % 20) / 20 >= rate;
  const at = (day, hh) => new Date(`${day}T${hh}:00:00`);
  let played = 0;
  for (let n = days; n >= 1; n--) {
    if (SKIP.has(n)) continue;
    const day = e.addDays(today, -n);

    // Review first, like a real day: what is due moves along the 1 -> 3 -> 7 day schedule.
    const due = e.getReviewQuestions(db, day);
    if (due.length) {
      let correct = 0;
      due.forEach((q, i) => {
        const right = isRight(q, n, i, 0.2);
        e.submitAnswer(db, q.id, right ? answerOf.get(q.id) : 'x', { mode: 'review', today: day });
        if (right) correct++;
      });
      e.finishReview(db, { correctCount: correct, totalCount: due.length, durationSec: 30 * due.length }, at(day, '11'));
    }

    const lesson = lessons[played % lessons.length];
    const questions = e.getLessonQuestions(db, lesson.id);
    let correct = 0;
    questions.forEach((q, i) => {
      const right = isRight(q, n, i, MISS_RATE[q.type]);
      e.submitAnswer(db, q.id, right ? answerOf.get(q.id) : 'x', { today: day });
      if (right) correct++;
    });
    e.finishLesson(db, lesson.id, { correctCount: correct, totalCount: questions.length, durationSec: 180 + 40 * (n % 4) }, at(day, '12'));
    played++;
  }
  return played;
}

// Settings button: replace whatever is there with two weeks of demo records.
function fillDemo(db, today) {
  e.resetProgress(db);
  return fillHistory(db, today, 14);
}

module.exports = { fillHistory, fillDemo };
