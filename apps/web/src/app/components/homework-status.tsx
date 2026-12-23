import type { LessonHomework } from '@yassmine/shared';
import { paymentDate } from './payments';
import { t } from '@/lib/i18n';

/** "21 Dec 2026" for a due date, whatever the browser's time zone. */
export const dueDate = paymentDate;

/** What became of a homework: done on time, done late, done, not done, or still to do. */
export function HomeworkStatus({ item, dueAt, overdue }: Readonly<{ item: Pick<LessonHomework, 'completedAt' | 'onTime'>; dueAt: string | null; overdue: boolean }>) {
  const [tone, text] = item.completedAt
    ? item.onTime === false ? ['late', t('Done late')] : ['done', dueAt ? t('Done on time') : t('Done')]
    : overdue ? ['missed', t('Not done')] : ['todo', t('To do')];
  return <span className={`homework-status homework-status-${tone}`}>{text}</span>;
}
