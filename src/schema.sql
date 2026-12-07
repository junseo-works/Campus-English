-- Time rules: *_at columns are UTC ('YYYY-MM-DD HH:MM:SS' from CURRENT_TIMESTAMP).
-- "Which day" (streak, daily goal, due_date) is always the user's LOCAL date:
--   date(finished_at, 'localtime')        -> local day of a lesson
--   date('now', 'localtime', '+3 days')   -> due_date value
-- due_date is stored already as a local 'YYYY-MM-DD'.

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE units (
  id          INTEGER PRIMARY KEY,
  order_index INTEGER NOT NULL UNIQUE,
  title       TEXT NOT NULL,
  topic       TEXT NOT NULL
);

CREATE TABLE lessons (
  id          INTEGER PRIMARY KEY,
  unit_id     INTEGER NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  order_index INTEGER NOT NULL,
  title       TEXT NOT NULL,
  UNIQUE (unit_id, order_index)
);

CREATE TABLE questions (
  id          INTEGER PRIMARY KEY,
  lesson_id   INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN ('meaning', 'word_order', 'fill_blank', 'dictation', 'translate')),
  prompt      TEXT NOT NULL,
  choices     TEXT CHECK (choices IS NULL OR json_valid(choices)), -- JSON array
  answer      TEXT NOT NULL, -- shown to the user as the model answer
  accepted_answers TEXT CHECK (accepted_answers IS NULL OR json_valid(accepted_answers)), -- other correct answers, JSON array
  explanation TEXT,
  reported    INTEGER NOT NULL DEFAULT 0 CHECK (reported IN (0, 1))
);

CREATE TABLE attempts (
  id          INTEGER PRIMARY KEY,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  user_answer TEXT NOT NULL,
  is_correct  INTEGER NOT NULL CHECK (is_correct IN (0, 1)),
  answered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE lesson_results (
  id            INTEGER PRIMARY KEY,
  lesson_id     INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  finished_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  xp            INTEGER NOT NULL CHECK (xp >= 0),
  correct_count INTEGER NOT NULL CHECK (correct_count >= 0),
  total_count   INTEGER NOT NULL CHECK (total_count >= correct_count),
  duration_sec  INTEGER NOT NULL CHECK (duration_sec >= 0)
);

-- Spaced repetition: stage 0 -> +1 day, 1 -> +3 days, 2 -> +7 days; correct at stage 2 deletes the row.
CREATE TABLE review_queue (
  question_id INTEGER PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
  stage       INTEGER NOT NULL CHECK (stage IN (0, 1, 2)),
  due_date    TEXT NOT NULL CHECK (due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);

CREATE INDEX idx_attempts_question ON attempts(question_id);
CREATE INDEX idx_results_lesson ON lesson_results(lesson_id);
CREATE INDEX idx_review_due ON review_queue(due_date);
