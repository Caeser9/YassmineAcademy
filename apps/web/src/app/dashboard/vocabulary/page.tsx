'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, StudentLearningResponse } from '@yassmine/shared';
import { useStudentDashboard } from '../components/student-dashboard-provider';

export default function VocabularyPage() {
  const { apiBaseUrl } = useStudentDashboard(); const [data, setData] = useState<StudentLearningResponse | null>(null); const [message, setMessage] = useState('Loading vocabulary…');
  useEffect(() => { void apiFetch(`${apiBaseUrl}/v1/lessons/learning`, { credentials: 'include' }).then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Vocabulary could not be loaded.'); return p as StudentLearningResponse; }).then(setData).catch((e: unknown) => setMessage(e instanceof Error ? e.message : 'Vocabulary could not be loaded.')); }, [apiBaseUrl]);
  async function review(id: string) { const r = await apiFetch(`${apiBaseUrl}/v1/lessons/vocabulary/${id}/review`, { method: 'POST', credentials: 'include' }); const p: unknown = await r.json().catch(() => null); if (r.ok) setData(p as StudentLearningResponse); else setMessage((p as ApiError | null)?.error?.message ?? 'Vocabulary could not be updated.'); }
  return <><section className="dashboard-hero"><p className="home-eyebrow">Vocabulary</p><h1>Keep new words active.</h1><p>Review words and phrases from your lessons.</p></section>{!data ? <p className="signup-feedback form-error" role="status">{message}</p> : data.vocabulary.length ? <section className="learning-list">{data.vocabulary.map((item) => <article className="dashboard-panel" key={item.id}><p className="dashboard-card-label">{item.reviewedAt ? 'Reviewed' : 'To review'}</p><h2>{item.term}</h2><p>{item.definition}</p>{item.example ? <p><em>{item.example}</em></p> : null}<button className="text-button" type="button" disabled={Boolean(item.reviewedAt)} onClick={() => void review(item.id)}>{item.reviewedAt ? 'Reviewed' : 'Mark as reviewed'}</button></article>)}</section> : <section className="dashboard-section dashboard-empty-page"><h2>No vocabulary yet</h2><p>Words from your lessons will appear here.</p></section>}</>;
}
