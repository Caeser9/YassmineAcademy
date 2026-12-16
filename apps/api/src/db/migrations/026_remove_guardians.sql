-- The guardian role is removed: a parent creates their child's student account and uses it directly.
-- See docs/adr/0004-no-guardian-accounts.md. The enum value itself stays, PostgreSQL cannot drop it.

-- Never drop links silently: accounts of this role must be handled by hand first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE role::text = 'guardian') OR EXISTS (SELECT 1 FROM student_guardians) THEN
    RAISE EXCEPTION 'guardian accounts still exist: turn them into student accounts before this migration';
  END IF;
END;
$$;

DROP TABLE student_guardians;

-- Who the teacher contacts for a student under 18.
ALTER TABLE users
  ADD COLUMN parent_name TEXT CHECK (char_length(btrim(parent_name)) BETWEEN 2 AND 120),
  ADD COLUMN parent_phone TEXT CHECK (char_length(parent_phone) BETWEEN 8 AND 20);
