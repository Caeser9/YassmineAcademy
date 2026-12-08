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
