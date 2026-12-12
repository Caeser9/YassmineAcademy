-- A class teaches one service; a student can be in several classes, one per service.
-- English course classes created before services exist keep a NULL service until the teacher chooses one.
ALTER TABLE classes
  ADD COLUMN service_id UUID REFERENCES services(id) ON DELETE RESTRICT,
  ADD CONSTRAINT classes_service_track CHECK (service_id IS NULL OR track = 'training');
CREATE INDEX classes_service_idx ON classes (service_id) WHERE service_id IS NOT NULL;

DROP INDEX class_members_one_active_class;
CREATE UNIQUE INDEX class_members_once_per_class ON class_members (class_id, student_id) WHERE left_at IS NULL;
CREATE INDEX class_members_student_idx ON class_members (student_id) WHERE left_at IS NULL;

-- Same checks as before (open class, capacity, track), plus: the student wants this service in
-- this format (or has this school level), and is in no other class for the same service.
CREATE OR REPLACE FUNCTION class_members_guard() RETURNS trigger AS $$
DECLARE
  target classes%ROWTYPE;
  student users%ROWTYPE;
  active_count INTEGER;
BEGIN
  IF NEW.left_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO target FROM classes WHERE id = NEW.class_id FOR UPDATE;
  IF target.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'class is archived' USING ERRCODE = '23514', CONSTRAINT = 'class_members_open_class';
  END IF;
  SELECT count(*) INTO active_count FROM class_members
   WHERE class_id = NEW.class_id AND left_at IS NULL AND id <> NEW.id;
  IF active_count >= target.capacity THEN
    RAISE EXCEPTION 'class is full' USING ERRCODE = '23514', CONSTRAINT = 'class_members_capacity';
  END IF;
  -- Locking the student serializes two classes adding the same student at once.
  SELECT * INTO student FROM users WHERE id = NEW.student_id FOR NO KEY UPDATE;
  IF student.role IS DISTINCT FROM 'student' OR student.track IS DISTINCT FROM target.track THEN
    RAISE EXCEPTION 'student track does not match the class' USING ERRCODE = '23514', CONSTRAINT = 'class_members_track';
  END IF;
  IF target.track = 'support' THEN
    IF student.school_stage IS DISTINCT FROM target.school_stage THEN
      RAISE EXCEPTION 'student school level does not match the class' USING ERRCODE = '23514', CONSTRAINT = 'class_members_stage';
    END IF;
  ELSIF target.service_id IS NULL THEN
    RAISE EXCEPTION 'class has no service yet' USING ERRCODE = '23514', CONSTRAINT = 'class_members_no_service';
  ELSIF student.preferred_format IS DISTINCT FROM target.format
     OR NOT EXISTS (SELECT 1 FROM student_services WHERE student_id = NEW.student_id AND service_id = target.service_id) THEN
    RAISE EXCEPTION 'student did not choose this service in this format' USING ERRCODE = '23514', CONSTRAINT = 'class_members_service';
  END IF;
  IF EXISTS (
    SELECT 1 FROM class_members other JOIN classes ON classes.id = other.class_id
    WHERE other.student_id = NEW.student_id AND other.left_at IS NULL AND other.id <> NEW.id
      AND classes.track = target.track AND classes.service_id IS NOT DISTINCT FROM target.service_id
  ) THEN
    RAISE EXCEPTION 'student is already in a class for this service' USING ERRCODE = '23514', CONSTRAINT = 'class_members_one_per_service';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
