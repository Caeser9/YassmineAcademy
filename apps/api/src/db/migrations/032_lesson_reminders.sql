-- Reminders sent before a session: "day" (24 h before) and "hour" (1 h before).
-- The row is written before sending, so nobody gets the same reminder twice.
CREATE TABLE lesson_reminders (
  lesson_id UUID NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('day', 'hour')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (lesson_id, student_id, kind)
);
