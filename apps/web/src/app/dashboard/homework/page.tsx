'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, LessonHomework, StudentLearningResponse } from '@yassmine/shared';
import { useStudentDashboard } from '../components/student-dashboard-provider';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../components/list-controls';
import { RichText, richTextPlain } from '../../components/rich-text';
import { LoadingState } from '../../components/page-loader';
import { dueDate, HomeworkStatus } from '../../components/homework-status';

type HomeworkFilters = { state: string; due: string };

export default function HomeworkPage() {
  const { apiBaseUrl } = useStudentDashboard();
  const [data, setData] = useState<StudentLearningResponse | null>(null);
  const [message, setMessage] = useState('Loading homework…');
  /** The homework whose confirmation is asked. */
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { void apiFetch(`${apiBaseUrl}/v1/lessons/learning`).then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Homework could not be loaded.'); return p as StudentLearningResponse; }).then(setData).catch((e: unknown) => setMessage(e instanceof Error ? e.message : 'Homework could not be loaded.')); }, [apiBaseUrl]);
  async function complete(item: LessonHomework) {
    setBusy(true);
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/lessons/homework/${item.id}/complete`, { method: 'POST' });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'Homework could not be updated.');
      const learning = payload as StudentLearningResponse;
      setData(learning); setAsking(null);
      const late = learning.homework.find((entry) => entry.id === item.id)?.onTime === false;
      setNotice({ ok: true, text: `“${item.title}” is confirmed${late ? ', after its due date' : item.dueAt ? ', on time' : ''}. Your teacher can see it.` });
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : 'Homework could not be updated.' });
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
    <section className="dashboard-hero"><p className="home-eyebrow">Homework</p><h1>Stay on track.</h1><p>Assignments from your teacher, with their instructions and due dates.</p></section>
    {notice ? <p className={`class-notice ${notice.ok ? 'class-notice-success' : 'class-notice-error'}`} role={notice.ok ? 'status' : 'alert'}>{notice.text}</p> : null}
    {!data ? <LoadingState message={message} />
      : !data.homework.length ? <section className="dashboard-section dashboard-empty-page"><h2>No homework yet</h2><p>Your teacher can add exercises after a lesson.</p></section>
      : <section className="dashboard-section" aria-label="Homework">
          {waiting ? <p className="teacher-muted">Confirm each homework before its due date: your teacher sees that it was done on time. You get a reminder the day before for those not confirmed yet.</p> : null}
          <ListToolbar list={list} placeholder="Title or instructions">
            <FilterSelect label="Show" value={list.filters.state} options={[['todo', 'To do'], ['done', 'Completed'], ['all', 'All']]} onChange={(value) => list.setFilter('state', value)} />
            <FilterSelect label="Due date" value={list.filters.due} options={[['all', 'Any'], ['overdue', 'Overdue'], ['dated', 'With a due date'], ['none', 'No due date']]} onChange={(value) => list.setFilter('due', value)} />
          </ListToolbar>
          <ListSummary list={list} noun="assignment" />
          {pageItems.length ? <div className="learning-list">{pageItems.map((item) => <article className="dashboard-panel" key={item.id}>
            <p className="dashboard-card-label">{item.dueAt ? `Due ${dueDate(item.dueAt)}${item.overdue ? ' · overdue' : ''}` : 'No due date'}</p>
            <h2>{item.title}</h2><RichText text={item.instructions} />
            <div className="homework-actions">
              {item.completedAt ? <><HomeworkStatus item={item} dueAt={item.dueAt} overdue={item.overdue} /><small>Confirmed on {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.completedAt))}</small></>
                : asking === item.id ? <div className="homework-confirm" role="group" aria-label={`Confirm ${item.title}`}>
                    <p>Is it really finished? Your teacher will be told{item.overdue ? ', as late' : ''}.</p>
                    <button className="register-button compact" type="button" autoFocus disabled={busy} onClick={() => void complete(item)}>{busy ? 'Saving…' : 'Yes, it is done'}</button>
                    <button className="text-button" type="button" disabled={busy} onClick={() => setAsking(null)}>Not yet</button>
                  </div>
                : <button className="text-button" type="button" onClick={() => { setNotice(null); setAsking(item.id); }}>Mark as completed</button>}
            </div>
          </article>)}</div> : <ListEmpty list={list} title="Nothing to do" text="All your homework is completed." />}
          <Pagination list={list} label="Homework pages" />
        </section>}
  </>;
}
