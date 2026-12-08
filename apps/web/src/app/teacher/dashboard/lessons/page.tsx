'use client';

import { useTeacherDashboard } from '../components/teacher-dashboard-provider';
import { TeacherLessonList } from '../components/teacher-lesson-list';

export default function TeacherLessonsPage() {
  const { apiBaseUrl, viewerTimeZone } = useTeacherDashboard();
  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">Lessons</p><h1>Your teaching schedule.</h1><p>Prepare video links before a lesson, then record attendance and learning materials afterwards.</p></section>
    <TeacherLessonList apiBaseUrl={apiBaseUrl} timeZone={viewerTimeZone} relation="upcoming" pageSize={10} eyebrow="Schedule" title="Upcoming lessons" headingId="lessons-upcoming-title" emptyText="Sessions appear here once a class has a schedule." />
    <TeacherLessonList apiBaseUrl={apiBaseUrl} timeZone={viewerTimeZone} relation="past" pageSize={10} eyebrow="History" title="Past lessons" headingId="lessons-past-title" emptyText="Finished sessions appear here, ready for attendance and notes." />
  </>;
}
