'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, TeacherStudentDetailResponse } from '@yassmine/shared';
import { formatTeacherDate, studentName, useTeacherDashboard } from '../../components/teacher-dashboard-provider';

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
  if (!detail) return <p className="signup-feedback form-error" role="status">{message}</p>;
  const { student } = detail;
  return <><a className="teacher-back-link" href="/teacher/dashboard/students">← All students</a><section className="dashboard-hero"><p className="home-eyebrow">Student profile</p><h1>{studentName(student)}</h1><p>{student.email}</p></section><section className="teacher-detail-grid"><article><p className="dashboard-card-label">Initial assessment</p><h2>{student.estimatedLevel?.replace('_', '-') ?? 'Assessment pending'}</h2><p>{student.assessmentScore === null ? 'The student has not completed the level test yet.' : `Score: ${student.assessmentScore}/10. This is an initial indication to confirm during the first lesson.`}</p></article><article><p className="dashboard-card-label">Learning goal</p><h2>What they need</h2><p>{student.learningGoal ?? 'No goal provided.'}</p><p><strong>Focus:</strong> {student.focusAreas.length ? student.focusAreas.join(', ') : 'Not provided'}</p><p><strong>Additional needs:</strong> {student.additionalNeeds || 'None provided'}</p></article></section><section className="dashboard-section"><p className="dashboard-card-label">Schedule</p><h2>Lessons with this student</h2>{detail.upcomingLessons.length ? <ul className="teacher-lesson-list">{detail.upcomingLessons.map((lesson) => <li key={lesson.id}><div><strong>Upcoming lesson</strong><span>{formatTeacherDate(lesson.startsAt, viewerTimeZone)} · 60 min</span></div><span>{lesson.goal}</span></li>)}</ul> : <p className="teacher-muted">No upcoming lesson is booked.</p>}{detail.pastLessons.length ? <><h3 className="teacher-subheading">Past lessons</h3><ul className="teacher-lesson-list">{detail.pastLessons.map((lesson) => <li key={lesson.id}><div><strong>Lesson completed</strong><span>{formatTeacherDate(lesson.startsAt, viewerTimeZone)}</span></div><span>{lesson.goal}</span></li>)}</ul></> : null}</section></>;
}
