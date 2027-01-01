-- For support classes ends_on is the date through which sessions have been generated.
ALTER TABLE classes DROP CONSTRAINT classes_dates;
ALTER TABLE classes ADD CONSTRAINT classes_dates CHECK (ends_on >= starts_on AND (track = 'support' OR ends_on <= starts_on + 400));
