/**
 * SQL fragments shared by every query that reads lessons. A lesson's level and goal
 * come from the trial form when there is one, otherwise from the student's profile.
 * Use with `FROM lessons ${LESSON_CONTEXT_JOINS}`.
 */
export const LESSON_CONTEXT_JOINS = `
  LEFT JOIN trial_details ON trial_details.lesson_id = lessons.id
  LEFT JOIN users AS lesson_student ON lesson_student.id = lessons.student_id
  LEFT JOIN level_assessments AS lesson_assessment ON lesson_assessment.user_id = lessons.student_id
  LEFT JOIN classes AS lesson_class ON lesson_class.id = lessons.class_id`;

export const LESSON_LEVEL = `COALESCE(trial_details.level, lesson_assessment.estimated_level::text, 'unsure')`;
export const LESSON_GOAL = `COALESCE(trial_details.goal, lesson_student.learning_goal, lesson_class.name, '')`;
/** Where lesson emails go: the trial contact (the guardian for a child), else the student account. */
export const LESSON_CONTACT_EMAIL = `COALESCE(trial_details.email, lesson_student.email)`;

/**
 * True when the student given by the SQL parameter `param` attends the lesson: either it is
 * their own lesson, or they were a member of its class when it took place.
 */
export function lessonAudienceIncludes(param: string) {
  return `(lessons.student_id = ${param} OR EXISTS (
    SELECT 1 FROM class_members audience
    WHERE audience.class_id = lessons.class_id AND audience.student_id = ${param}
      AND audience.joined_at <= lessons.ends_at AND (audience.left_at IS NULL OR audience.left_at > lessons.starts_at)))`;
}
