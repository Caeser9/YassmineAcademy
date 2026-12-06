'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState, type FormEvent } from 'react';
import { maxClassCapacity, type ClassFormat, type SchoolStage, type StudentTrack, type TeacherClassDetailResponse, type TeacherClassesResponse } from '@yassmine/shared';
import { formatTeacherDate, useTeacherDashboard } from '../components/teacher-dashboard-provider';
import { stageLabels } from '../../../components/track-fields';
import { classKind, errorText, slotLabel } from './class-labels';
import { ScheduleEditor, type ScheduleValue } from './schedule-editor';

function today(offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 86_400_000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export default function TeacherClassesPage() {
  const { apiBaseUrl, viewerTimeZone, dashboard } = useTeacherDashboard();
  const [classes, setClasses] = useState<TeacherClassesResponse['classes'] | null>(null);
  const [message, setMessage] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [track, setTrack] = useState<StudentTrack>('support');
  const [format, setFormat] = useState<ClassFormat>('group');
  const [stage, setStage] = useState<SchoolStage>('primary');
  const [capacity, setCapacity] = useState(10);
  const [schedule, setSchedule] = useState<ScheduleValue>({ startsOn: today(), endsOn: today(90), slots: [{ weekday: 2, startTime: '17:00', durationMinutes: 60 }] });
  const max = maxClassCapacity(track, track === 'support' ? 'group' : format);

  const load = () => void apiFetch(`${apiBaseUrl}/v1/teacher/classes`)
    .then(async (response) => { const payload: unknown = await response.json().catch(() => null); if (!response.ok) throw new Error(errorText(payload, 'Classes could not be loaded.', viewerTimeZone)); return payload as TeacherClassesResponse; })
    .then((result) => setClasses(result.classes))
    .catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Classes could not be loaded.'));
  useEffect(load, [apiBaseUrl]);
  useEffect(() => { setCapacity(max); }, [max]);

  async function create(event: FormEvent) {
    event.preventDefault();
    setCreating(true); setMessage('');
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/teacher/classes`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, track, format: track === 'support' ? 'group' : format, schoolStage: track === 'support' ? stage : null, capacity: Math.min(capacity, max), ...schedule }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(errorText(payload, 'The class could not be created.', dashboard.timeZone));
      window.location.assign(`/teacher/dashboard/classes/${(payload as TeacherClassDetailResponse).class.id}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The class could not be created.');
    } finally { setCreating(false); }
  }

  const active = classes?.filter((item) => !item.archived) ?? [];
  const archived = classes?.filter((item) => item.archived) ?? [];
  const row = (item: TeacherClassesResponse['classes'][number]) => <li key={item.id}>
    <div>
      <strong>{item.name}</strong>
      <span>{classKind(item)} · {item.memberCount}/{item.capacity} student{item.capacity > 1 ? 's' : ''}</span>
      <span>{item.slots.map(slotLabel).join(' · ')}{item.nextSessionAt ? ` · Next: ${formatTeacherDate(item.nextSessionAt, viewerTimeZone)}` : ''}</span>
      <span>{item.sessionsDone}/{item.sessionsTotal} sessions done · {item.unitCount} course unit{item.unitCount === 1 ? '' : 's'}</span>
    </div>
    <a className="teacher-profile-link" href={`/teacher/dashboard/classes/${item.id}`}>Open class</a>
  </li>;

  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">Classes</p><h1>Groups and one-to-one courses.</h1><p>Each class has a weekly timetable and its own course plan. Course content opens for students one session at a time.</p></section>

    <section className="dashboard-section">
      <p className="dashboard-card-label">Your classes</p><h2>Active classes</h2>
      {!classes ? <p className="teacher-muted">{message || 'Loading classes…'}</p> : active.length ? <ul className="teacher-lesson-list">{active.map(row)}</ul> : <p className="teacher-muted">No class yet. Create the first one below.</p>}
    </section>

    <section className="dashboard-section">
      <p className="dashboard-card-label">New class</p><h2>Create a class</h2>
      <form className="class-form" onSubmit={(event) => void create(event)}>
        <label>Name<input required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Primary group – Tuesday" /></label>
        <div className="class-form-row">
          <label>Track<select value={track} onChange={(event) => setTrack(event.target.value as StudentTrack)}>
            <option value="support">School support (groups up to 10)</option>
            <option value="training">English course (group up to 4, or one-to-one)</option>
          </select></label>
          {track === 'support'
            ? <label>School stage<select value={stage} onChange={(event) => setStage(event.target.value as SchoolStage)}>{(Object.keys(stageLabels) as SchoolStage[]).map((value) => <option key={value} value={value}>{stageLabels[value]}</option>)}</select></label>
            : <label>Format<select value={format} onChange={(event) => setFormat(event.target.value as ClassFormat)}><option value="group">Small group</option><option value="individual">One-to-one</option></select></label>}
          {max > 1 ? <label>Maximum students<input type="number" min={1} max={max} value={capacity} onChange={(event) => setCapacity(Number(event.target.value))} /></label> : <span />}
        </div>
        <ScheduleEditor idPrefix="new-class" value={schedule} onChange={setSchedule} timeZone={dashboard.timeZone} />
        {message && classes ? <p className="signup-feedback form-error" role="alert">{message}</p> : null}
        <button className="register-button" type="submit" disabled={creating}>{creating ? 'Creating sessions…' : 'Create class and sessions'}</button>
      </form>
    </section>

    {archived.length ? <section className="dashboard-section"><p className="dashboard-card-label">History</p><h2>Archived classes</h2><ul className="teacher-lesson-list">{archived.map(row)}</ul></section> : null}
  </>;
}
