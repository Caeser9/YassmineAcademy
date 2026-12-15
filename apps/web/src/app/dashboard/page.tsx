'use client';

import { useCallback } from 'react';
import type { StudentDashboardResponse } from '@yassmine/shared';
import { apiFetch } from '@/lib/api-fetch';
import { JoinLessonButton } from '../components/join-lesson-button';
import { isLessonDay } from '@yassmine/shared';
import { formatDateTime, lessonLabel, levelLabel, useStudentDashboard } from './components/student-dashboard-provider';
import { GuardianRequests } from './components/guardian-requests';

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
      <p className="home-eyebrow">Student space</p>
      <h1 id="dashboard-title">Hello {name}.</h1>
      <p>Level: {nextLesson ? levelLabel(nextLesson.level) : 'To be confirmed'} · Goal: {profile.learningGoal ?? 'Set your learning goal in your profile.'}</p>
    </section>

    {nextLesson && isNextLessonToday ? (
      <section className="dashboard-section next-lesson-join" aria-labelledby="next-lesson-title">
        <div>
          <p className="dashboard-card-label">Today</p>
          <h2 id="next-lesson-title">{lessonLabel(nextLesson)} at {new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: viewerTimeZone }).format(new Date(nextLesson.startsAt))}</h2>
          <p>{Math.round((new Date(nextLesson.endsAt).getTime() - new Date(nextLesson.startsAt).getTime()) / 60_000)} min · <a href={`/dashboard/lessons/${nextLesson.id}`}>Lesson details</a></p>
        </div>
        <JoinLessonButton startsAt={nextLesson.startsAt} endsAt={nextLesson.endsAt} status={nextLesson.status} url={nextLesson.videoUrl} timeZone={viewerTimeZone} onWindowOpen={refreshDashboard} waitsForTeacher={nextLesson.waitsForTeacher} />
      </section>
    ) : null}

    {unreadNotifications > 0 && (
      <div className="dashboard-notification-alert">
        <p>
          🔔 Vous avez <strong>{unreadNotifications}</strong> nouvelle{unreadNotifications > 1 ? 's' : ''} notification{unreadNotifications > 1 ? 's' : ''}.
        </p>
        <a href="/dashboard/notifications">Voir l&apos;historique →</a>
      </div>
    )}

    <GuardianRequests />

    <section className="dashboard-summary" aria-label="Learning summary">
      <a href="/dashboard/credits"><span className="dashboard-stat-number">{dashboard.lessonCredits}</span><span>{dashboard.lessonCredits < 0 ? 'Session balance (to pay)' : 'Sessions left'}</span></a>
      <a href="/dashboard/lessons"><span className="dashboard-stat-number">{pastLessons.length}</span><span>Past lessons</span></a>
      <a href="/dashboard/homework"><span className="dashboard-stat-number">{dashboard.homeworkCount}</span><span>Homework to do</span></a>
      <a href="/dashboard/vocabulary"><span className="dashboard-stat-number">{dashboard.vocabularyToReview}</span><span>Words to review</span></a>
    </section>

    <section className="dashboard-section" aria-labelledby="next-lesson-title">
      <div className="dashboard-section-heading"><div><p className="dashboard-card-label">Your schedule</p><h2 id="next-lesson-title">Next lesson</h2></div><a href="/dashboard/lessons">See all lessons</a></div>
      {nextLesson ? <article className="lesson-card lesson-card-upcoming"><div><p className="dashboard-card-label">{lessonLabel(nextLesson)}</p><h3>{formatDateTime(nextLesson.startsAt, viewerTimeZone)}</h3><p>60 min · Video call · {levelLabel(nextLesson.level)}</p></div><div className="lesson-card-action"><span>Shown in {viewerTimeZone}</span><p>{nextLesson.canCancel ? `Cancellation available until ${formatDateTime(nextLesson.cancellationDeadline!, viewerTimeZone)}.` : 'Online cancellation is no longer available.'}</p></div></article> : <article className="dashboard-empty"><h3>No upcoming lessons</h3><p>Choose a group that suits you, or tell your teacher when you are free.</p><a className="home-primary-action" href="/dashboard/groups">Find a group</a></article>}
    </section>

    <div className="dashboard-two-columns">
      <section className="dashboard-section dashboard-panel" aria-labelledby="overview-homework-title"><p className="dashboard-card-label">Homework</p><h2 id="overview-homework-title">Stay on track.</h2><p>{dashboard.homeworkCount ? `You have ${dashboard.homeworkCount} items to complete.` : 'No homework has been assigned yet.'}</p><a href="/dashboard/homework">Open homework</a></section>
      <section className="dashboard-section dashboard-panel" aria-labelledby="overview-vocabulary-title"><p className="dashboard-card-label">Vocabulary</p><h2 id="overview-vocabulary-title">Keep new words active.</h2><p>{dashboard.vocabularyToReview ? `${dashboard.vocabularyToReview} words are ready to review.` : 'Your review list will grow from your lesson notes.'}</p><a href="/dashboard/vocabulary">Open vocabulary</a></section>
    </div>
  </>;
}
