'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useCallback, useState } from 'react';
import type { ApiError, GoogleConnectionStatus, LessonDetailResponse, StartMeetResponse } from '@yassmine/shared';
import { JoinLessonButton } from '../../../components/join-lesson-button';
import { dateLocale, t } from '@/lib/i18n';

type StartableLesson = Pick<LessonDetailResponse, 'id' | 'startsAt' | 'endsAt' | 'status' | 'videoUrl' | 'studentsNotifiedAt' | 'classId'>;

/**
 * The teacher's "Start lesson" button with its notification line, shared by the overview and the
 * lesson page. Starting opens the meeting and tells the students once; "Resend notification" tells
 * them again on purpose.
 */
export function StartLessonPanel({ lesson, google, apiBaseUrl, timeZone, compact, onChange, onMessage }: {
  lesson: StartableLesson;
  google: GoogleConnectionStatus | null;
  apiBaseUrl: string;
  timeZone: string;
  compact?: boolean;
  onChange: (patch: Partial<LessonDetailResponse>) => void;
  onMessage: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const lessonId = lesson.id;

  // While the Google Meet is being created automatically, only the link is refreshed.
  const refreshLink = useCallback(() => {
    void apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}`)
      .then(async (response) => response.ok ? await response.json() as LessonDetailResponse : null)
      .then((fresh) => { if (fresh) onChange({ videoUrl: fresh.videoUrl, studentsNotifiedAt: fresh.studentsNotifiedAt }); })
      .catch(() => undefined);
  }, [apiBaseUrl, lessonId, onChange]);

  async function start() {
    setBusy(true);
    // Opened synchronously so the browser does not block it as a pop-up.
    const tab = window.open('', '_blank');
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/start-meet`, { method: 'POST' });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('The lesson could not be started.'));
      const result = payload as StartMeetResponse;
      if (tab) { tab.opener = null; tab.location.href = result.meetUrl; } else window.open(result.meetUrl, '_blank', 'noopener,noreferrer');
      onChange({ videoUrl: result.meetUrl, studentsNotifiedAt: result.notifiedAt });
      onMessage(!result.notified ? t('Meeting reopened. Your students were already notified, so nothing was sent again.')
        : `${result.emailSent ? t('Lesson started: your students were notified by email and on their dashboard.') : t('Lesson started.')}${result.withoutCredit ? t(' {withoutCredit} student{v1} no credit left and did not get the link. You can let them in from the session page.', { withoutCredit: result.withoutCredit, v1: result.withoutCredit > 1 ? 's have' : ' has' }) : ''}`);
    } catch (error) {
      tab?.close();
      onMessage(error instanceof Error ? error.message : t('The lesson could not be started.'));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!window.confirm(t('Send the notification and email to your students again?'))) return;
    setBusy(true);
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/resend-notification`, { method: 'POST' });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('The notification could not be sent.'));
      onChange({ studentsNotifiedAt: (payload as StartMeetResponse).notifiedAt });
      onMessage(t('Your students were notified again.'));
    } catch (error) {
      onMessage(error instanceof Error ? error.message : t('The notification could not be sent.'));
    } finally {
      setBusy(false);
    }
  }

  // Known to be impossible: no link, and no Google account to create one.
  const blocked = !lesson.videoUrl && google !== null && !google.connected;
  const running = lesson.status === 'scheduled' && new Date(lesson.endsAt) > new Date();
  return <>
    <JoinLessonButton startsAt={lesson.startsAt} endsAt={lesson.endsAt} status={lesson.status} url={lesson.videoUrl} timeZone={timeZone} compact={compact}
      onWindowOpen={google?.connected && google.creationMode === 'automatic' ? refreshLink : undefined}
      onStart={() => void start()} starting={busy} startBlocked={blocked}
      missingLinkHint={blocked ? <>{t('This lesson has no meeting link yet.')} {lesson.classId
        ? <a href={`/teacher/dashboard/classes/${lesson.classId}#settings`}>{t('Add a fixed link to the class')}</a>
        : <a href={`/teacher/dashboard/lessons/${lesson.id}`}>{t('Add a link to the lesson')}</a>}{google?.configured ? <>{t(', or')} <a href="/teacher/dashboard/classes">{t('connect your Google account')}</a></> : null}{t(', then come back here.')}</> : undefined} />
    {lesson.studentsNotifiedAt && running
      ? <p className="meet-notified" role="status">
          <span aria-hidden="true">✓</span> {t('Students notified at')} {new Intl.DateTimeFormat(dateLocale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(lesson.studentsNotifiedAt))}{t('. Clicking Start lesson again only reopens the meeting.')}
          {' '}<button className="link-button" type="button" disabled={busy} onClick={() => void resend()}>{t('Resend notification')}</button>
        </p>
      : null}
  </>;
}
