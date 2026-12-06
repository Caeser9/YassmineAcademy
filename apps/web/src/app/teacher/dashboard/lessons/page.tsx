'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, TeacherLessonsResponse } from '@yassmine/shared';
import { formatTeacherDate, useTeacherDashboard } from '../components/teacher-dashboard-provider';

export default function TeacherLessonsPage() {
  const { apiBaseUrl, viewerTimeZone } = useTeacherDashboard();
  const [lessons, setLessons] = useState<TeacherLessonsResponse | null>(null);
  const [message, setMessage] = useState('Loading lessons…');
  useEffect(() => { void apiFetch(`${apiBaseUrl}/v1/teacher/lessons`, { credentials: 'include' }).then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Lessons could not be loaded.'); return p as TeacherLessonsResponse; }).then(setLessons).catch((e: unknown) => setMessage(e instanceof Error ? e.message : 'Lessons could not be loaded.')); }, [apiBaseUrl]);
  const list = (items: TeacherLessonsResponse['upcomingLessons'], empty: string) => items.length ? <ul className="teacher-lesson-list">{items.map((lesson) => <li key={lesson.id}><div><strong>{lesson.studentName}</strong><span>{formatTeacherDate(lesson.startsAt, viewerTimeZone)} · {Math.round((new Date(lesson.endsAt).getTime() - new Date(lesson.startsAt).getTime()) / 60000)} min · {lesson.classId ? "Class session" : lesson.estimatedLevel?.replace("_", "-") ?? "Level pending"}</span></div><a className="teacher-profile-link" href={`/teacher/dashboard/lessons/${lesson.id}`}>Open lesson</a></li>)}</ul> : <p className="teacher-muted">{empty}</p>;
  return <><section className="dashboard-hero"><p className="home-eyebrow">Lessons</p><h1>Your teaching schedule.</h1><p>Prepare video links before a lesson, then record attendance and learning materials afterwards.</p></section>{!lessons ? <p className="signup-feedback form-error" role="status">{message}</p> : <><section className="dashboard-section"><p className="dashboard-card-label">Schedule</p><h2>Upcoming lessons</h2>{list(lessons.upcomingLessons, 'No upcoming lessons.')}</section><section className="dashboard-section"><p className="dashboard-card-label">History</p><h2>Past lessons</h2>{list(lessons.pastLessons, 'No past lessons yet.')}</section></>}</>;
}
