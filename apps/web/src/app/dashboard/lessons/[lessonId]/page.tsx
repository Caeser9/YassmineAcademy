'use client';

import { apiFetch } from '@/lib/api-fetch';

import { use, useCallback, useEffect, useState } from 'react';
import type { ApiError, LessonDetailResponse } from '@yassmine/shared';
import { formatDateTime, levelLabel, useStudentDashboard } from '../../components/student-dashboard-provider';
import { AbsenceControl } from '../../../components/absence-control';
import { JoinLessonButton } from '../../../components/join-lesson-button';
import { LoadingState } from '../../../components/page-loader';
import { lazyText, t } from '@/lib/i18n';

const statusLabels: Record<LessonDetailResponse['status'], string> = lazyText({ scheduled: 'Scheduled', cancelled: 'Cancelled', completed: 'Done', no_show: 'Missed' });

export default function StudentLessonDetailPage({ params }: { params: Promise<{ lessonId: string }> }) {
  const { lessonId } = use(params);
  const { apiBaseUrl, viewerTimeZone } = useStudentDashboard();
  const [lesson, setLesson] = useState<LessonDetailResponse | null>(null);
  const [message, setMessage] = useState(t('Loading lesson…'));

  const load = useCallback(() => void apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}`, { credentials: 'include' })
    .then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? t('Lesson could not be loaded.')); return p as LessonDetailResponse; })
    .then((result) => { setLesson(result); setMessage(''); })
    .catch((e: unknown) => setMessage(e instanceof Error ? e.message : t('Lesson could not be loaded.'))), [apiBaseUrl, lessonId]);
  useEffect(load, [load]);

  async function cancel() { if (!window.confirm(t('Cancel this lesson?'))) return; const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/cancel`, { method: 'POST', credentials: 'include' }); const p: unknown = await r.json().catch(() => null); if (r.ok) { setMessage((p as { message: string }).message); load(); } else setMessage((p as ApiError | null)?.error?.message ?? t('Lesson could not be cancelled.')); }
  if (!lesson) return <LoadingState message={message} />;

  const minutes = Math.round((new Date(lesson.endsAt).getTime() - new Date(lesson.startsAt).getTime()) / 60_000);
  const isClassSession = Boolean(lesson.className);

  return <>
    <a className="teacher-back-link" href="/dashboard/lessons">{t('← My lessons')}</a>
    <section className="dashboard-hero">
      <p className="home-eyebrow">{lesson.className ?? (lesson.kind === 'trial' ? t('Trial lesson') : t('Your lesson'))}</p>
      <h1>{formatDateTime(lesson.startsAt, viewerTimeZone)}</h1>
      <p>{minutes} {t('min ·')} {levelLabel(lesson.level)} <span className={`lesson-status lesson-status-${lesson.status}`}>{statusLabels[lesson.status]}</span></p>
    </section>

    <section className="teacher-detail-grid">
      <article className="teacher-meet-panel">
        <p className="dashboard-card-label">{t('Online classroom')}</p>
        <h2>{t('Join the lesson')}</h2>
        <p>{t('The button opens {v1} in a new tab. It becomes active 5 minutes before the start.', { v1: lesson.videoUrl?.includes('meet.google.com') ? t('Google Meet') : t('the video meeting') })}</p>
        <JoinLessonButton startsAt={lesson.startsAt} endsAt={lesson.endsAt} status={lesson.status} url={lesson.videoUrl} timeZone={viewerTimeZone} onWindowOpen={load} waitsForTeacher={lesson.waitsForTeacher} paymentRequired={lesson.paymentRequired} />
      </article>

      <article>
        <p className="dashboard-card-label">{isClassSession ? t('Absence') : t('Cancellation')}</p>
        <h2>{t('Need to change plans?')}</h2>
        <p>{isClassSession
          ? t('If you cannot attend, announce your absence here: your teacher is told at once.')
          : lesson.canCancel ? t('You can still cancel this lesson.') : t('Online cancellation is no longer available.')}</p>
        {isClassSession ? lesson.absence && lesson.status === 'scheduled' ? <AbsenceControl path={`/lessons/${lesson.id}/absence`} absence={lesson.absence} timeZone={viewerTimeZone} onChange={(absence) => setLesson({ ...lesson, absence })} /> : null : <button className="text-button" disabled={!lesson.canCancel} type="button" onClick={() => void cancel()}>{t('Cancel lesson')}</button>}
      </article>
    </section>

    {lesson.sharedNotes ? (
      <section className="dashboard-section">
        <p className="dashboard-card-label">{t('Lesson notes')}</p>
        <h2>{t('What you covered')}</h2>
        <p className="dashboard-notes">{lesson.sharedNotes}</p>
      </section>
    ) : null}

    {message && !message.startsWith(t('Loading')) ? <p className="signup-feedback" role="status">{message}</p> : null}
  </>;
}
