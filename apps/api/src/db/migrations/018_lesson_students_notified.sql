-- When the students of a session were told that it started ("Start lesson"). They are told once:
-- clicking "Start lesson" again only reopens the meeting; the teacher can resend on purpose.
ALTER TABLE lessons ADD COLUMN students_notified_at TIMESTAMPTZ;
