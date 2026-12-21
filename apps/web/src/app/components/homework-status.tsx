import type { LessonHomework } from '@yassmine/shared';
import { paymentDate } from './payments';

/** "21 Dec 2026" for a due date, whatever the browser's time zone. */
export const dueDate = paymentDate;

/** What became of a homework: done on time, done late, done, not done, or still to do. */
export function HomeworkStatus({ item, dueAt, overdue }: Readonly<{ item: Pick<LessonHomework, 'completedAt' | 'onTime'>; dueAt: string | null; overdue: boolean }>) {
  const [tone, text] = item.completedAt
    ? item.onTime === false ? ['late', 'Done late'] : ['done', dueAt ? 'Done on time' : 'Done']
    : overdue ? ['missed', 'Not done'] : ['todo', 'To do'];
  return <span className={`homework-status homework-status-${tone}`}>{text}</span>;
}
