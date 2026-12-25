-- Several people can manage the same teacher space, each with their own account.
-- teacher_profiles.user_id stays the main account: its name is shown to families and it receives the emails.
CREATE TABLE teacher_members (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  teacher_id UUID NOT NULL REFERENCES teacher_profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX teacher_members_teacher_idx ON teacher_members (teacher_id);

-- Every account that may open a teacher space, the main one included.
CREATE VIEW teacher_access AS
  SELECT user_id, id AS teacher_id FROM teacher_profiles WHERE user_id IS NOT NULL
  UNION ALL
  SELECT user_id, teacher_id FROM teacher_members;
