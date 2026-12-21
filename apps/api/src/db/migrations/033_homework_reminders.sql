-- When the student was reminded, the day before the due date, of a homework not confirmed yet.
-- Written before sending, so the reminder is never sent twice.
ALTER TABLE lesson_homework ADD COLUMN reminded_at TIMESTAMPTZ;
CREATE INDEX lesson_homework_reminder_idx ON lesson_homework (due_at)
  WHERE completed_at IS NULL AND reminded_at IS NULL AND due_at IS NOT NULL;
