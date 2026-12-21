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
/** Where lesson emails go: the trial contact, else the student account. */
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

/**
 * True when the student given by the SQL expression `student` has no credit left for this class
 * session, and the teacher neither allowed the session nor made it free. Their meeting link is
 * then hidden everywhere. Sessions without credits (individual, older, class without a service)
 * are never blocked, nor are those already counted.
 */
export function lacksCredit(student: string) {
  return `(lessons.uses_credits AND lessons.credits_settled_at IS NULL AND EXISTS (
    SELECT 1 FROM classes paid_class
    WHERE paid_class.id = lessons.class_id AND (paid_class.service_id IS NOT NULL OR paid_class.school_stage IS NOT NULL)
      AND COALESCE((SELECT sum(credit_entries.delta) FROM credit_entries
                    WHERE credit_entries.student_id = ${student} AND credit_entries.format = paid_class.format
                      AND credit_entries.service_id IS NOT DISTINCT FROM paid_class.service_id
                      AND credit_entries.school_stage IS NOT DISTINCT FROM paid_class.school_stage), 0) <= 0)
    AND NOT EXISTS (
      SELECT 1 FROM lesson_attendance permission
      WHERE permission.lesson_id = lessons.id AND permission.student_id = ${student} AND (permission.join_allowed OR permission.charged IS FALSE)))`;
}

/** The end of a homework's due date, in the academy's time zone. */
const HOMEWORK_DEADLINE = '((lesson_homework.due_at + 1)::timestamp AT TIME ZONE teacher_profiles.time_zone)';
/** Columns of a homework. Use with `FROM lesson_homework JOIN teacher_profiles ON teacher_profiles.id = lesson_homework.teacher_id`. */
export const HOMEWORK_COLUMNS = `lesson_homework.id, lesson_homework.title, lesson_homework.instructions, lesson_homework.due_at::text AS due_at, lesson_homework.completed_at,
  lesson_homework.completed_at < ${HOMEWORK_DEADLINE} AS on_time,
  (lesson_homework.completed_at IS NULL AND lesson_homework.due_at IS NOT NULL AND now() >= ${HOMEWORK_DEADLINE}) AS overdue`;
export type HomeworkRow = { id: string; title: string; instructions: string; due_at: string | null; completed_at: Date | null; on_time: boolean | null; overdue: boolean };
export const homeworkView = (row: HomeworkRow) => ({
  id: row.id, title: row.title, instructions: row.instructions, dueAt: row.due_at, completedAt: row.completed_at?.toISOString() ?? null, onTime: row.on_time, overdue: row.overdue,
});

type LessonListFilters = {
  relation: 'upcoming' | 'past';
  q?: string;
  type: 'all' | 'class' | 'individual';
  classId?: string;
  status: 'all' | 'completed' | 'no_show' | 'to_record' | 'cancelled';
  from?: string;
  to?: string;
};

/**
 * Adds the shared lesson list conditions (period, status, type, class, search) to a filter.
 * Upcoming: not finished yet. Past: finished. Cancelled sessions only with status "cancelled".
 * The search matches the class name and the shared notes; with `searchPeople`, also the student
 * of an individual lesson and the current members of a class (teacher lists).
 * Requires LESSON_CONTEXT_JOINS in the query.
 */
export function addLessonListConditions(filter: { param(value: unknown): string; contains(text: string): string; where(condition: string): unknown }, query: LessonListFilters, options: { searchPeople: boolean }) {
  filter.where(query.relation === 'upcoming' ? 'lessons.ends_at > now()' : 'lessons.ends_at <= now()');
  if (query.status === 'all') filter.where("lessons.status <> 'cancelled'");
  else if (query.status === 'to_record') filter.where("lessons.status = 'scheduled'");
  else filter.where(`lessons.status = ${filter.param(query.status)}::lesson_status`);
  if (query.type === 'class') filter.where('lessons.class_id IS NOT NULL');
  if (query.type === 'individual') filter.where('lessons.class_id IS NULL');
  if (query.classId) filter.where(`lessons.class_id = ${filter.param(query.classId)}::uuid`);
  if (query.from) filter.where(`lessons.starts_at >= ${filter.param(query.from)}::timestamptz`);
  if (query.to) filter.where(`lessons.starts_at < ${filter.param(query.to)}::timestamptz`);
  if (query.q) {
    const pattern = filter.contains(query.q);
    const person = (alias: string) => `concat_ws(' ', ${alias}.display_name, ${alias}.first_name, ${alias}.last_name, ${alias}.email) ILIKE ${pattern}`;
    const people = options.searchPeople
      ? ` OR ${person('lesson_student')} OR trial_details.email ILIKE ${pattern}
          OR EXISTS (SELECT 1 FROM class_members JOIN users member ON member.id = class_members.student_id
                     WHERE class_members.class_id = lessons.class_id AND class_members.left_at IS NULL AND ${person('member')})`
      : '';
    filter.where(`(lesson_class.name ILIKE ${pattern} OR lessons.shared_notes ILIKE ${pattern}${people})`);
  }
}
