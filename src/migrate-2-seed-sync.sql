-- v2: stable ids from data/seed so content can be updated in place (see engine.syncSeed).
-- hidden = 1: removed from data/seed. The row stays so attempts, results and the review queue keep their history.

ALTER TABLE units ADD COLUMN seed_id TEXT;
ALTER TABLE units ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1));
ALTER TABLE lessons ADD COLUMN seed_id TEXT;
ALTER TABLE lessons ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1));
ALTER TABLE questions ADD COLUMN seed_id TEXT;
ALTER TABLE questions ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1));
ALTER TABLE questions ADD COLUMN order_index INTEGER NOT NULL DEFAULT 0;

-- Rows from v1 were imported in seed order, so their position is their seed id (u1, u1-l2, u1-l2-q5).
UPDATE units SET seed_id = 'u' || order_index;
UPDATE lessons SET seed_id = (SELECT u.seed_id FROM units u WHERE u.id = lessons.unit_id) || '-l' || order_index;
UPDATE questions SET order_index = (SELECT count(*) FROM questions q WHERE q.lesson_id = questions.lesson_id AND q.id <= questions.id);
UPDATE questions SET seed_id = (SELECT l.seed_id FROM lessons l WHERE l.id = questions.lesson_id) || '-q' || order_index;

CREATE UNIQUE INDEX idx_units_seed ON units(seed_id);
CREATE UNIQUE INDEX idx_lessons_seed ON lessons(seed_id);
CREATE UNIQUE INDEX idx_questions_seed ON questions(seed_id);
