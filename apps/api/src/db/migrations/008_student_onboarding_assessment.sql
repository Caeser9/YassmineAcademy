ALTER TABLE users ADD COLUMN IF NOT EXISTS first_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_profile_completed_at TIMESTAMPTZ;

ALTER TABLE users ADD CONSTRAINT users_first_name_length
  CHECK (first_name IS NULL OR char_length(btrim(first_name)) BETWEEN 2 AND 80);
ALTER TABLE users ADD CONSTRAINT users_last_name_length
  CHECK (last_name IS NULL OR char_length(btrim(last_name)) BETWEEN 2 AND 80);

CREATE TABLE level_assessments (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  score SMALLINT NOT NULL CHECK (score BETWEEN 0 AND 10),
  estimated_level TEXT NOT NULL CHECK (estimated_level IN ('beginner', 'elementary', 'intermediate', 'upper_intermediate', 'advanced')),
  answers JSONB NOT NULL,
  focus_areas TEXT[] NOT NULL CHECK (cardinality(focus_areas) BETWEEN 1 AND 4),
  additional_needs TEXT NOT NULL DEFAULT '',
  completed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX level_assessments_completed_idx ON level_assessments (completed_at DESC);
