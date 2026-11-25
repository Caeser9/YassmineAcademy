/**
 * SQL fragments shared by every query that reads lessons. A lesson's level and goal
 * come from the trial form when there is one, otherwise from the student's profile.
 * Use with `FROM lessons ${LESSON_CONTEXT_JOINS}`.
 */
export const LESSON_CONTEXT_JOINS = `
  LEFT JOIN trial_details ON trial_details.lesson_id = lessons.id
  LEFT JOIN users AS lesson_student ON lesson_student.id = lessons.student_id
  LEFT JOIN level_assessments AS lesson_assessment ON lesson_assessment.user_id = lessons.student_id`;

export const LESSON_LEVEL = `COALESCE(trial_details.level, lesson_assessment.estimated_level::text, 'unsure')`;
export const LESSON_GOAL = `COALESCE(trial_details.goal, lesson_student.learning_goal, '')`;
/** Where lesson emails go: the trial contact (the guardian for a child), else the student account. */
export const LESSON_CONTACT_EMAIL = `COALESCE(trial_details.email, lesson_student.email)`;
