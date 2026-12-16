'use client';

import type { StudentDashboardLesson } from '@yassmine/shared';
import { AbsenceControl } from '../../components/absence-control';
import { StudentLessonList, studentLessonStatusLabels } from '../../components/student-lesson-list';
import { formatDateTime, lessonLabel, useStudentDashboard } from '../components/student-dashboard-provider';

function minutes(lesson: StudentDashboardLesson) {
  return Math.round((new Date(lesson.endsAt).getTime() - new Date(lesson.startsAt).getTime()) / 60_000);
}

export default function LessonsPage() {
  const { apiBaseUrl, viewerTimeZone } = useStudentDashboard();
  const path = `${apiBaseUrl}/v1/dashboard/student/lessons`;
  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">My lessons</p><h1>Lessons and schedule.</h1><p>Your upcoming sessions and your lesson history. Times are shown in {viewerTimeZone}.</p></section>
    <StudentLessonList path={path} relation="upcoming" pageSize={10} eyebrow="Your schedule" title="Upcoming lessons" headingId="upcoming-lessons-title"
      emptyTitle="No upcoming lessons" emptyText="Your sessions appear here once your teacher adds you to a class."
      renderRow={(lesson, reload) => <li key={lesson.id}>
        <div>
          <strong><a href={`/dashboard/lessons/${lesson.id}`}>{lessonLabel(lesson)}</a></strong>
          <span>{formatDateTime(lesson.startsAt, viewerTimeZone)} · {minutes(lesson)} min · Video call</span>
          {lesson.status === 'scheduled' && !lesson.className && lesson.cancellationDeadline
            ? <span className="teacher-muted">{lesson.canCancel ? `Can be cancelled until ${formatDateTime(lesson.cancellationDeadline, viewerTimeZone)}.` : 'Online cancellation is no longer available.'}</span> : null}
          {lesson.paymentRequired ? <span className="credit-balance credit-owed">No session left: <a href="/dashboard/payments">pay to join</a></span> : null}
          {lesson.absence && lesson.status === 'scheduled' ? <AbsenceControl path={`/lessons/${lesson.id}/absence`} absence={lesson.absence} timeZone={viewerTimeZone} onChange={reload} /> : null}
        </div>
        {lesson.status === 'cancelled' ? <span className="lesson-status lesson-status-cancelled">Cancelled</span> : <a className="teacher-profile-link" href={`/dashboard/lessons/${lesson.id}`}>Open lesson</a>}
      </li>} />
    <StudentLessonList path={path} relation="past" pageSize={10} eyebrow="Your history" title="Past lessons" headingId="past-lessons-title"
      emptyTitle="No past lessons" emptyText="Finished lessons appear here, with your teacher's notes."
      renderRow={(lesson) => <li key={lesson.id}>
        <div>
          <strong><a href={`/dashboard/lessons/${lesson.id}`}>{lessonLabel(lesson)}</a></strong>
          <span>{formatDateTime(lesson.startsAt, viewerTimeZone)} · {minutes(lesson)} min</span>
        </div>
        <span className={`lesson-status lesson-status-${lesson.status}`}>{lesson.status === 'scheduled' ? 'Waiting for the teacher' : studentLessonStatusLabels[lesson.status]}</span>
      </li>} />
  </>;
}
