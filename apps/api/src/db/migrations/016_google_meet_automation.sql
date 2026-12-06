-- The teacher's Google account, used to create a Google Meet for each session automatically
-- (a Google Calendar event with a Meet conference, created 5 minutes before the start).
-- The refresh token is encrypted with AES-256-GCM (same key as TOTP secrets).

CREATE TABLE google_connections (
  teacher_id UUID PRIMARY KEY REFERENCES teacher_profiles(id) ON DELETE CASCADE,
  google_email TEXT,
  refresh_token_ciphertext TEXT NOT NULL,
  scope TEXT NOT NULL,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error TEXT CHECK (last_error IS NULL OR char_length(last_error) <= 500),
  last_error_at TIMESTAMPTZ
);

-- The Calendar event behind an automatically created Meet link.
ALTER TABLE lessons ADD COLUMN google_event_id TEXT CHECK (google_event_id IS NULL OR char_length(google_event_id) <= 1024);
