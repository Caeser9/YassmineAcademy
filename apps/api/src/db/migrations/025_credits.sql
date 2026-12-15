-- Session credits and announced absences. See docs/plans/0003-services-et-paiements.md.
-- One credit = one session of a given service and format, or of school support at a given level.

-- Sessions that took place before credits existed are never counted.
ALTER TABLE lessons
  ADD COLUMN uses_credits BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN credits_settled_at TIMESTAMPTZ;
UPDATE lessons SET uses_credits = FALSE WHERE starts_at <= now();
CREATE INDEX lessons_credits_due_idx ON lessons (ends_at) WHERE uses_credits AND credits_settled_at IS NULL AND class_id IS NOT NULL;

-- One row per student and session, only once there is something to say.
CREATE TABLE lesson_attendance (
  lesson_id UUID NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Told by the student or their guardian before the session.
  announced_at TIMESTAMPTZ,
  announced_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT CHECK (char_length(reason) BETWEEN 1 AND 300),
  -- Recorded by the teacher. A NULL "charged" follows the rule (see credits.service.ts).
  attended BOOLEAN,
  charged BOOLEAN,
  PRIMARY KEY (lesson_id, student_id)
);
CREATE INDEX lesson_attendance_student_idx ON lesson_attendance (student_id);

-- Append-only ledger: a balance is the sum of its entries, a mistake is fixed by a new entry.
CREATE TABLE credit_entries (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  service_id UUID REFERENCES services(id) ON DELETE RESTRICT,
  school_stage school_stage,
  format class_format NOT NULL,
  delta SMALLINT NOT NULL CHECK (delta <> 0 AND delta BETWEEN -100 AND 100),
  kind TEXT NOT NULL CHECK (kind IN ('manual', 'session')),
  lesson_id UUID REFERENCES lessons(id) ON DELETE RESTRICT,
  note TEXT CHECK (char_length(note) BETWEEN 1 AND 300),
  created_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  -- Sent by the form, so a repeated click adds the credits once.
  request_id UUID UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT credit_entries_target CHECK (
    (service_id IS NOT NULL AND school_stage IS NULL)
    OR (service_id IS NULL AND school_stage IS NOT NULL AND format = 'group')
  ),
  CONSTRAINT credit_entries_source CHECK ((kind = 'session') = (lesson_id IS NOT NULL))
);
CREATE INDEX credit_entries_student_idx ON credit_entries (student_id, id DESC);
CREATE INDEX credit_entries_lesson_idx ON credit_entries (lesson_id) WHERE lesson_id IS NOT NULL;

CREATE FUNCTION credit_entries_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'credit entries are append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER credit_entries_append_only BEFORE UPDATE OR DELETE ON credit_entries
  FOR EACH ROW EXECUTE FUNCTION credit_entries_append_only();
