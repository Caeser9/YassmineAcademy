'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, LessonVocabulary, StudentLearningResponse } from '@yassmine/shared';
import { useStudentDashboard } from '../components/student-dashboard-provider';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../components/list-controls';
import { RichText, richTextPlain } from '../../components/rich-text';
import { LoadingState } from '../../components/page-loader';

export default function VocabularyPage() {
  const { apiBaseUrl } = useStudentDashboard();
  const [data, setData] = useState<StudentLearningResponse | null>(null);
  const [message, setMessage] = useState('Loading vocabulary…');
  useEffect(() => { void apiFetch(`${apiBaseUrl}/v1/lessons/learning`).then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Vocabulary could not be loaded.'); return p as StudentLearningResponse; }).then(setData).catch((e: unknown) => setMessage(e instanceof Error ? e.message : 'Vocabulary could not be loaded.')); }, [apiBaseUrl]);
  async function review(id: string) { const r = await apiFetch(`${apiBaseUrl}/v1/lessons/vocabulary/${id}/review`, { method: 'POST' }); const p: unknown = await r.json().catch(() => null); if (r.ok) setData(p as StudentLearningResponse); else setMessage((p as ApiError | null)?.error?.message ?? 'Vocabulary could not be updated.'); }

  const { list, pageItems } = useClientList<LessonVocabulary, { state: string }>(data?.vocabulary ?? [], {
    text: (item) => `${item.term} ${richTextPlain(item.definition)} ${item.example ?? ''}`,
    filters: { state: (item, value) => (value === 'reviewed') === Boolean(item.reviewedAt) },
    initialFilters: { state: 'all' },
    pageSize: 12,
  });

  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">Vocabulary</p><h1>Keep new words active.</h1><p>Review words and phrases from your lessons.</p></section>
    {!data ? <LoadingState message={message} />
      : !data.vocabulary.length ? <section className="dashboard-section dashboard-empty-page"><h2>No vocabulary yet</h2><p>Words from your lessons will appear here.</p></section>
      : <section className="dashboard-section" aria-label="Vocabulary">
          <ListToolbar list={list} placeholder="Word, definition or example">
            <FilterSelect label="Show" value={list.filters.state} options={[['all', 'All words'], ['to_review', 'To review'], ['reviewed', 'Reviewed']]} onChange={(value) => list.setFilter('state', value)} />
          </ListToolbar>
          <ListSummary list={list} noun="word" />
          {pageItems.length ? <div className="learning-list">{pageItems.map((item) => <article className="dashboard-panel" key={item.id}>
            <p className="dashboard-card-label">{item.reviewedAt ? 'Reviewed' : 'To review'}</p>
            <h2>{item.term}</h2><RichText text={item.definition} />{item.example ? <p><em>{item.example}</em></p> : null}
            <button className="text-button" type="button" disabled={Boolean(item.reviewedAt)} onClick={() => void review(item.id)}>{item.reviewedAt ? 'Reviewed' : 'Mark as reviewed'}</button>
          </article>)}</div> : <ListEmpty list={list} title="No word" text="" />}
          <Pagination list={list} label="Vocabulary pages" />
        </section>}
  </>;
}
