'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, TeacherStudentsResponse } from '@yassmine/shared';
import { studentName, useTeacherDashboard } from '../components/teacher-dashboard-provider';

export default function TeacherStudentsPage() {
  const { apiBaseUrl } = useTeacherDashboard();
  const [students, setStudents] = useState<TeacherStudentsResponse['students'] | null>(null);
  const [message, setMessage] = useState('Loading students…');
  useEffect(() => {
    void apiFetch(`${apiBaseUrl}/v1/teacher/students`, { credentials: 'include' })
      .then(async (response) => { const payload: unknown = await response.json().catch(() => null); if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'Students could not be loaded.'); return payload as TeacherStudentsResponse; })
      .then((result) => setStudents(result.students))
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Students could not be loaded.'));
  }, [apiBaseUrl]);
  return <><section className="dashboard-hero"><p className="home-eyebrow">Students</p><h1>Every learner.</h1><p>Review each learner’s assessment, objective and priorities before planning their next lesson.</p></section>{!students ? <p className="signup-feedback form-error" role="status">{message}</p> : students.length ? <div className="teacher-student-list">{students.map((student) => <article className="teacher-student-card" key={student.id}><div className="teacher-student-heading"><span className="teacher-avatar">{student.avatarPath ? <img src={`${apiBaseUrl}${student.avatarPath}`} alt="" /> : studentName(student).charAt(0).toUpperCase()}</span><div><h2>{studentName(student)}</h2><p>{student.email}</p></div><span className="teacher-level">{student.estimatedLevel?.replace('_', '-') ?? 'Assessment pending'}</span></div><dl><div><dt>Learning goal</dt><dd>{student.learningGoal ?? 'Not provided'}</dd></div><div><dt>Priorities</dt><dd>{student.focusAreas.length ? student.focusAreas.join(', ') : 'Not provided'}</dd></div><div><dt>Additional needs</dt><dd>{student.additionalNeeds || 'None provided'}</dd></div><div><dt>Next lesson</dt><dd>{student.nextLessonAt ? new Intl.DateTimeFormat().format(new Date(student.nextLessonAt)) : 'No lesson booked'}</dd></div></dl><a className="teacher-profile-link" href={`/teacher/dashboard/students/${student.id}`}>View student profile</a></article>)}</div> : <article className="dashboard-empty"><h3>No students yet</h3><p>Students will be listed here after booking a lesson.</p></article>}</>;
}
