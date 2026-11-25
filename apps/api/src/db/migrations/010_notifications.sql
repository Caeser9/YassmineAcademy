CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id UUID REFERENCES trial_bookings(id) ON DELETE SET NULL,
  type TEXT NOT NULL DEFAULT 'google_meet' CHECK (type IN ('google_meet', 'lesson_update', 'general')),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 2 AND 160),
  message TEXT NOT NULL CHECK (char_length(message) BETWEEN 2 AND 1000),
  link_url TEXT CHECK (link_url IS NULL OR link_url ~* '^https?://'),
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notifications_user_created_idx ON notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_user_unread_idx ON notifications (user_id, read_at) WHERE read_at IS NULL;
