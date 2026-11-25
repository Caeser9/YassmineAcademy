ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS learning_goal TEXT;

ALTER TABLE users ADD CONSTRAINT users_display_name_length
  CHECK (display_name IS NULL OR char_length(btrim(display_name)) BETWEEN 2 AND 120);
ALTER TABLE users ADD CONSTRAINT users_learning_goal_length
  CHECK (learning_goal IS NULL OR char_length(btrim(learning_goal)) BETWEEN 2 AND 500);
