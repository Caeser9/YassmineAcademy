'use client';

import { studentName, useTeacherDashboard } from './components/teacher-dashboard-provider';
import { NextSessionCard } from './components/next-session-card';
import { ClassRequests } from './components/class-requests';
import { WaitingStudents } from './components/waiting-students';
import { TeacherLessonList } from './components/teacher-lesson-list';

export default function TeacherDashboardPage() {
  const { dashboard, apiBaseUrl, viewerTimeZone, unreadNotifications } = useTeacherDashboard();
  return <>
    <section className="dashboard-hero" aria-labelledby="teacher-title"><p className="home-eyebrow">Teacher space</p><h1 id="teacher-title">Welcome, {dashboard.teacherName}.</h1><p>Prepare lessons from each learner’s profile, level assessment and goals.</p></section>
    {unreadNotifications ? <div className="dashboard-notification-alert"><p>🔔 You have <strong>{unreadNotifications}</strong> new notification{unreadNotifications > 1 ? 's' : ''}.</p><a href="/teacher/dashboard/notifications">See them →</a></div> : null}
    <section className="dashboard-summary" aria-label="Teacher summary"><a href="/teacher/dashboard/students"><span className="dashboard-stat-number">{dashboard.activeStudents}</span><span>Active students</span></a><a href="/teacher/dashboard/students"><span className="dashboard-stat-number">{dashboard.completedAssessments}</span><span>Level tests completed</span></a><article><span className="dashboard-stat-number">{dashboard.upcomingCount}</span><span>Upcoming lessons</span></article></section>
    {dashboard.nextLesson ? <NextSessionCard next={dashboard.nextLesson} apiBaseUrl={apiBaseUrl} timeZone={viewerTimeZone} /> : null}
    <ClassRequests apiBaseUrl={apiBaseUrl} timeZone={viewerTimeZone} />
    <WaitingStudents apiBaseUrl={apiBaseUrl} />
    <TeacherLessonList apiBaseUrl={apiBaseUrl} timeZone={viewerTimeZone} relation="upcoming" pageSize={5} eyebrow="Your schedule" title="Upcoming lessons" headingId="teacher-lessons-title" allLink emptyText="Sessions appear here once a class has a schedule." />
    <section className="dashboard-section" aria-labelledby="recent-students-title"><div className="dashboard-section-heading"><div><p className="dashboard-card-label">Learners</p><h2 id="recent-students-title">Recent student profiles</h2></div><a href="/teacher/dashboard/students">View all students</a></div>{dashboard.recentStudents.length ? <div className="teacher-student-list">{dashboard.recentStudents.map((student) => <article className="teacher-student-card teacher-student-compact" key={student.id}><div><h3>{studentName(student)}</h3><p>{student.estimatedLevel?.replace('_', '-') ?? 'Assessment pending'} · {student.learningGoal ?? 'No goal provided'}</p></div><a href={`/teacher/dashboard/students/${student.id}`}>Open profile</a></article>)}</div> : <article className="dashboard-empty"><h3>No students yet</h3><p>Students with a booked lesson will appear here.</p></article>}</section>
  </>;
}
