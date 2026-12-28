-- Existing Google Meet URLs must not override the new per-session Jitsi rooms.
-- Keep historical lesson links, but clear upcoming lesson links and class defaults from Google Meet.
UPDATE lessons
SET video_url = NULL, google_event_id = NULL
WHERE status = 'scheduled'
  AND ends_at > now()
  AND video_url ~* '^https://meet\.google\.com/';

UPDATE classes
SET meeting_url = NULL
WHERE meeting_url ~* '^https://meet\.google\.com/';
