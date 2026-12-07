'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, TeacherUpcomingLessonsResponse } from '@yassmine/shared';
import { formatTeacherDate } from './teacher-dashboard-provider';

type LessonType = 'all' | 'class' | 'individual';
type Period = 'all' | 'today' | 'week' | 'month';
const PAGE_SIZE = 5;

/** Period boundaries in the viewer's own time zone (the browser's). */
function periodRange(period: Period): { from?: string; to?: string } {
  if (period === 'all') return {};
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = period === 'today' ? 1 : period === 'week' ? 7 : 30;
  const end = new Date(startOfToday);
  end.setDate(end.getDate() + days);
  return { from: startOfToday.toISOString(), to: end.toISOString() };
}

/** The teacher's upcoming sessions with search, filters and pagination (filtered by the API). */
export function UpcomingLessons({ apiBaseUrl, timeZone }: { apiBaseUrl: string; timeZone: string }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [type, setType] = useState<LessonType>('all');
  const [classId, setClassId] = useState('');
  const [period, setPeriod] = useState<Period>('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<TeacherUpcomingLessonsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Search after a short pause in typing.
  useEffect(() => {
    const timer = setTimeout(() => { setQuery(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), type });
    if (query) params.set('q', query);
    if (classId && type !== 'individual') params.set('classId', classId);
    const range = periodRange(period);
    if (range.from) params.set('from', range.from);
    if (range.to) params.set('to', range.to);
    setLoading(true);
    void apiFetch(`${apiBaseUrl}/v1/teacher/lessons/upcoming?${params.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'Lessons could not be loaded.');
        setData(payload as TeacherUpcomingLessonsResponse); setError('');
      })
      .catch((caught: unknown) => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'Lessons could not be loaded.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [apiBaseUrl, page, query, type, classId, period]);

  const filtered = Boolean(query) || type !== 'all' || Boolean(classId) || period !== 'all';
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const first = data && data.total ? (data.page - 1) * data.pageSize + 1 : 0;
  const last = data ? Math.min(data.total, data.page * data.pageSize) : 0;
  const reset = () => { setSearch(''); setQuery(''); setType('all'); setClassId(''); setPeriod('all'); setPage(1); };

  return <section className="dashboard-section" aria-labelledby="teacher-lessons-title">
    <div className="dashboard-section-heading">
      <div><p className="dashboard-card-label">Your schedule</p><h2 id="teacher-lessons-title">Upcoming lessons</h2></div>
      <a href="/teacher/dashboard/lessons">All lessons</a>
    </div>

    <form className="lesson-filters" role="search" onSubmit={(event) => event.preventDefault()}>
      <label className="lesson-filter-search">
        <span>Search</span>
        <input type="search" placeholder="Student, class or email" value={search} maxLength={80} onChange={(event) => setSearch(event.target.value)} />
      </label>
      <label>
        <span>Type</span>
        <select value={type} onChange={(event) => { setType(event.target.value as LessonType); if (event.target.value === 'individual') setClassId(''); setPage(1); }}>
          <option value="all">All sessions</option>
          <option value="class">Class sessions</option>
          <option value="individual">Individual lessons</option>
        </select>
      </label>
      {type !== 'individual' && data?.classes.length ? <label>
        <span>Class</span>
        <select value={classId} onChange={(event) => { setClassId(event.target.value); setPage(1); }}>
          <option value="">All classes</option>
          {data.classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label> : null}
      <label>
        <span>When</span>
        <select value={period} onChange={(event) => { setPeriod(event.target.value as Period); setPage(1); }}>
          <option value="all">Any time</option>
          <option value="today">Today</option>
          <option value="week">Next 7 days</option>
          <option value="month">Next 30 days</option>
        </select>
      </label>
      {filtered ? <button className="link-button" type="button" onClick={reset}>Clear filters</button> : null}
    </form>

    {error ? <p className="class-notice class-notice-error" role="alert">{error}</p> : null}
    <p className="lesson-results-count" role="status" aria-live="polite">
      {loading && !data ? 'Loading…' : data ? (data.total ? `${first}–${last} of ${data.total} session${data.total > 1 ? 's' : ''}` : '') : ''}
    </p>

    {data && data.lessons.length
      ? <ul className={`teacher-lesson-list${loading ? ' is-loading' : ''}`}>
          {data.lessons.map((lesson) => <li key={lesson.id}>
            <div>
              <strong><a href={`/teacher/dashboard/lessons/${lesson.id}`}>{lesson.studentName}</a></strong>
              <span>{formatTeacherDate(lesson.startsAt, timeZone)} · {Math.round((new Date(lesson.endsAt).getTime() - new Date(lesson.startsAt).getTime()) / 60_000)} min</span>
            </div>
            <span className={`lesson-type-badge lesson-type-${lesson.classId ? 'class' : 'individual'}`}>{lesson.classId ? 'Class' : 'Individual'}</span>
          </li>)}
        </ul>
      : data && !loading
        ? <article className="dashboard-empty">
            {filtered
              ? <><h3>No session matches</h3><p>Try another search or <button className="link-button" type="button" onClick={reset}>clear the filters</button>.</p></>
              : <><h3>No upcoming lessons</h3><p>Sessions appear here once a class has a schedule.</p></>}
          </article>
        : null}

    {data && pages > 1
      ? <nav className="lesson-pagination" aria-label="Upcoming lessons pages">
          <button className="text-button" type="button" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>← Previous</button>
          <span>Page {data.page} of {pages}</span>
          <button className="text-button" type="button" disabled={page >= pages || loading} onClick={() => setPage(page + 1)}>Next →</button>
        </nav>
      : null}
  </section>;
}
