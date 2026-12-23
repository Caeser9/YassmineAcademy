'use client';

import { useTeacherDashboard } from '../components/teacher-dashboard-provider';
import { TeacherLessonList } from '../components/teacher-lesson-list';
import { t } from '@/lib/i18n';

export default function TeacherLessonsPage() {
  const { apiBaseUrl, viewerTimeZone } = useTeacherDashboard();
  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">{t('Lessons')}</p><h1>{t('Your teaching schedule.')}</h1><p>{t('Prepare video links before a lesson, then record attendance and learning materials afterwards.')}</p></section>
    <TeacherLessonList apiBaseUrl={apiBaseUrl} timeZone={viewerTimeZone} relation="upcoming" pageSize={10} eyebrow={t('Schedule')} title={t('Upcoming lessons')} headingId="lessons-upcoming-title" emptyText={t('Sessions appear here once a class has a schedule.')} />
    <TeacherLessonList apiBaseUrl={apiBaseUrl} timeZone={viewerTimeZone} relation="past" pageSize={10} eyebrow={t('History')} title={t('Past lessons')} headingId="lessons-past-title" emptyText={t('Finished sessions appear here, ready for attendance and notes.')} />
  </>;
}
