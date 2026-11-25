ALTER TABLE teacher_availability_rules DROP CONSTRAINT IF EXISTS teacher_availability_rules_weekday_check;
ALTER TABLE teacher_availability_rules ADD CONSTRAINT teacher_availability_rules_weekday_check CHECK (weekday BETWEEN 0 AND 6);

CREATE TABLE teacher_unavailabilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES teacher_profiles(id) ON DELETE CASCADE,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (reason IS NULL OR char_length(reason) <= 300)
);
CREATE INDEX teacher_unavailabilities_range_idx ON teacher_unavailabilities (teacher_id, starts_at, ends_at);

ALTER TABLE trial_bookings
  ADD COLUMN IF NOT EXISTS video_url TEXT,
  ADD COLUMN IF NOT EXISTS attendance_status TEXT NOT NULL DEFAULT 'pending' CHECK (attendance_status IN ('pending', 'present', 'absent')),
  ADD COLUMN IF NOT EXISTS lesson_notes TEXT;
ALTER TABLE trial_bookings
  ADD CONSTRAINT trial_bookings_video_url_check CHECK (video_url IS NULL OR video_url ~* '^https://') NOT VALID;

CREATE TABLE lesson_homework (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lesson_id UUID NOT NULL REFERENCES trial_bookings(id) ON DELETE CASCADE,
  teacher_id UUID NOT NULL REFERENCES teacher_profiles(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 2 AND 160),
  instructions TEXT NOT NULL CHECK (char_length(instructions) BETWEEN 2 AND 2000),
  due_at DATE,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX lesson_homework_student_idx ON lesson_homework (student_id, completed_at, due_at);

CREATE TABLE lesson_vocabulary (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lesson_id UUID NOT NULL REFERENCES trial_bookings(id) ON DELETE CASCADE,
  teacher_id UUID NOT NULL REFERENCES teacher_profiles(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  term TEXT NOT NULL CHECK (char_length(term) BETWEEN 1 AND 160),
  definition TEXT NOT NULL CHECK (char_length(definition) BETWEEN 1 AND 600),
  example TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (example IS NULL OR char_length(example) <= 1000)
);
CREATE INDEX lesson_vocabulary_student_idx ON lesson_vocabulary (student_id, reviewed_at, created_at DESC);
