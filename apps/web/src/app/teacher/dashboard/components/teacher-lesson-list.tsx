'use client';

import type { TeacherLessonOverview, TeacherUpcomingLessonsResponse } from '@yassmine/shared';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, pastPeriods, periodRange, upcomingPeriods, useServerList } from '../../../components/list-controls';
import { formatTeacherDate } from './teacher-dashboard-provider';

const statusLabels: Record<TeacherLessonOverview['status'], string> = { scheduled: 'To record', cancelled: 'Cancelled', completed: 'Done', no_show: 'Absent' };
const upcomingStatuses = [['all', 'Scheduled'], ['cancelled', 'Cancelled']] as const;
const pastStatuses = [['all', 'All'], ['to_record', 'To record'], ['completed', 'Done'], ['no_show', 'Absent'], ['cancelled', 'Cancelled']] as const;
const types = [['all', 'All sessions'], ['class', 'Class sessions'], ['individual', 'Individual lessons']] as const;

type LessonFilters = { type: string; classId: string; period: string; status: string };
const initialFilters: LessonFilters = { type: 'all', classId: '', period: 'all', status: 'all' };

/**
 * The teacher's sessions with search, filters and pagination (filtered by the API). Used on the
 * overview (upcoming), the lessons page (upcoming and past) and a student's page (`studentId`).
 */
export function TeacherLessonList({ apiBaseUrl, timeZone, relation, pageSize, studentId, eyebrow, title, headingId, allLink, emptyText }: {
  apiBaseUrl: string;
  timeZone: string;
  relation: 'upcoming' | 'past';
  pageSize: number;
  studentId?: string;
  eyebrow: string;
  title: string;
  headingId: string;
  allLink?: boolean;
  emptyText: string;
}) {
  const path = `${apiBaseUrl}/v1/teacher/lessons/search?relation=${relation}${studentId ? `&studentId=${encodeURIComponent(studentId)}` : ''}`;
  const { list, data, error } = useServerList<TeacherUpcomingLessonsResponse, LessonFilters>(path, initialFilters, pageSize, {
    toParams: ({ period, classId, type, ...rest }) => ({ ...rest, type, classId: type === 'individual' ? '' : classId, ...periodRange(period, relation) }),
  });
  const { filters } = list;

  return <section className="dashboard-section" aria-labelledby={headingId}>
    <div className="dashboard-section-heading">
      <div><p className="dashboard-card-label">{eyebrow}</p><h2 id={headingId}>{title}</h2></div>
      {allLink ? <a href="/teacher/dashboard/lessons">All lessons</a> : null}
    </div>

    <ListToolbar list={list} placeholder={studentId ? 'Class or notes' : 'Student, class, email or notes'}>
      <FilterSelect label="Type" value={filters.type} options={types} onChange={(value) => list.setFilter('type', value)} />
      {filters.type !== 'individual' && data?.classes.length ? <FilterSelect label="Class" value={filters.classId}
        options={[['', 'All classes'], ...data.classes.map((item) => [item.id, item.name] as const)]} onChange={(value) => list.setFilter('classId', value)} /> : null}
      <FilterSelect label="When" value={filters.period} options={relation === 'upcoming' ? upcomingPeriods : pastPeriods} onChange={(value) => list.setFilter('period', value)} />
      <FilterSelect label="Status" value={filters.status} options={relation === 'upcoming' ? upcomingStatuses : pastStatuses} onChange={(value) => list.setFilter('status', value)} />
    </ListToolbar>

    {error ? <p className="class-notice class-notice-error" role="alert">{error}</p> : null}
    <ListSummary list={list} noun="session" />

    {data?.lessons.length
      ? <ul className={`teacher-lesson-list${list.loading ? ' is-loading' : ''}`}>
          {data.lessons.map((lesson) => <li key={lesson.id}>
            <div>
              <strong><a href={`/teacher/dashboard/lessons/${lesson.id}`}>{lesson.studentName}</a></strong>
              <span>{formatTeacherDate(lesson.startsAt, timeZone)} · {Math.round((new Date(lesson.endsAt).getTime() - new Date(lesson.startsAt).getTime()) / 60_000)} min</span>
            </div>
            <span className="lesson-badges">
              <span className={`lesson-type-badge lesson-type-${lesson.classId ? 'class' : 'individual'}`}>{lesson.classId ? 'Class' : 'Individual'}</span>
              {relation === 'past' || lesson.status === 'cancelled' ? <span className={`lesson-status lesson-status-${lesson.status}`}>{statusLabels[lesson.status]}</span> : null}
            </span>
          </li>)}
        </ul>
      : data && !list.loading ? <ListEmpty list={list} title={relation === 'upcoming' ? 'No upcoming lessons' : 'No past lessons yet'} text={emptyText} /> : null}

    <Pagination list={list} label={`${title} pages`} />
  </section>;
}
