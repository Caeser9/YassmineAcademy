'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useCallback, useEffect, useState } from 'react';
import type { GoogleConnectionStatus, LessonDetailResponse, TeacherLessonOverview } from '@yassmine/shared';
import { StartLessonPanel } from './start-lesson-panel';
import { dateLocale, t } from '@/lib/i18n';

function sameDay(a: Date, b: Date, timeZone: string) {
  const key = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  return key(a) === key(b);
}

/** Overview card for the very next session, with the same "Start lesson" button as the lesson page. */
export function NextSessionCard({ next, apiBaseUrl, timeZone }: { next: TeacherLessonOverview; apiBaseUrl: string; timeZone: string }) {
  const [lesson, setLesson] = useState<LessonDetailResponse | null>(null);
  const [google, setGoogle] = useState<GoogleConnectionStatus | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    void apiFetch(`${apiBaseUrl}/v1/lessons/${next.id}`).then(async (response) => response.ok ? setLesson(await response.json() as LessonDetailResponse) : undefined).catch(() => undefined);
    void apiFetch(`${apiBaseUrl}/v1/teacher/google`).then(async (response) => response.ok ? setGoogle(await response.json() as GoogleConnectionStatus) : undefined).catch(() => undefined);
  }, [apiBaseUrl, next.id]);
  const patchLesson = useCallback((patch: Partial<LessonDetailResponse>) => setLesson((current) => current ? { ...current, ...patch } : current), []);

  const startsAt = new Date(next.startsAt);
  const minutes = Math.round((new Date(next.endsAt).getTime() - startsAt.getTime()) / 60_000);
  const time = new Intl.DateTimeFormat(dateLocale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(startsAt);
  const when = startsAt <= new Date() ? t('In progress since {time}', { time })
    : sameDay(startsAt, new Date(), timeZone) ? t('Today at {time}', { time })
    : t('{v0} at {time}', { v0: new Intl.DateTimeFormat(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long', timeZone }).format(startsAt), time });

  return <section className="dashboard-section next-lesson-join teacher-next-session" aria-labelledby="teacher-next-title">
    <div>
      <p className="dashboard-card-label">{t('Next session')}</p>
      <h2 id="teacher-next-title">{next.studentName}</h2>
      <p>{when} · {minutes} {t('min ·')} {next.classId ? t('Class session') : t('Individual lesson')} · <a href={`/teacher/dashboard/lessons/${next.id}`}>{t('Session details')}</a></p>
      {message ? <p className="teacher-next-message" role="status">{message}</p> : null}
    </div>
    <div className="teacher-next-actions">
      {lesson
        ? <StartLessonPanel lesson={lesson} google={google} apiBaseUrl={apiBaseUrl} timeZone={timeZone} onChange={patchLesson} onMessage={setMessage} />
        : <p className="teacher-muted">{t('Loading…')}</p>}
    </div>
  </section>;
}
