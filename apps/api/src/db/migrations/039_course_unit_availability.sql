ALTER TABLE course_units ADD COLUMN availability TEXT NOT NULL DEFAULT 'automatic'
  CHECK (availability IN ('automatic', 'open', 'locked'));
