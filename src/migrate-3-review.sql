-- v3: review sessions. A review is not tied to one lesson, so it gets its own table;
-- `sessions` combines both so XP, daily minutes and the streak count review-only days.

CREATE TABLE review_results (
  id            INTEGER PRIMARY KEY,
  finished_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  xp            INTEGER NOT NULL CHECK (xp >= 0),
  correct_count INTEGER NOT NULL CHECK (correct_count >= 0),
  total_count   INTEGER NOT NULL CHECK (total_count >= correct_count),
  duration_sec  INTEGER NOT NULL CHECK (duration_sec >= 0)
);

CREATE VIEW sessions AS
  SELECT finished_at, xp, duration_sec FROM lesson_results
  UNION ALL
  SELECT finished_at, xp, duration_sec FROM review_results;
