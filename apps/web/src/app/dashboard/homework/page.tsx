'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, LessonHomework, StudentLearningResponse } from '@yassmine/shared';
import { useStudentDashboard } from '../components/student-dashboard-provider';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../components/list-controls';
import { RichText, richTextPlain } from '../../components/rich-text';
import { LoadingState } from '../../components/page-loader';
import { dueDate, HomeworkStatus } from '../../components/homework-status';
import { dateLocale, t } from '@/lib/i18n';

type HomeworkFilters = { state: string; due: string };

export default function HomeworkPage() {
  const { apiBaseUrl } = useStudentDashboard();
  const [data, setData] = useState<StudentLearningResponse | null>(null);
  const [message, setMessage] = useState(t('Loading homework…'));
  /** The homework whose confirmation is asked. */
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { void apiFetch(`${apiBaseUrl}/v1/lessons/learning`).then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? t('Homework could not be loaded.')); return p as StudentLearningResponse; }).then(setData).catch((e: unknown) => setMessage(e instanceof Error ? e.message : t('Homework could not be loaded.'))); }, [apiBaseUrl]);
  async function complete(item: LessonHomework) {
    setBusy(true);
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/lessons/homework/${item.id}/complete`, { method: 'POST' });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('Homework could not be updated.'));
      const learning = payload as StudentLearningResponse;
      setData(learning); setAsking(null);
      const late = learning.homework.find((entry) => entry.id === item.id)?.onTime === false;
      setNotice({ ok: true, text: t('“{title}” is confirmed{v1}. Your teacher can see it.', { title: item.title, v1: late ? t(', after its due date') : item.dueAt ? t(', on time') : '' }) });
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : t('Homework could not be updated.') });
    } finally { setBusy(false); }
  }

  const { list, pageItems } = useClientList<LessonHomework, HomeworkFilters>(data?.homework ?? [], {
    text: (item) => `${item.title} ${richTextPlain(item.instructions)}`,
    filters: {
      state: (item, value) => (value === 'done') === Boolean(item.completedAt),
      due: (item, value) => value === 'overdue' ? item.overdue : value === 'dated' ? Boolean(item.dueAt) : !item.dueAt,
    },
    initialFilters: { state: 'todo', due: 'all' },
    pageSize: 10,
  });

  const waiting = data?.homework.filter((item) => !item.completedAt && !item.overdue && item.dueAt).length ?? 0;

  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">{t('Homework')}</p><h1>{t('Stay on track.')}</h1><p>{t('Assignments from your teacher, with their instructions and due dates.')}</p></section>
    {notice ? <p className={`class-notice ${notice.ok ? 'class-notice-success' : 'class-notice-error'}`} role={notice.ok ? 'status' : 'alert'}>{notice.text}</p> : null}
    {!data ? <LoadingState message={message} />
      : !data.homework.length ? <section className="dashboard-section dashboard-empty-page"><h2>{t('No homework yet')}</h2><p>{t('Your teacher can add exercises after a lesson.')}</p></section>
      : <section className="dashboard-section" aria-label={t('Homework')}>
          {waiting ? <p className="teacher-muted">{t('Confirm each homework before its due date: your teacher sees that it was done on time. You get a reminder the day before for those not confirmed yet.')}</p> : null}
          <ListToolbar list={list} placeholder={t('Title or instructions')}>
            <FilterSelect label={t('Show')} value={list.filters.state} options={[['todo', t('To do')], ['done', t('Completed')], ['all', t('All')]]} onChange={(value) => list.setFilter('state', value)} />
            <FilterSelect label={t('Due date')} value={list.filters.due} options={[['all', t('Any')], ['overdue', t('Overdue')], ['dated', t('With a due date')], ['none', t('No due date')]]} onChange={(value) => list.setFilter('due', value)} />
          </ListToolbar>
          <ListSummary list={list} noun="assignment" />
          {pageItems.length ? <div className="learning-list">{pageItems.map((item) => <article className="dashboard-panel" key={item.id}>
            <p className="dashboard-card-label">{item.dueAt ? t('Due {dueDate}{v1}', { dueDate: dueDate(item.dueAt), v1: item.overdue ? t(' · overdue') : '' }) : t('No due date')}</p>
            <h2>{item.title}</h2><RichText text={item.instructions} />
            <div className="homework-actions">
              {item.completedAt ? <><HomeworkStatus item={item} dueAt={item.dueAt} overdue={item.overdue} /><small>{t('Confirmed on {v1}', { v1: new Intl.DateTimeFormat(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.completedAt)) })}</small></>
                : asking === item.id ? <div className="homework-confirm" role="group" aria-label={t('Confirm {title}', { title: item.title })}>
                    <p>{t('Is it really finished? Your teacher will be told{v1}.', { v1: item.overdue ? t(', as late') : '' })}</p>
                    <button className="register-button compact" type="button" autoFocus disabled={busy} onClick={() => void complete(item)}>{busy ? t('Saving…') : t('Yes, it is done')}</button>
                    <button className="text-button" type="button" disabled={busy} onClick={() => setAsking(null)}>{t('Not yet')}</button>
                  </div>
                : <button className="text-button" type="button" onClick={() => { setNotice(null); setAsking(item.id); }}>{t('Mark as completed')}</button>}
            </div>
          </article>)}</div> : <ListEmpty list={list} title={t('Nothing to do')} text={t('All your homework is completed.')} />}
          <Pagination list={list} label={t('Homework pages')} />
        </section>}
  </>;
}
