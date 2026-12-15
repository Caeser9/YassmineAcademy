-- Remembers the services added to a student by a class (not chosen by the student), so that
-- correcting the class's service can take the wrong one back.
ALTER TABLE student_services ADD COLUMN added_by_class_id UUID REFERENCES classes(id) ON DELETE SET NULL;
CREATE INDEX student_services_added_by_class_idx ON student_services (added_by_class_id) WHERE added_by_class_id IS NOT NULL;
