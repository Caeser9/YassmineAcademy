'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, StudentCourseResponse } from '@yassmine/shared';
import { formatDateTime, useStudentDashboard } from '../components/student-dashboard-provider';
import { formatLabels, stageLabels, trackLabels } from '../../components/track-fields';

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function fileSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Renders the unit text with clickable https links, without interpreting any HTML. */
function UnitText({ text }: { text: string }) {
  return <div className="course-unit-text">{text.split('\n').map((line, index) => <p key={index}>{line.split(/(https:\/\/[^\s]+)/g).map((part, position) => part.startsWith('https://')
    ? <a key={position} href={part} target="_blank" rel="noopener noreferrer">{part}</a>
    : part)}</p>)}</div>;
}

export default function StudentCoursePage() {
  const { apiBaseUrl, viewerTimeZone } = useStudentDashboard();
  const [course, setCourse] = useState<StudentCourseResponse | null>(null);
  const [message, setMessage] = useState('Loading your course…');

  useEffect(() => {
    void apiFetch(`${apiBaseUrl}/v1/course`)
      .then(async (response) => { const payload: unknown = await response.json().catch(() => null); if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'Your course could not be loaded.'); return payload as StudentCourseResponse; })
      .then(setCourse).catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Your course could not be loaded.'));
  }, [apiBaseUrl]);

  if (!course) return <p className="signup-feedback form-error" role="status">{message}</p>;
  const info = course.class;
  if (!info) {
    return <><section className="dashboard-hero"><p className="home-eyebrow">My course</p><h1>Your class is being prepared.</h1><p>Your teacher will add you to a class soon. Your timetable and course plan will appear here.</p></section></>;
  }
  const opened = course.units.filter((unit) => unit.unlocked).length;
  return <>
    <section className="dashboard-hero">
      <p className="home-eyebrow">{trackLabels[info.track]} · {info.track === 'support' && info.schoolStage ? stageLabels[info.schoolStage] : formatLabels[info.format]}</p>
      <h1>{info.name}</h1>
      <p>{info.slots.map((slot) => `${weekdays[slot.weekday]} at ${slot.startTime} (${slot.durationMinutes} min)`).join(' · ')} · time zone {info.timeZone}
        {info.nextSessionAt ? ` · Next session: ${formatDateTime(info.nextSessionAt, viewerTimeZone)}` : ''}</p>
    </section>

    <section className="dashboard-section">
      <p className="dashboard-card-label">Course plan</p>
      <h2>{opened} of {course.units.length} units open</h2>
      <p className="teacher-muted">A new unit opens after each session.</p>
      {course.units.length ? <ol className="course-unit-list">{course.units.map((unit) => <li key={unit.id} className={`course-unit${unit.unlocked ? '' : ' course-unit-is-locked'}`}>
        <div className="course-unit-heading">
          <span className="course-unit-number">{unit.position}</span>
          <div>
            <strong>{unit.title}</strong>
            <span className={unit.unlocked ? 'course-unit-open' : 'course-unit-locked'}>{unit.unlocked ? '🔓 Open' : unit.unlocksAt ? `🔒 Opens after your session of ${formatDateTime(unit.unlocksAt, viewerTimeZone)}` : '🔒 Opens after a future session'}</span>
          </div>
        </div>
        {unit.unlocked ? <div className="course-unit-body">
          {unit.body ? <UnitText text={unit.body} /> : null}
          {unit.files?.length ? <ul className="course-file-list">{unit.files.map((file) => <li key={file.id}><a href={`${apiBaseUrl}/v1/course/files/${file.id}`}>{file.name}</a><span>{fileSize(file.sizeBytes)}</span></li>)}</ul> : null}
          {!unit.body && !unit.files?.length ? <p className="teacher-muted">Your teacher has not added material to this unit yet.</p> : null}
        </div> : null}
      </li>)}</ol> : <p className="teacher-muted">Your teacher has not published the course plan yet.</p>}
    </section>
  </>;
}
