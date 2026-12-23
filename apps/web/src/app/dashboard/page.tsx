'use client';

import { useCallback } from 'react';
import type { StudentDashboardResponse } from '@yassmine/shared';
import { apiFetch } from '@/lib/api-fetch';
import { JoinLessonButton } from '../components/join-lesson-button';
import { isLessonDay } from '@yassmine/shared';
import { formatDateTime, lessonLabel, levelLabel, useStudentDashboard } from './components/student-dashboard-provider';
import { dateLocale, t } from '@/lib/i18n';

function firstName(displayName: string | null, email: string) {
  const candidate = (displayName ?? email.split('@')[0] ?? 'there').trim();
  return candidate.split(/\s+/)[0] || 'there';
}

export default function DashboardOverviewPage() {
  const { dashboard, setDashboard, viewerTimeZone, apiBaseUrl } = useStudentDashboard();
  // The meeting link is only sent once the join window opens: reload the dashboard at that moment.
  const refreshDashboard = useCallback(() => {
    void apiFetch(`${apiBaseUrl}/v1/dashboard/student`).then(async (response) => { if (response.ok) { const fresh = await response.json() as StudentDashboardResponse; setDashboard(() => fresh); } }).catch(() => undefined);
  }, [apiBaseUrl, setDashboard]);
  const { profile, upcomingLessons, pastLessons } = dashboard;
  const nextLesson = upcomingLessons[0];
  const name = firstName(profile.displayName, profile.email);
  const unreadNotifications = dashboard.unreadNotificationsCount ?? 0;
  const isNextLessonToday = nextLesson ? isLessonDay(nextLesson.startsAt, nextLesson.endsAt, viewerTimeZone) : false;

  return <>
    <section className="dashboard-hero" aria-labelledby="dashboard-title">
      <p className="home-eyebrow">{t('Student space')}</p>
      <h1 id="dashboard-title">{t('Hello {name}.', { name })}</h1>
      <p>{t('Level: {v1} · Goal: {v3}', { v1: nextLesson ? levelLabel(nextLesson.level) : t('To be confirmed'), v3: profile.learningGoal ?? t('Set your learning goal in your profile.') })}</p>
    </section>

    {nextLesson && isNextLessonToday ? (
      <section className="dashboard-section next-lesson-join" aria-labelledby="next-lesson-title">
        <div>
          <p className="dashboard-card-label">{t('Today')}</p>
          <h2 id="next-lesson-title">{t('{lessonLabel} at {v2}', { lessonLabel: lessonLabel(nextLesson), v2: new Intl.DateTimeFormat(dateLocale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: viewerTimeZone }).format(new Date(nextLesson.startsAt)) })}</h2>
          <p>{Math.round((new Date(nextLesson.endsAt).getTime() - new Date(nextLesson.startsAt).getTime()) / 60_000)} {t('min ·')} <a href={`/dashboard/lessons/${nextLesson.id}`}>{t('Lesson details')}</a></p>
        </div>
        <JoinLessonButton startsAt={nextLesson.startsAt} endsAt={nextLesson.endsAt} status={nextLesson.status} url={nextLesson.videoUrl} timeZone={viewerTimeZone} onWindowOpen={refreshDashboard} waitsForTeacher={nextLesson.waitsForTeacher} paymentRequired={nextLesson.paymentRequired} />
      </section>
    ) : null}

    {unreadNotifications > 0 && (
      <div className="dashboard-notification-alert">
        <p>
          {t('🔔 You have')} <strong>{unreadNotifications}</strong> {unreadNotifications > 1 ? t('new notifications.') : t('new notification.')}
        </p>
        <a href="/dashboard/notifications">{t('See them →')}</a>
      </div>
    )}

    <section className="dashboard-summary" aria-label={t('Learning summary')}>
      <a href="/dashboard/credits"><span className="dashboard-stat-number">{dashboard.lessonCredits}</span><span>{dashboard.lessonCredits < 0 ? t('Session balance (to pay)') : t('Sessions left')}</span></a>
      <a href="/dashboard/lessons"><span className="dashboard-stat-number">{pastLessons.length}</span><span>{t('Past lessons')}</span></a>
      <a href="/dashboard/homework"><span className="dashboard-stat-number">{dashboard.homeworkCount}</span><span>{t('Homework to do')}</span></a>
      <a href="/dashboard/vocabulary"><span className="dashboard-stat-number">{dashboard.vocabularyToReview}</span><span>{t('Words to review')}</span></a>
    </section>

    <section className="dashboard-section" aria-labelledby="next-lesson-title">
      <div className="dashboard-section-heading"><div><p className="dashboard-card-label">{t('Your schedule')}</p><h2 id="next-lesson-title">{t('Next lesson')}</h2></div><a href="/dashboard/lessons">{t('See all lessons')}</a></div>
      {nextLesson ? <article className="lesson-card lesson-card-upcoming"><div><p className="dashboard-card-label">{lessonLabel(nextLesson)}</p><h3>{formatDateTime(nextLesson.startsAt, viewerTimeZone)}</h3><p>{t('60 min · Video call · {levelLabel}', { levelLabel: levelLabel(nextLesson.level) })}</p></div><div className="lesson-card-action"><span>{t('Shown in {viewerTimeZone}', { viewerTimeZone })}</span><p>{nextLesson.canCancel ? t('Cancellation available until {formatDateTime}.', { formatDateTime: formatDateTime(nextLesson.cancellationDeadline!, viewerTimeZone) }) : t('Online cancellation is no longer available.')}</p></div></article> : <article className="dashboard-empty"><h3>{t('No upcoming lessons')}</h3><p>{t('Choose a group that suits you, or tell your teacher when you are free.')}</p><a className="home-primary-action" href="/dashboard/groups">{t('Find a group')}</a></article>}
    </section>

    <div className="dashboard-two-columns">
      <section className="dashboard-section dashboard-panel" aria-labelledby="overview-homework-title"><p className="dashboard-card-label">{t('Homework')}</p><h2 id="overview-homework-title">{t('Stay on track.')}</h2><p>{dashboard.homeworkCount ? t('You have {homeworkCount} items to complete.', { homeworkCount: dashboard.homeworkCount }) : t('No homework has been assigned yet.')}</p><a href="/dashboard/homework">{t('Open homework')}</a></section>
      <section className="dashboard-section dashboard-panel" aria-labelledby="overview-vocabulary-title"><p className="dashboard-card-label">{t('Vocabulary')}</p><h2 id="overview-vocabulary-title">{t('Keep new words active.')}</h2><p>{dashboard.vocabularyToReview ? t('{vocabularyToReview} words are ready to review.', { vocabularyToReview: dashboard.vocabularyToReview }) : t('Your review list will grow from your lesson notes.')}</p><a href="/dashboard/vocabulary">{t('Open vocabulary')}</a></section>
    </div>
  </>;
}
