-- Turns `trial_bookings` into a general `lessons` table (see docs/plans/0001-refonte-lecons.md).
-- The table is renamed, not copied: ids and the foreign keys from lesson_homework,
-- lesson_vocabulary and notifications are preserved.

ALTER TABLE trial_bookings RENAME TO lessons;
ALTER INDEX trial_bookings_pkey RENAME TO lessons_pkey;
ALTER TABLE lessons RENAME CONSTRAINT trial_bookings_teacher_id_fkey TO lessons_teacher_id_fkey;
ALTER TABLE lessons RENAME CONSTRAINT trial_bookings_student_id_fkey TO lessons_student_id_fkey;
ALTER TABLE lessons RENAME CONSTRAINT trial_bookings_check TO lessons_time_order_check;
ALTER TABLE lessons RENAME CONSTRAINT trial_bookings_video_url_check TO lessons_video_url_check;

-- Trial-only data moves to its own table.
CREATE TABLE trial_details (
  lesson_id UUID PRIMARY KEY REFERENCES lessons(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('beginner', 'elementary', 'intermediate', 'upper_intermediate', 'advanced', 'unsure')),
  goal TEXT NOT NULL,
  cancellation_token_hash CHAR(64) NOT NULL UNIQUE
);
INSERT INTO trial_details (lesson_id, full_name, email, level, goal, cancellation_token_hash)
SELECT id, full_name, email, level, goal, cancellation_token_hash FROM lessons;

-- Status: attendance becomes part of the lesson state.
ALTER TABLE lessons DROP CONSTRAINT trial_bookings_no_overlap;
DROP INDEX trial_bookings_active_slots_idx;
CREATE TYPE lesson_status AS ENUM ('scheduled', 'cancelled', 'completed', 'no_show');
ALTER TABLE lessons ALTER COLUMN status DROP DEFAULT;
ALTER TABLE lessons ALTER COLUMN status TYPE lesson_status USING (
  CASE
    WHEN status::text = 'cancelled' THEN 'cancelled'
    WHEN attendance_status = 'present' THEN 'completed'
    WHEN attendance_status = 'absent' THEN 'no_show'
    ELSE 'scheduled'
  END
)::lesson_status;
ALTER TABLE lessons ALTER COLUMN status SET DEFAULT 'scheduled';
DROP TYPE booking_status;

CREATE TYPE lesson_kind AS ENUM ('trial', 'paid');
ALTER TABLE lessons
  ADD COLUMN kind lesson_kind NOT NULL DEFAULT 'trial',
  ADD COLUMN cancelled_by TEXT CHECK (cancelled_by IN ('student', 'guardian', 'teacher', 'system')),
  ADD COLUMN late_cancellation BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN rescheduled_from_id UUID REFERENCES lessons(id) ON DELETE SET NULL,
  ADD COLUMN completed_at TIMESTAMPTZ,
  ADD COLUMN shared_notes TEXT CHECK (shared_notes IS NULL OR char_length(shared_notes) <= 4000);
-- New rows must say what kind of lesson they are.
ALTER TABLE lessons ALTER COLUMN kind DROP DEFAULT;

-- Existing notes were teacher-only (ADR 0001): they stay private.
ALTER TABLE lessons RENAME COLUMN lesson_notes TO private_notes;
ALTER TABLE lessons ADD CONSTRAINT lessons_private_notes_length CHECK (private_notes IS NULL OR char_length(private_notes) <= 4000);

UPDATE lessons SET completed_at = ends_at WHERE status IN ('completed', 'no_show');
UPDATE lessons SET cancelled_at = COALESCE(cancelled_at, created_at) WHERE status = 'cancelled';

ALTER TABLE lessons
  DROP COLUMN attendance_status,
  DROP COLUMN full_name,
  DROP COLUMN email,
  DROP COLUMN level,
  DROP COLUMN goal,
  DROP COLUMN cancellation_token_hash;

ALTER TABLE lessons
  ADD CONSTRAINT lessons_paid_needs_student CHECK (kind = 'trial' OR student_id IS NOT NULL),
  ADD CONSTRAINT lessons_cancelled_state CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL)),
  ADD CONSTRAINT lessons_finished_state CHECK ((status IN ('completed', 'no_show')) = (completed_at IS NOT NULL)),
  ADD CONSTRAINT lessons_no_overlap
    EXCLUDE USING gist (teacher_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
    WHERE (status <> 'cancelled');

CREATE INDEX lessons_teacher_active_idx ON lessons (teacher_id, starts_at) WHERE status <> 'cancelled';
CREATE INDEX lessons_student_idx ON lessons (student_id, starts_at);
