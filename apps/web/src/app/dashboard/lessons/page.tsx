'use client';

import type { StudentDashboardLesson } from '@yassmine/shared';
import { AbsenceControl } from '../../components/absence-control';
import { StudentLessonList, studentLessonStatusLabels } from '../../components/student-lesson-list';
import { formatDateTime, lessonLabel, useStudentDashboard } from '../components/student-dashboard-provider';
import { t } from '@/lib/i18n';

function minutes(lesson: StudentDashboardLesson) {
  return Math.round((new Date(lesson.endsAt).getTime() - new Date(lesson.startsAt).getTime()) / 60_000);
}

export default function LessonsPage() {
  const { apiBaseUrl, viewerTimeZone } = useStudentDashboard();
  const path = `${apiBaseUrl}/v1/dashboard/student/lessons`;
  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">{t('My lessons')}</p><h1>{t('Lessons and schedule.')}</h1><p>{t('Your upcoming sessions and your lesson history. Times are shown in {viewerTimeZone}.', { viewerTimeZone })}</p></section>
    <StudentLessonList path={path} relation="upcoming" pageSize={10} eyebrow={t('Your schedule')} title={t('Upcoming lessons')} headingId="upcoming-lessons-title"
      emptyTitle={t('No upcoming lessons')} emptyText={t('Your sessions appear here once your teacher adds you to a class.')}
      renderRow={(lesson, reload) => <li key={lesson.id}>
        <div>
          <strong><a href={`/dashboard/lessons/${lesson.id}`}>{lessonLabel(lesson)}</a></strong>
          <span>{t('{formatDateTime} · {minutes} min · Video call', { formatDateTime: formatDateTime(lesson.startsAt, viewerTimeZone), minutes: minutes(lesson) })}</span>
          {lesson.status === 'scheduled' && !lesson.className && lesson.cancellationDeadline
            ? <span className="teacher-muted">{lesson.canCancel ? t('Can be cancelled until {formatDateTime}.', { formatDateTime: formatDateTime(lesson.cancellationDeadline, viewerTimeZone) }) : t('Online cancellation is no longer available.')}</span> : null}
          {lesson.paymentRequired ? <span className="credit-balance credit-owed">{t('No session left:')} <a href="/dashboard/payments">{t('pay to join')}</a></span> : null}
          {lesson.absence && lesson.status === 'scheduled' ? <AbsenceControl path={`/lessons/${lesson.id}/absence`} absence={lesson.absence} timeZone={viewerTimeZone} onChange={reload} /> : null}
        </div>
        {lesson.status === 'cancelled' ? <span className="lesson-status lesson-status-cancelled">{t('Cancelled')}</span> : <a className="teacher-profile-link" href={`/dashboard/lessons/${lesson.id}`}>{t('Open lesson')}</a>}
      </li>} />
    <StudentLessonList path={path} relation="past" pageSize={10} eyebrow={t('Your history')} title={t('Past lessons')} headingId="past-lessons-title"
      emptyTitle={t('No past lessons')} emptyText={t('Finished lessons appear here, with your teacher\'s notes.')}
      renderRow={(lesson) => <li key={lesson.id}>
        <div>
          <strong><a href={`/dashboard/lessons/${lesson.id}`}>{lessonLabel(lesson)}</a></strong>
          <span>{t('{formatDateTime} · {minutes} min', { formatDateTime: formatDateTime(lesson.startsAt, viewerTimeZone), minutes: minutes(lesson) })}</span>
        </div>
        <span className={`lesson-status lesson-status-${lesson.status}`}>{lesson.status === 'scheduled' ? t('Waiting for the teacher') : studentLessonStatusLabels[lesson.status]}</span>
      </li>} />
  </>;
}
