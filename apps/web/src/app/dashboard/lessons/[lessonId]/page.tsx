'use client';

import { apiFetch } from '@/lib/api-fetch';

import { use, useCallback, useEffect, useState } from 'react';
import type { ApiError, LessonDetailResponse } from '@yassmine/shared';
import { formatDateTime, levelLabel, useStudentDashboard } from '../../components/student-dashboard-provider';
import { AbsenceControl } from '../../../components/absence-control';
import { JoinLessonButton } from '../../../components/join-lesson-button';
import { LoadingState } from '../../../components/page-loader';

const statusLabels: Record<LessonDetailResponse['status'], string> = { scheduled: 'Scheduled', cancelled: 'Cancelled', completed: 'Done', no_show: 'Missed' };

export default function StudentLessonDetailPage({ params }: { params: Promise<{ lessonId: string }> }) {
  const { lessonId } = use(params);
  const { apiBaseUrl, viewerTimeZone } = useStudentDashboard();
  const [lesson, setLesson] = useState<LessonDetailResponse | null>(null);
  const [message, setMessage] = useState('Loading lesson…');

  const load = useCallback(() => void apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}`, { credentials: 'include' })
    .then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Lesson could not be loaded.'); return p as LessonDetailResponse; })
    .then((result) => { setLesson(result); setMessage(''); })
    .catch((e: unknown) => setMessage(e instanceof Error ? e.message : 'Lesson could not be loaded.')), [apiBaseUrl, lessonId]);
  useEffect(load, [load]);

  async function cancel() { if (!window.confirm('Cancel this lesson?')) return; const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/cancel`, { method: 'POST', credentials: 'include' }); const p: unknown = await r.json().catch(() => null); if (r.ok) { setMessage((p as { message: string }).message); load(); } else setMessage((p as ApiError | null)?.error?.message ?? 'Lesson could not be cancelled.'); }
  if (!lesson) return <LoadingState message={message} />;

  const minutes = Math.round((new Date(lesson.endsAt).getTime() - new Date(lesson.startsAt).getTime()) / 60_000);
  const isClassSession = Boolean(lesson.className);

  return <>
    <a className="teacher-back-link" href="/dashboard/lessons">← My lessons</a>
    <section className="dashboard-hero">
      <p className="home-eyebrow">{lesson.className ?? (lesson.kind === 'trial' ? 'Trial lesson' : 'Your lesson')}</p>
      <h1>{formatDateTime(lesson.startsAt, viewerTimeZone)}</h1>
      <p>{minutes} min · {levelLabel(lesson.level)} <span className={`lesson-status lesson-status-${lesson.status}`}>{statusLabels[lesson.status]}</span></p>
    </section>

    <section className="teacher-detail-grid">
      <article className="teacher-meet-panel">
        <p className="dashboard-card-label">Online classroom</p>
        <h2>Join the lesson</h2>
        <p>The button opens {lesson.videoUrl?.includes('meet.google.com') ? 'Google Meet' : 'the video meeting'} in a new tab. It becomes active 5 minutes before the start.</p>
        <JoinLessonButton startsAt={lesson.startsAt} endsAt={lesson.endsAt} status={lesson.status} url={lesson.videoUrl} timeZone={viewerTimeZone} onWindowOpen={load} waitsForTeacher={lesson.waitsForTeacher} paymentRequired={lesson.paymentRequired} />
      </article>

      <article>
        <p className="dashboard-card-label">{isClassSession ? 'Absence' : 'Cancellation'}</p>
        <h2>Need to change plans?</h2>
        <p>{isClassSession
          ? 'If you cannot attend, announce your absence here: your teacher is told at once.'
          : lesson.canCancel ? 'You can still cancel this lesson.' : 'Online cancellation is no longer available.'}</p>
        {isClassSession ? lesson.absence && lesson.status === 'scheduled' ? <AbsenceControl path={`/lessons/${lesson.id}/absence`} absence={lesson.absence} timeZone={viewerTimeZone} onChange={(absence) => setLesson({ ...lesson, absence })} /> : null : <button className="text-button" disabled={!lesson.canCancel} type="button" onClick={() => void cancel()}>Cancel lesson</button>}
      </article>
    </section>

    {lesson.sharedNotes ? (
      <section className="dashboard-section">
        <p className="dashboard-card-label">Lesson notes</p>
        <h2>What you covered</h2>
        <p className="dashboard-notes">{lesson.sharedNotes}</p>
      </section>
    ) : null}

    {message && !message.startsWith('Loading') ? <p className="signup-feedback" role="status">{message}</p> : null}
  </>;
}
