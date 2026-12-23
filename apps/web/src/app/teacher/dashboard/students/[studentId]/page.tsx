'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, TeacherStudentDetailResponse } from '@yassmine/shared';
import { studentName, useTeacherDashboard } from '../../components/teacher-dashboard-provider';
import { availabilityText } from '../../../../components/availability';
import { CreditsView } from '../../../../components/credits-view';
import { AddCredits } from '../../components/add-credits';
import { RecordPayment } from '../../components/record-payment';
import { TeacherLessonList } from '../../components/teacher-lesson-list';
import { focusLabels, levelLabels } from '../../../../components/track-fields';
import { LoadingState } from '../../../../components/page-loader';
import { t } from '@/lib/i18n';

export default function TeacherStudentDetailPage({ params }: { params: Promise<{ studentId: string }> }) {
  const { apiBaseUrl, viewerTimeZone } = useTeacherDashboard();
  const [detail, setDetail] = useState<TeacherStudentDetailResponse | null>(null);
  const [message, setMessage] = useState(t('Loading student profile…'));
  useEffect(() => {
    void params
      .then(({ studentId }) => apiFetch(`${apiBaseUrl}/v1/teacher/students/${encodeURIComponent(studentId)}`, { credentials: 'include' }))
      .then(async (response) => {
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('Student profile could not be loaded.'));
        return payload as TeacherStudentDetailResponse;
      })
      .then(setDetail)
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : t('Student profile could not be loaded.')));
  }, [apiBaseUrl, params]);
  if (!detail) return <LoadingState message={message} />;
  const { student } = detail;
  return <><a className="teacher-back-link" href="/teacher/dashboard/students">{t('← All students')}</a><section className="dashboard-hero"><p className="home-eyebrow">{t('Student profile')}</p><h1>{studentName(student)}</h1><p>{student.email}{student.classes.length ? <> · {student.classes.length > 1 ? t('Classes') : t('Class')}: {student.classes.map((item, index) => <span key={item.id}>{index ? ', ' : ''}<a href={`/teacher/dashboard/classes/${item.id}`}>{item.name}</a></span>)}</> : t(' · Not in a class')}</p></section><section className="teacher-detail-grid"><article><p className="dashboard-card-label">{t('Initial assessment')}</p><h2>{student.estimatedLevel ? levelLabels[student.estimatedLevel] : t('Assessment pending')}</h2><p>{student.assessmentScore === null ? t('The student has not completed the level test yet.') : t('Score: {assessmentScore}/10. This is an initial indication to confirm during the first lesson.', { assessmentScore: student.assessmentScore })}</p></article><article><p className="dashboard-card-label">{t('Learning goal')}</p><h2>{t('What they need')}</h2><p>{student.learningGoal ?? t('No goal provided.')}</p><p><strong>{t('Focus:')}</strong> {student.focusAreas.length ? student.focusAreas.map((area) => focusLabels[area]).join(', ') : t('Not provided')}</p><p><strong>{t('Additional needs:')}</strong> {student.additionalNeeds || t('None provided')}</p>{student.track === 'training' ? <p><strong>{t('Services:')}</strong> {student.services.length ? student.services.map((service) => service.name).join(', ') : t('Not chosen yet')}</p> : null}<p><strong>{t('Free times:')}</strong> {student.availability.length ? availabilityText(student.availability) : t('Not provided')}</p>{student.parentName || student.parentPhone ? <p><strong>{t('Parent:')}</strong> {student.parentName ?? t('Name not provided')}{student.parentPhone ? <> · <a href={`tel:${student.parentPhone.replace(/[^\d+]/g, '')}`}>{student.parentPhone}</a></> : null}</p> : null}</article></section><CreditsView path={`/teacher/students/${student.id}`} timeZone={viewerTimeZone}>{(balances, onSaved) => <><RecordPayment studentId={student.id} balances={balances} onSaved={onSaved} /><details className="credit-correction"><summary>{t('Correct the balance without a payment')}</summary><AddCredits apiBaseUrl={apiBaseUrl} studentId={student.id} balances={balances} onSaved={onSaved} /></details></>}</CreditsView><TeacherLessonList apiBaseUrl={apiBaseUrl} timeZone={viewerTimeZone} relation="upcoming" pageSize={5} studentId={student.id} eyebrow={t('Schedule')} title={t('Upcoming sessions with this student')} headingId="student-upcoming-title" emptyText={t('No upcoming session for this student.')} /><TeacherLessonList apiBaseUrl={apiBaseUrl} timeZone={viewerTimeZone} relation="past" pageSize={5} studentId={student.id} eyebrow={t('History')} title={t('Past sessions')} headingId="student-past-title" emptyText={t('No finished session yet.')} /></>;
}
