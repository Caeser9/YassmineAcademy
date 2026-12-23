'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, StudentLearningResponse } from '@yassmine/shared';
import { formatDateTime, useStudentDashboard } from '../components/student-dashboard-provider';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, pastPeriods, periodRange, useClientList } from '../../components/list-controls';
import { LoadingState } from '../../components/page-loader';
import { t } from '@/lib/i18n';

type Note = StudentLearningResponse['notes'][number];

export default function NotesPage() {
  const { apiBaseUrl, viewerTimeZone } = useStudentDashboard();
  const [data, setData] = useState<StudentLearningResponse | null>(null);
  const [message, setMessage] = useState(t('Loading lesson notes…'));
  useEffect(() => { void apiFetch(`${apiBaseUrl}/v1/lessons/learning`).then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? t('Lesson notes could not be loaded.')); return p as StudentLearningResponse; }).then(setData).catch((e: unknown) => setMessage(e instanceof Error ? e.message : t('Lesson notes could not be loaded.'))); }, [apiBaseUrl]);

  const { list, pageItems } = useClientList<Note, { period: string }>(data?.notes ?? [], {
    text: (item) => `${item.notes} ${formatDateTime(item.startsAt, viewerTimeZone)}`,
    filters: { period: (item, value) => { const range = periodRange(value, 'past'); return !range.from || item.startsAt >= range.from; } },
    initialFilters: { period: 'all' },
    pageSize: 10,
  });

  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">{t('Lesson notes')}</p><h1>{t('Your notes, in one place.')}</h1><p>{t('Topics, useful phrases and feedback remain available after every lesson.')}</p></section>
    {!data ? <LoadingState message={message} />
      : !data.notes.length ? <section className="dashboard-section dashboard-empty-page"><h2>{t('No lesson notes yet')}</h2><p>{t('Your teacher’s notes will appear here after a lesson is recorded.')}</p></section>
      : <section className="dashboard-section" aria-label={t('Lesson notes')}>
          <ListToolbar list={list} placeholder={t('A word from the notes, or a date')}>
            <FilterSelect label={t('When')} value={list.filters.period} options={pastPeriods} onChange={(value) => list.setFilter('period', value)} />
          </ListToolbar>
          <ListSummary list={list} noun="note" />
          {pageItems.length ? <div className="learning-list">{pageItems.map((item) => <article className="dashboard-notes" key={item.lessonId}>
            <p className="dashboard-card-label">{formatDateTime(item.startsAt, viewerTimeZone)}</p><p>{item.notes}</p><a href={`/dashboard/lessons/${item.lessonId}`}>{t('Open lesson')}</a>
          </article>)}</div> : <ListEmpty list={list} title={t('No notes')} text="" />}
          <Pagination list={list} label={t('Lesson note pages')} />
        </section>}
  </>;
}
