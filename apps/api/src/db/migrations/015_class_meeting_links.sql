-- A real video meeting link per class (e.g. a reusable Google Meet room created by the teacher).
-- Previously lessons got a generated "meet.google.com/xxx-yyyy-zzz" code that Google never created,
-- so those links never opened a room: they are cleared. A lesson may still carry its own link,
-- which overrides the class link.

ALTER TABLE classes
  ADD COLUMN meeting_url TEXT CHECK (meeting_url IS NULL OR (meeting_url ~* '^https://' AND char_length(meeting_url) <= 2000));

UPDATE lessons SET video_url = NULL
WHERE video_url ~ '^https://meet\.google\.com/[a-z]{3}-[a-z]{4}-[a-z]{3}$';
