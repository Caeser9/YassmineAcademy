'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState, type FormEvent } from 'react';
import { maxClassCapacity, type ClassFormat, type ClassSummary, type SchoolStage, type StudentTrack, type TeacherClassDetailResponse, type TeacherClassesResponse } from '@yassmine/shared';
import { formatTeacherDate, useTeacherDashboard } from '../components/teacher-dashboard-provider';
import { stageLabels } from '../../../components/track-fields';
import { classKind, errorText, slotLabel } from './class-labels';
import { previewSchedule, ScheduleEditor, type ScheduleValue } from './schedule-editor';
import { Meter } from '../../../components/meter';
import { GoogleConnectionCard } from './google-connection';

function today(offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 86_400_000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function ClassCard({ item, viewerTimeZone }: { item: ClassSummary; viewerTimeZone: string }) {
  return <li className={`class-card${item.archived ? ' class-card-archived' : ''}`}>
    <div className="class-card-header">
      <span className={`class-chip class-chip-${item.track}`}>{classKind(item)}</span>
      {item.archived ? <span className="class-chip">Archived</span> : null}
    </div>
    <h3><a href={`/teacher/dashboard/classes/${item.id}`}>{item.name}</a></h3>
    <ul className="class-slot-chips" aria-label="Weekly timetable">{item.slots.map((slot) => <li key={`${slot.weekday}-${slot.startTime}`}>{slotLabel(slot)}</li>)}</ul>
    <Meter value={item.memberCount} max={item.capacity} label="Students" />
    <Meter value={item.sessionsDone} max={item.sessionsTotal} label="Sessions done" />
    <div className="class-card-footer">
      <span>{item.nextSessionAt ? <>Next session<strong>{formatTeacherDate(item.nextSessionAt, viewerTimeZone)}</strong></> : item.archived ? 'Class archived' : 'No upcoming session'}</span>
      <span>{item.unitCount} course unit{item.unitCount === 1 ? '' : 's'}</span>
    </div>
  </li>;
}

export default function TeacherClassesPage() {
  const { apiBaseUrl, viewerTimeZone, dashboard } = useTeacherDashboard();
  const [classes, setClasses] = useState<TeacherClassesResponse['classes'] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [track, setTrack] = useState<StudentTrack>('support');
  const [format, setFormat] = useState<ClassFormat>('group');
  const [stage, setStage] = useState<SchoolStage>('primary');
  const [capacity, setCapacity] = useState(10);
  const [meetingUrl, setMeetingUrl] = useState('');
  const [schedule, setSchedule] = useState<ScheduleValue>({ startsOn: today(), endsOn: today(90), slots: [{ weekday: 2, startTime: '17:00', durationMinutes: 60 }] });
  const effectiveFormat: ClassFormat = track === 'support' ? 'group' : format;
  const max = maxClassCapacity(track, effectiveFormat);

  useEffect(() => {
    void apiFetch(`${apiBaseUrl}/v1/teacher/classes`)
      .then(async (response) => { const payload: unknown = await response.json().catch(() => null); if (!response.ok) throw new Error(errorText(payload, 'Classes could not be loaded.', viewerTimeZone)); return payload as TeacherClassesResponse; })
      .then((result) => { setClasses(result.classes); if (!result.classes.length) setFormOpen(true); })
      .catch((error: unknown) => setLoadError(error instanceof Error ? error.message : 'Classes could not be loaded.'));
  }, [apiBaseUrl]);
  useEffect(() => { setCapacity(max); }, [max]);

  async function create(event: FormEvent) {
    event.preventDefault();
    setCreating(true); setFormError('');
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/teacher/classes`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, track, format: effectiveFormat, schoolStage: track === 'support' ? stage : null, capacity: Math.min(capacity, max), meetingUrl: meetingUrl.trim() || null, ...schedule }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(errorText(payload, 'The class could not be created.', dashboard.timeZone));
      window.location.assign(`/teacher/dashboard/classes/${(payload as TeacherClassDetailResponse).class.id}`);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'The class could not be created.');
    } finally { setCreating(false); }
  }

  const active = classes?.filter((item) => !item.archived) ?? [];
  const archived = classes?.filter((item) => item.archived) ?? [];
  const students = active.reduce((sum, item) => sum + item.memberCount, 0);

  return <>
    <section className="dashboard-hero class-page-hero">
      <div>
        <p className="home-eyebrow">Classes</p>
        <h1>Groups and one-to-one courses.</h1>
        <p>Each class has a weekly timetable and its own course plan. Course content opens for students one session at a time.</p>
      </div>
      {classes && !formOpen ? <button className="register-button" type="button" onClick={() => setFormOpen(true)}>+ New class</button> : null}
    </section>

    <GoogleConnectionCard apiBaseUrl={apiBaseUrl} />

    {formOpen ? <section className="dashboard-section class-panel" aria-labelledby="new-class-title">
      <div className="class-panel-heading">
        <div><p className="dashboard-card-label">New class</p><h2 id="new-class-title">Create a class</h2></div>
        {classes?.length ? <button className="text-button" type="button" onClick={() => setFormOpen(false)}>Close</button> : null}
      </div>
      <form className="class-form" onSubmit={(event) => void create(event)}>
        <label>Class name<input required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Primary group – Tuesday" /></label>
        <fieldset className="class-choice">
          <legend>Type of class</legend>
          <div className="track-options">
            <label className={`track-option${track === 'support' ? ' track-option-selected' : ''}`}>
              <input type="radio" name="class-track" checked={track === 'support'} onChange={() => setTrack('support')} />
              <span><strong>School support</strong><small>Group of up to 10 pupils at the same school stage.</small></span>
            </label>
            <label className={`track-option${track === 'training' ? ' track-option-selected' : ''}`}>
              <input type="radio" name="class-track" checked={track === 'training'} onChange={() => setTrack('training')} />
              <span><strong>English course</strong><small>Small group of up to 4, or one-to-one.</small></span>
            </label>
          </div>
        </fieldset>
        <div className="class-form-row">
          {track === 'support'
            ? <label>School stage<select value={stage} onChange={(event) => setStage(event.target.value as SchoolStage)}>{(Object.keys(stageLabels) as SchoolStage[]).map((value) => <option key={value} value={value}>{stageLabels[value]}</option>)}</select></label>
            : <label>Format<select value={format} onChange={(event) => setFormat(event.target.value as ClassFormat)}><option value="group">Small group</option><option value="individual">One-to-one</option></select></label>}
          {max > 1 ? <label>Maximum students<input type="number" min={1} max={max} value={capacity} onChange={(event) => setCapacity(Number(event.target.value))} /></label> : <p className="teacher-muted class-form-note">One student only.</p>}
        </div>
        <label>Fixed meeting link <small>Optional. Leave empty to get a new Google Meet automatically for each session (Google account connected above). Students get the link 5 minutes before each session.</small>
          <input type="url" value={meetingUrl} onChange={(event) => setMeetingUrl(event.target.value)} placeholder="https://meet.google.com/abc-defg-hij" />
        </label>
        <fieldset className="class-choice">
          <legend>Dates and weekly times</legend>
          <ScheduleEditor idPrefix="new-class" value={schedule} onChange={setSchedule} timeZone={dashboard.timeZone} />
        </fieldset>
        {formError ? <p className="signup-feedback form-error" role="alert">{formError}</p> : null}
        <button className="register-button" type="submit" disabled={creating || !previewSchedule(schedule, dashboard.timeZone).count}>{creating ? 'Creating sessions…' : 'Create class and sessions'}</button>
      </form>
    </section> : null}

    <section className="dashboard-section" aria-labelledby="active-classes-title">
      <div className="class-panel-heading">
        <div><p className="dashboard-card-label">Your classes</p><h2 id="active-classes-title">Active classes</h2></div>
        {active.length ? <p className="teacher-muted">{active.length} class{active.length > 1 ? 'es' : ''} · {students} student{students === 1 ? '' : 's'}</p> : null}
      </div>
      {!classes ? <p className="teacher-muted" role="status">{loadError || 'Loading classes…'}</p>
        : active.length ? <ul className="class-cards">{active.map((item) => <ClassCard key={item.id} item={item} viewerTimeZone={viewerTimeZone} />)}</ul>
        : <div className="class-empty"><h3>No class yet</h3><p>Create your first group or one-to-one course above. Sessions are generated from its weekly timetable.</p></div>}
    </section>

    {archived.length ? <section className="dashboard-section"><p className="dashboard-card-label">History</p><h2>Archived classes</h2><ul className="class-cards">{archived.map((item) => <ClassCard key={item.id} item={item} viewerTimeZone={viewerTimeZone} />)}</ul></section> : null}
  </>;
}
