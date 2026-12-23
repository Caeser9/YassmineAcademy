-- When the student finished or skipped the guided tour of their space: it opens by itself only once.
ALTER TABLE users ADD COLUMN tour_seen_at TIMESTAMPTZ;
