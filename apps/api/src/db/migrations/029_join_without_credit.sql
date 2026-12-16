-- A student without credit cannot join a class session, unless the teacher allows that session.
ALTER TABLE lesson_attendance
  ADD COLUMN join_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  -- Set once, when the session is counted: the student had no access, so it costs nothing.
  ADD COLUMN locked_out BOOLEAN NOT NULL DEFAULT FALSE;
