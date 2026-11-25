ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_path TEXT;

ALTER TABLE users ADD CONSTRAINT users_avatar_path_format
  CHECK (avatar_path IS NULL OR avatar_path ~ '^/uploads/avatars/[a-f0-9-]+\.(jpg|png|webp)$');
