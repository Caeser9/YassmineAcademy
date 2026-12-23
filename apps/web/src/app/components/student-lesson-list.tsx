'use client';

import type { ReactNode } from 'react';
import type { StudentDashboardLesson, StudentLessonListResponse } from '@yassmine/shared';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, pastPeriods, periodRange, upcomingPeriods, useServerList } from './list-controls';
import { lazyText, t } from '@/lib/i18n';

const types = lazyText([['all', 'All lessons'], ['class', 'Class sessions'], ['individual', 'Individual lessons']] as const);
const upcomingStatuses = lazyText([['all', 'Scheduled'], ['cancelled', 'Cancelled']] as const);
const pastStatuses = lazyText([['all', 'All'], ['completed', 'Done'], ['no_show', 'Absent'], ['to_record', 'Waiting for the teacher'], ['cancelled', 'Cancelled']] as const);
export const studentLessonStatusLabels: Record<StudentDashboardLesson['status'], string> = lazyText({ scheduled: 'Scheduled', cancelled: 'Cancelled', completed: 'Done', no_show: 'Absent' });

type LessonFilters = { type: string; classId: string; period: string; status: string };
const initialFilters: LessonFilters = { type: 'all', classId: '', period: 'all', status: 'all' };

/**
 * A student's sessions with search, filters and pagination (filtered by the API), for the
 * student's own pages. `renderRow` draws one <li>.
 */
export function StudentLessonList({ path, relation, pageSize, eyebrow, title, headingId, emptyTitle, emptyText, reloadKey, renderRow }: {
  path: string;
  relation: 'upcoming' | 'past';
  pageSize: number;
  eyebrow: string;
  title: string;
  headingId: string;
  emptyTitle: string;
  emptyText: ReactNode;
  reloadKey?: number;
  renderRow: (lesson: StudentDashboardLesson, reload: () => void) => ReactNode;
}) {
  const { list, data, error, reload } = useServerList<StudentLessonListResponse, LessonFilters>(`${path}${path.includes('?') ? '&' : '?'}relation=${relation}`, initialFilters, pageSize, {
    reloadKey,
    toParams: ({ period, classId, type, ...rest }) => ({ ...rest, type, classId: type === 'individual' ? '' : classId, ...periodRange(period, relation) }),
  });
  const { filters } = list;

  return <section className="dashboard-section" aria-labelledby={headingId}>
    <div className="dashboard-section-heading"><div><p className="dashboard-card-label">{eyebrow}</p><h2 id={headingId}>{title}</h2></div></div>
    <ListToolbar list={list} placeholder={t('Class or lesson notes')}>
      <FilterSelect label={t('Type')} value={filters.type} options={types} onChange={(value) => list.setFilter('type', value)} />
      {filters.type !== 'individual' && (data?.classes.length ?? 0) > 1 ? <FilterSelect label={t('Class')} value={filters.classId}
        options={[['', t('All classes')], ...(data?.classes ?? []).map((item) => [item.id, item.name] as const)]} onChange={(value) => list.setFilter('classId', value)} /> : null}
      <FilterSelect label={t('When')} value={filters.period} options={relation === 'upcoming' ? upcomingPeriods : pastPeriods} onChange={(value) => list.setFilter('period', value)} />
      <FilterSelect label={t('Status')} value={filters.status} options={relation === 'upcoming' ? upcomingStatuses : pastStatuses} onChange={(value) => list.setFilter('status', value)} />
    </ListToolbar>
    {error ? <p className="class-notice class-notice-error" role="alert">{error}</p> : null}
    <ListSummary list={list} noun="lesson" />
    {data?.lessons.length
      ? <ul className={`teacher-lesson-list${list.loading ? ' is-loading' : ''}`}>{data.lessons.map((lesson) => renderRow(lesson, reload))}</ul>
      : data && !list.loading ? <ListEmpty list={list} title={emptyTitle} text={emptyText} /> : null}
    <Pagination list={list} label={t('{title} pages', { title })} />
  </section>;
}
