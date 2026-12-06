'use client';

import { isLessonDay } from '@yassmine/shared';
import { formatDateTime, lessonLabel, levelLabel, useStudentDashboard } from './components/student-dashboard-provider';
import { GuardianRequests } from './components/guardian-requests';

function firstName(displayName: string | null, email: string) {
  const candidate = (displayName ?? email.split('@')[0] ?? 'there').trim();
  return candidate.split(/\s+/)[0] || 'there';
}

export default function DashboardOverviewPage() {
  const { dashboard, viewerTimeZone } = useStudentDashboard();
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

    {nextLesson?.videoUrl && isNextLessonToday ? (
      <section className="dashboard-section meet-live-section" aria-label="Cours en direct">
        <div className="meet-live-banner">
          <div className="meet-live-badge-group">
            <span className="meet-live-pulse" aria-hidden="true"></span>
            <span className="meet-live-label">JOUR J - COURS EN DIRECT</span>
          </div>
          <div className="meet-live-info">
            <h2>Votre réunion Google Meet est prête !</h2>
            <p>Votre cours d&apos;anglais a lieu aujourd&apos;hui. Cliquez ci-dessous pour rejoindre directement votre professeur.</p>
          </div>
          <a
            href={nextLesson.videoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="home-primary-action meet-live-cta"
          >
            Rejoindre sur Google Meet →
          </a>
        </div>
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
      <a href="/dashboard/lessons"><span className="dashboard-stat-number">{dashboard.lessonCredits}</span><span>Lesson credits</span></a>
      <a href="/dashboard/lessons"><span className="dashboard-stat-number">{pastLessons.length}</span><span>Past lessons</span></a>
      <a href="/dashboard/homework"><span className="dashboard-stat-number">{dashboard.homeworkCount}</span><span>Homework to do</span></a>
      <a href="/dashboard/vocabulary"><span className="dashboard-stat-number">{dashboard.vocabularyToReview}</span><span>Words to review</span></a>
    </section>

    <section className="dashboard-section" aria-labelledby="next-lesson-title">
      <div className="dashboard-section-heading"><div><p className="dashboard-card-label">Your schedule</p><h2 id="next-lesson-title">Next lesson</h2></div><a href="/dashboard/lessons">See all lessons</a></div>
      {nextLesson ? <article className="lesson-card lesson-card-upcoming"><div><p className="dashboard-card-label">{lessonLabel(nextLesson)}</p><h3>{formatDateTime(nextLesson.startsAt, viewerTimeZone)}</h3><p>60 min · Video call · {levelLabel(nextLesson.level)}</p></div><div className="lesson-card-action"><span>Shown in {viewerTimeZone}</span><p>{nextLesson.canCancel ? `Cancellation available until ${formatDateTime(nextLesson.cancellationDeadline!, viewerTimeZone)}.` : 'Online cancellation is no longer available.'}</p></div></article> : <article className="dashboard-empty"><h3>No upcoming lessons</h3><p>Choose a time for your first 60-minute lesson.</p><a className="home-primary-action" href="/book-trial">Book your free trial lesson</a></article>}
    </section>

    <div className="dashboard-two-columns">
      <section className="dashboard-section dashboard-panel" aria-labelledby="overview-homework-title"><p className="dashboard-card-label">Homework</p><h2 id="overview-homework-title">Stay on track.</h2><p>{dashboard.homeworkCount ? `You have ${dashboard.homeworkCount} items to complete.` : 'No homework has been assigned yet.'}</p><a href="/dashboard/homework">Open homework</a></section>
      <section className="dashboard-section dashboard-panel" aria-labelledby="overview-vocabulary-title"><p className="dashboard-card-label">Vocabulary</p><h2 id="overview-vocabulary-title">Keep new words active.</h2><p>{dashboard.vocabularyToReview ? `${dashboard.vocabularyToReview} words are ready to review.` : 'Your review list will grow from your lesson notes.'}</p><a href="/dashboard/vocabulary">Open vocabulary</a></section>
    </div>
  </>;
}
