ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'guardian';

CREATE TABLE student_guardians (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  guardian_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  relationship TEXT CHECK (relationship IS NULL OR char_length(btrim(relationship)) BETWEEN 2 AND 60),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'declined')),
  consented_at TIMESTAMPTZ,
  terms_version TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  UNIQUE (guardian_id, student_id)
);

CREATE INDEX student_guardians_guardian_active_idx
  ON student_guardians (guardian_id) WHERE status = 'active';
CREATE INDEX student_guardians_student_active_idx
  ON student_guardians (student_id) WHERE status = 'active';
CREATE INDEX student_guardians_student_pending_idx
  ON student_guardians (student_id) WHERE status = 'pending';
