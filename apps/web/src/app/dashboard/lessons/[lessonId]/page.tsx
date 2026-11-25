'use client';

import { apiFetch } from '@/lib/api-fetch';

import { use, useEffect, useState } from 'react';
import { isLessonDay, isLessonFutureDay, type ApiError, type LessonDetailResponse } from '@yassmine/shared';
import { formatDateTime, levelLabel, useStudentDashboard } from '../../components/student-dashboard-provider';

export default function StudentLessonDetailPage({ params }: { params: Promise<{ lessonId: string }> }) {
  const { lessonId } = use(params);
  const { apiBaseUrl, viewerTimeZone } = useStudentDashboard();
  const [lesson, setLesson] = useState<LessonDetailResponse | null>(null);
  const [message, setMessage] = useState('Loading lesson…');

  const load = () => void apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}`, { credentials: 'include' }).then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Lesson could not be loaded.'); return p as LessonDetailResponse; }).then(setLesson).catch((e: unknown) => setMessage(e instanceof Error ? e.message : 'Lesson could not be loaded.'));
  useEffect(load, [apiBaseUrl, lessonId]);

  async function cancel() { if (!window.confirm('Cancel this lesson?')) return; const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/cancel`, { method: 'POST', credentials: 'include' }); const p: unknown = await r.json().catch(() => null); if (r.ok) { setMessage((p as { message: string }).message); load(); } else setMessage((p as ApiError | null)?.error?.message ?? 'Lesson could not be cancelled.'); }
  if (!lesson) return <p className="signup-feedback form-error" role="status">{message}</p>;

  const finished = new Date(lesson.endsAt) <= new Date();
  const isToday = isLessonDay(lesson.startsAt, lesson.endsAt, viewerTimeZone);
  const isFuture = isLessonFutureDay(lesson.startsAt, viewerTimeZone);

  return <>
    <a className="teacher-back-link" href="/dashboard/lessons">← My lessons</a>
    <section className="dashboard-hero">
      <p className="home-eyebrow">Your lesson</p>
      <h1>{formatDateTime(lesson.startsAt, viewerTimeZone)}</h1>
      <p>60 min · {levelLabel(lesson.level)} <span className={`lesson-status lesson-status-${lesson.status}`}>{lesson.status}</span></p>
    </section>

    <section className="teacher-detail-grid">
      <article className="teacher-meet-panel">
        <p className="dashboard-card-label">Google Meet</p>
        <h2>Salle de cours</h2>

        {isToday && !finished ? (
          <div className="meet-today-box">
            <div className="meet-live-badge-group">
              <span className="meet-live-pulse" aria-hidden="true"></span>
              <span className="meet-live-label">JOUR J DU COURS</span>
            </div>
            <p>Votre cours a lieu aujourd&apos;hui ! Cliquez sur le bouton ci-dessous pour rejoindre directement votre professeur sur Google Meet.</p>
            <div className="meet-action-group">
              {lesson.videoUrl ? (
                <a
                  className="home-primary-action meet-start-btn"
                  href={lesson.videoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  🚀 Rejoindre la réunion Google Meet
                </a>
              ) : null}
            </div>
          </div>
        ) : isFuture ? (
          <div className="meet-future-box">
            <p className="meet-room-badge">🔒 Salle programmée</p>
            <p>Ce cours aura lieu le <strong>{formatDateTime(lesson.startsAt, viewerTimeZone)}</strong>.</p>
            <p className="teacher-muted">Le bouton pour rejoindre la salle Google Meet s&apos;activera automatiquement le jour J.</p>
          </div>
        ) : (
          <div className="meet-past-box">
            <p className="teacher-muted">Ce cours est terminé.</p>
          </div>
        )}
      </article>

      <article>
        <p className="dashboard-card-label">Cancellation</p>
        <h2>Need to change plans?</h2>
        <p>{lesson.canCancel ? 'You can still cancel this lesson.' : 'Online cancellation is no longer available.'}</p>
        <button className="text-button" disabled={!lesson.canCancel} type="button" onClick={() => void cancel()}>Cancel lesson</button>
      </article>
    </section>

    {lesson.lessonNotes ? (
      <section className="dashboard-section">
        <p className="dashboard-card-label">Lesson notes</p>
        <h2>What you covered</h2>
        <p className="dashboard-notes">{lesson.lessonNotes}</p>
      </section>
    ) : null}

    {message && <p className="signup-feedback" role="status">{message}</p>}
  </>;
}

