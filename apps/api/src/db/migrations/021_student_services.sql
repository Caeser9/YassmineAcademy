-- The English course services each student wants. A student can want several.
-- School support students have none: their school level is enough.
CREATE TABLE student_services (
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (student_id, service_id)
);
CREATE INDEX student_services_service_idx ON student_services (service_id);
