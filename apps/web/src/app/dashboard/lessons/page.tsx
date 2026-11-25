'use client';

import { formatDateTime, levelLabel, useStudentDashboard } from '../components/student-dashboard-provider';

export default function LessonsPage() {
  const { dashboard, viewerTimeZone } = useStudentDashboard();
  const { upcomingLessons, pastLessons } = dashboard;
  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">My lessons</p><h1>Lessons and schedule.</h1><p>Manage your upcoming lessons and review your lesson history.</p></section>
    <section className="dashboard-section" aria-labelledby="upcoming-lessons-title"><div className="dashboard-section-heading"><div><p className="dashboard-card-label">Your schedule</p><h2 id="upcoming-lessons-title">Upcoming lessons</h2></div><a href="/book-trial">Book a lesson</a></div>{upcomingLessons.length ? <div className="lesson-list">{upcomingLessons.map((lesson) => <article className="lesson-card lesson-card-upcoming" key={lesson.id}><div><p className="dashboard-card-label">Free trial lesson</p><h3>{formatDateTime(lesson.startsAt, viewerTimeZone)}</h3><p>60 min · Video call · {levelLabel(lesson.level)}</p></div><div className="lesson-card-action"><span>Shown in {viewerTimeZone}</span><p>{lesson.canCancel ? `Cancellation is available until ${formatDateTime(lesson.cancellationDeadline!, viewerTimeZone)}.` : 'Online cancellation is no longer available.'}</p><a href={`/dashboard/lessons/${lesson.id}`}>Open lesson</a></div></article>)}</div> : <article className="dashboard-empty"><h3>No upcoming lessons</h3><p>Your next lesson will appear here when you book it.</p><a className="home-primary-action" href="/book-trial">Book your free trial lesson</a></article>}</section>
    <section className="dashboard-section" aria-labelledby="past-lessons-title"><p className="dashboard-card-label">Your history</p><h2 id="past-lessons-title">Past lessons</h2>{pastLessons.length ? <ul className="dashboard-history-list">{pastLessons.map((lesson) => <li key={lesson.id}><div><strong><a href={`/dashboard/lessons/${lesson.id}`}>Trial lesson</a></strong><span>{formatDateTime(lesson.startsAt, viewerTimeZone)}</span></div><span>{levelLabel(lesson.level)}</span></li>)}</ul> : <article className="dashboard-empty"><h3>No past lessons</h3><p>Completed lesson history will be shown here.</p></article>}</section>
  </>;
}
