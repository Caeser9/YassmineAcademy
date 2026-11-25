'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, StudentLearningResponse } from '@yassmine/shared';
import { useStudentDashboard } from '../components/student-dashboard-provider';

export default function HomeworkPage() {
  const { apiBaseUrl } = useStudentDashboard();
  const [data, setData] = useState<StudentLearningResponse | null>(null);
  const [message, setMessage] = useState('Loading homework…');
  useEffect(() => { void apiFetch(`${apiBaseUrl}/v1/lessons/learning`, { credentials: 'include' }).then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Homework could not be loaded.'); return p as StudentLearningResponse; }).then(setData).catch((e: unknown) => setMessage(e instanceof Error ? e.message : 'Homework could not be loaded.')); }, [apiBaseUrl]);
  async function complete(id: string) { const r = await apiFetch(`${apiBaseUrl}/v1/lessons/homework/${id}/complete`, { method: 'POST', credentials: 'include' }); const p: unknown = await r.json().catch(() => null); if (r.ok) setData(p as StudentLearningResponse); else setMessage((p as ApiError | null)?.error?.message ?? 'Homework could not be updated.'); }
  return <><section className="dashboard-hero"><p className="home-eyebrow">Homework</p><h1>Stay on track.</h1><p>Assignments from your teacher, with their instructions and due dates.</p></section>{!data ? <p className="signup-feedback form-error" role="status">{message}</p> : data.homework.length ? <section className="learning-list">{data.homework.map((item) => <article className="dashboard-panel" key={item.id}><p className="dashboard-card-label">{item.completedAt ? 'Completed' : item.dueAt ? `Due ${item.dueAt}` : 'No due date'}</p><h2>{item.title}</h2><p>{item.instructions}</p><button className="text-button" type="button" disabled={Boolean(item.completedAt)} onClick={() => void complete(item.id)}>{item.completedAt ? 'Completed' : 'Mark as completed'}</button></article>)}</section> : <section className="dashboard-section dashboard-empty-page"><h2>No homework yet</h2><p>Your teacher can add exercises after a lesson.</p></section>}</>;
}
