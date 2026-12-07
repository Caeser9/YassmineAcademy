-- How Google Meet links are created for the teacher's sessions:
--   automatic: 5 minutes before each session, by the platform;
--   manual: only when the teacher clicks "Start lesson" (students wait until then).
ALTER TABLE google_connections
  ADD COLUMN creation_mode TEXT NOT NULL DEFAULT 'automatic' CHECK (creation_mode IN ('automatic', 'manual'));
