-- Students see the groups open to them, ask to join one, and say when they are free.

-- A NULL level means the class welcomes every level. School support classes use school_stage.
-- Existing classes stay private until the teacher opens them.
ALTER TABLE classes
  ADD COLUMN level TEXT CHECK (level IN ('beginner', 'elementary', 'intermediate', 'upper_intermediate', 'advanced')),
  ADD COLUMN open_to_requests BOOLEAN NOT NULL DEFAULT FALSE,
  ADD CONSTRAINT classes_level_track CHECK (level IS NULL OR track = 'training'),
  ADD CONSTRAINT classes_open_group CHECK (NOT open_to_requests OR format = 'group');

CREATE TABLE class_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- The student, or the guardian of a managed child.
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  message TEXT CHECK (char_length(message) BETWEEN 1 AND 300),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  CHECK ((status = 'pending') = (resolved_at IS NULL))
);
CREATE UNIQUE INDEX class_requests_one_pending ON class_requests (class_id, student_id) WHERE status = 'pending';
CREATE INDEX class_requests_student_idx ON class_requests (student_id, created_at DESC);

-- Weekly times when a student is free, on the academy's clock (the teacher's time zone), like class times.
CREATE TABLE student_availability (
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  weekday SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  starts_at TIME NOT NULL,
  ends_at TIME NOT NULL,
  PRIMARY KEY (student_id, weekday, starts_at),
  CHECK (ends_at > starts_at)
);
