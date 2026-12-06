-- Student tracks, classes with a weekly schedule, and course plans unlocked session by session.
-- See docs/plans/0002-classes-et-programmes.md.

CREATE TYPE student_track AS ENUM ('support', 'training');
CREATE TYPE school_stage AS ENUM ('primary', 'middle', 'secondary');
CREATE TYPE class_format AS ENUM ('group', 'individual');

-- Support (school help) students give their school stage; training students their preferred format.
ALTER TABLE users
  ADD COLUMN track student_track,
  ADD COLUMN school_stage school_stage,
  ADD COLUMN preferred_format class_format,
  ADD CONSTRAINT users_track_details CHECK (
    (track IS NULL AND school_stage IS NULL AND preferred_format IS NULL)
    OR (track = 'support' AND school_stage IS NOT NULL AND preferred_format IS NULL)
    OR (track = 'training' AND school_stage IS NULL AND preferred_format IS NOT NULL)
  );

CREATE TABLE classes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES teacher_profiles(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  track student_track NOT NULL,
  format class_format NOT NULL,
  school_stage school_stage,
  capacity SMALLINT NOT NULL,
  starts_on DATE NOT NULL,
  ends_on DATE NOT NULL,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT classes_dates CHECK (ends_on >= starts_on AND ends_on <= starts_on + 400),
  -- School support: groups of up to 10. Training: groups of up to 4, or one-to-one.
  CONSTRAINT classes_shape CHECK (
    (track = 'support' AND format = 'group' AND school_stage IS NOT NULL AND capacity BETWEEN 1 AND 10)
    OR (track = 'training' AND format = 'group' AND school_stage IS NULL AND capacity BETWEEN 1 AND 4)
    OR (track = 'training' AND format = 'individual' AND school_stage IS NULL AND capacity = 1)
  )
);
CREATE INDEX classes_teacher_idx ON classes (teacher_id) WHERE archived_at IS NULL;

CREATE TABLE class_schedule_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  weekday SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time TIME NOT NULL,
  duration_minutes SMALLINT NOT NULL CHECK (duration_minutes BETWEEN 30 AND 240),
  UNIQUE (class_id, weekday, start_time)
);

CREATE TABLE class_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at TIMESTAMPTZ,
  CHECK (left_at IS NULL OR left_at >= joined_at)
);
-- One active class per student.
CREATE UNIQUE INDEX class_members_one_active_class ON class_members (student_id) WHERE left_at IS NULL;
CREATE INDEX class_members_class_idx ON class_members (class_id) WHERE left_at IS NULL;

-- Capacity, open class and matching track are checked in the database; locking the
-- class row serializes concurrent additions so a class can never exceed its capacity.
CREATE FUNCTION class_members_guard() RETURNS trigger AS $$
DECLARE
  target classes%ROWTYPE;
  active_count INTEGER;
  student_role user_role;
  student_track_value student_track;
BEGIN
  IF NEW.left_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO target FROM classes WHERE id = NEW.class_id FOR UPDATE;
  IF target.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'class is archived' USING ERRCODE = '23514', CONSTRAINT = 'class_members_open_class';
  END IF;
  SELECT count(*) INTO active_count FROM class_members
   WHERE class_id = NEW.class_id AND left_at IS NULL AND id <> NEW.id;
  IF active_count >= target.capacity THEN
    RAISE EXCEPTION 'class is full' USING ERRCODE = '23514', CONSTRAINT = 'class_members_capacity';
  END IF;
  SELECT role, track INTO student_role, student_track_value FROM users WHERE id = NEW.student_id;
  IF student_role <> 'student' OR student_track_value IS DISTINCT FROM target.track THEN
    RAISE EXCEPTION 'student track does not match the class' USING ERRCODE = '23514', CONSTRAINT = 'class_members_track';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER class_members_guard
  BEFORE INSERT OR UPDATE OF class_id, left_at ON class_members
  FOR EACH ROW EXECUTE FUNCTION class_members_guard();

-- Class sessions are paid lessons attached to a class instead of a single student.
ALTER TABLE lessons ADD COLUMN class_id UUID REFERENCES classes(id) ON DELETE RESTRICT;
ALTER TABLE lessons DROP CONSTRAINT lessons_paid_needs_student;
ALTER TABLE lessons ADD CONSTRAINT lessons_paid_needs_audience
  CHECK (kind = 'trial' OR student_id IS NOT NULL OR class_id IS NOT NULL);
CREATE INDEX lessons_class_idx ON lessons (class_id, starts_at) WHERE class_id IS NOT NULL;

-- Course plan: titles are always visible to members; unit N opens after the class's N-th finished session.
CREATE TABLE course_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 1),
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 160),
  body TEXT CHECK (body IS NULL OR char_length(body) <= 20000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT course_units_position_unique UNIQUE (class_id, position) DEFERRABLE INITIALLY IMMEDIATE
);

CREATE TABLE course_unit_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id UUID NOT NULL REFERENCES course_units(id) ON DELETE CASCADE,
  original_name TEXT NOT NULL CHECK (char_length(original_name) BETWEEN 1 AND 200),
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 20971520),
  storage_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX course_unit_files_unit_idx ON course_unit_files (unit_id);
