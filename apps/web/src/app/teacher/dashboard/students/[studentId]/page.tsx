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
import { LoadingState } from '../../../../components/page-loader';

export default function TeacherStudentDetailPage({ params }: { params: Promise<{ studentId: string }> }) {
  const { apiBaseUrl, viewerTimeZone } = useTeacherDashboard();
  const [detail, setDetail] = useState<TeacherStudentDetailResponse | null>(null);
  const [message, setMessage] = useState('Loading student profile…');
  useEffect(() => {
    void params
      .then(({ studentId }) => apiFetch(`${apiBaseUrl}/v1/teacher/students/${encodeURIComponent(studentId)}`, { credentials: 'include' }))
      .then(async (response) => {
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'Student profile could not be loaded.');
        return payload as TeacherStudentDetailResponse;
      })
      .then(setDetail)
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Student profile could not be loaded.'));
  }, [apiBaseUrl, params]);
  if (!detail) return <LoadingState message={message} />;
  const { student } = detail;
  return <><a className="teacher-back-link" href="/teacher/dashboard/students">← All students</a><section className="dashboard-hero"><p className="home-eyebrow">Student profile</p><h1>{studentName(student)}</h1><p>{student.email}{student.classes.length ? <> · {student.classes.length > 1 ? 'Classes' : 'Class'}: {student.classes.map((item, index) => <span key={item.id}>{index ? ', ' : ''}<a href={`/teacher/dashboard/classes/${item.id}`}>{item.name}</a></span>)}</> : ' · Not in a class'}</p></section><section className="teacher-detail-grid"><article><p className="dashboard-card-label">Initial assessment</p><h2>{student.estimatedLevel?.replace('_', '-') ?? 'Assessment pending'}</h2><p>{student.assessmentScore === null ? 'The student has not completed the level test yet.' : `Score: ${student.assessmentScore}/10. This is an initial indication to confirm during the first lesson.`}</p></article><article><p className="dashboard-card-label">Learning goal</p><h2>What they need</h2><p>{student.learningGoal ?? 'No goal provided.'}</p><p><strong>Focus:</strong> {student.focusAreas.length ? student.focusAreas.join(', ') : 'Not provided'}</p><p><strong>Additional needs:</strong> {student.additionalNeeds || 'None provided'}</p>{student.track === 'training' ? <p><strong>Services:</strong> {student.services.length ? student.services.map((service) => service.name).join(', ') : 'Not chosen yet'}</p> : null}<p><strong>Free times:</strong> {student.availability.length ? availabilityText(student.availability) : 'Not provided'}</p>{student.parentName || student.parentPhone ? <p><strong>Parent:</strong> {student.parentName ?? 'Name not provided'}{student.parentPhone ? <> · <a href={`tel:${student.parentPhone.replace(/[^\d+]/g, '')}`}>{student.parentPhone}</a></> : null}</p> : null}</article></section><CreditsView path={`/teacher/students/${student.id}`} timeZone={viewerTimeZone}>{(balances, onSaved) => <><RecordPayment studentId={student.id} balances={balances} onSaved={onSaved} /><details className="credit-correction"><summary>Correct the balance without a payment</summary><AddCredits apiBaseUrl={apiBaseUrl} studentId={student.id} balances={balances} onSaved={onSaved} /></details></>}</CreditsView><TeacherLessonList apiBaseUrl={apiBaseUrl} timeZone={viewerTimeZone} relation="upcoming" pageSize={5} studentId={student.id} eyebrow="Schedule" title="Upcoming sessions with this student" headingId="student-upcoming-title" emptyText="No upcoming session for this student." /><TeacherLessonList apiBaseUrl={apiBaseUrl} timeZone={viewerTimeZone} relation="past" pageSize={5} studentId={student.id} eyebrow="History" title="Past sessions" headingId="student-past-title" emptyText="No finished session yet." /></>;
}
