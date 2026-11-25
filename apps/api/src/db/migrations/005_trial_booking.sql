CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TYPE booking_status AS ENUM ('confirmed', 'cancelled');

CREATE TABLE teacher_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  display_name TEXT NOT NULL DEFAULT 'Yassmine Academy',
  time_zone TEXT NOT NULL DEFAULT 'Africa/Tunis',
  trial_duration_minutes SMALLINT NOT NULL DEFAULT 60 CHECK (trial_duration_minutes = 60),
  booking_lead_hours SMALLINT NOT NULL DEFAULT 24 CHECK (booking_lead_hours >= 1 AND booking_lead_hours <= 168),
  cancellation_notice_hours SMALLINT NOT NULL DEFAULT 12 CHECK (cancellation_notice_hours >= 1 AND cancellation_notice_hours <= 168),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX teacher_profiles_one_default_idx
  ON teacher_profiles (is_default) WHERE is_default = TRUE;

INSERT INTO teacher_profiles (is_default)
SELECT TRUE
WHERE NOT EXISTS (SELECT 1 FROM teacher_profiles WHERE is_default = TRUE);

CREATE TABLE teacher_availability_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES teacher_profiles(id) ON DELETE CASCADE,
  weekday SMALLINT NOT NULL CHECK (weekday BETWEEN 1 AND 6),
  starts_at TIME NOT NULL DEFAULT '10:00',
  ends_at TIME NOT NULL DEFAULT '18:00',
  CHECK (ends_at > starts_at),
  UNIQUE (teacher_id, weekday, starts_at, ends_at)
);

INSERT INTO teacher_availability_rules (teacher_id, weekday, starts_at, ends_at)
SELECT id, weekday, '10:00'::time, '18:00'::time
FROM teacher_profiles
CROSS JOIN generate_series(1, 6) AS weekday
WHERE is_default = TRUE
ON CONFLICT DO NOTHING;

CREATE TABLE trial_bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES teacher_profiles(id) ON DELETE RESTRICT,
  student_id UUID REFERENCES users(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('beginner', 'elementary', 'intermediate', 'upper_intermediate', 'advanced', 'unsure')),
  goal TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  status booking_status NOT NULL DEFAULT 'confirmed',
  cancellation_token_hash CHAR(64) NOT NULL UNIQUE,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);

ALTER TABLE trial_bookings ADD CONSTRAINT trial_bookings_no_overlap
  EXCLUDE USING gist (teacher_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
  WHERE (status = 'confirmed');

CREATE INDEX trial_bookings_active_slots_idx ON trial_bookings (teacher_id, starts_at)
  WHERE status = 'confirmed';
