'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, LessonHomework, StudentLearningResponse } from '@yassmine/shared';
import { useStudentDashboard } from '../components/student-dashboard-provider';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../components/list-controls';

type HomeworkFilters = { state: string; due: string };
const today = () => new Date().toISOString().slice(0, 10);

export default function HomeworkPage() {
  const { apiBaseUrl } = useStudentDashboard();
  const [data, setData] = useState<StudentLearningResponse | null>(null);
  const [message, setMessage] = useState('Loading homework…');
  useEffect(() => { void apiFetch(`${apiBaseUrl}/v1/lessons/learning`).then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Homework could not be loaded.'); return p as StudentLearningResponse; }).then(setData).catch((e: unknown) => setMessage(e instanceof Error ? e.message : 'Homework could not be loaded.')); }, [apiBaseUrl]);
  async function complete(id: string) { const r = await apiFetch(`${apiBaseUrl}/v1/lessons/homework/${id}/complete`, { method: 'POST' }); const p: unknown = await r.json().catch(() => null); if (r.ok) setData(p as StudentLearningResponse); else setMessage((p as ApiError | null)?.error?.message ?? 'Homework could not be updated.'); }

  const { list, pageItems } = useClientList<LessonHomework, HomeworkFilters>(data?.homework ?? [], {
    text: (item) => `${item.title} ${item.instructions}`,
    filters: {
      state: (item, value) => (value === 'done') === Boolean(item.completedAt),
      due: (item, value) => value === 'overdue' ? Boolean(item.dueAt && !item.completedAt && item.dueAt < today()) : value === 'dated' ? Boolean(item.dueAt) : !item.dueAt,
    },
    initialFilters: { state: 'todo', due: 'all' },
    pageSize: 10,
  });

  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">Homework</p><h1>Stay on track.</h1><p>Assignments from your teacher, with their instructions and due dates.</p></section>
    {!data ? <p className="signup-feedback form-error" role="status">{message}</p>
      : !data.homework.length ? <section className="dashboard-section dashboard-empty-page"><h2>No homework yet</h2><p>Your teacher can add exercises after a lesson.</p></section>
      : <section className="dashboard-section" aria-label="Homework">
          <ListToolbar list={list} placeholder="Title or instructions">
            <FilterSelect label="Show" value={list.filters.state} options={[['todo', 'To do'], ['done', 'Completed'], ['all', 'All']]} onChange={(value) => list.setFilter('state', value)} />
            <FilterSelect label="Due date" value={list.filters.due} options={[['all', 'Any'], ['overdue', 'Overdue'], ['dated', 'With a due date'], ['none', 'No due date']]} onChange={(value) => list.setFilter('due', value)} />
          </ListToolbar>
          <ListSummary list={list} noun="assignment" />
          {pageItems.length ? <div className="learning-list">{pageItems.map((item) => <article className="dashboard-panel" key={item.id}>
            <p className="dashboard-card-label">{item.completedAt ? 'Completed' : item.dueAt ? `Due ${item.dueAt}${item.dueAt < today() ? ' · overdue' : ''}` : 'No due date'}</p>
            <h2>{item.title}</h2><p>{item.instructions}</p>
            <button className="text-button" type="button" disabled={Boolean(item.completedAt)} onClick={() => void complete(item.id)}>{item.completedAt ? 'Completed' : 'Mark as completed'}</button>
          </article>)}</div> : <ListEmpty list={list} title="Nothing to do" text="All your homework is completed." />}
          <Pagination list={list} label="Homework pages" />
        </section>}
  </>;
}
