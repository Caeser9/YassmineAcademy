'use client';

import { apiFetch } from '@/lib/api-fetch';

import { use, useEffect, useState, type FormEvent } from 'react';
import type { ClassCandidatesResponse, CourseUnitView, TeacherClassDetailResponse } from '@yassmine/shared';
import { formatTeacherDate, useTeacherDashboard } from '../../components/teacher-dashboard-provider';
import { formatLabels, stageLabels } from '../../../../components/track-fields';
import { classKind, errorText, slotLabel } from '../class-labels';
import { ScheduleEditor, type ScheduleValue } from '../schedule-editor';

const statusLabels: Record<string, string> = { scheduled: 'Scheduled', cancelled: 'Cancelled', completed: 'Done', no_show: 'Student absent' };

function fileSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function UnitEditor({ unit, total, busy, onSave, onDelete, onMove, onUpload, onDeleteFile, apiBaseUrl, viewerTimeZone }: {
  unit: CourseUnitView; total: number; busy: boolean; apiBaseUrl: string; viewerTimeZone: string;
  onSave: (title: string, body: string) => void; onDelete: () => void; onMove: (direction: -1 | 1) => void;
  onUpload: (file: File) => void; onDeleteFile: (fileId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(unit.title);
  const [body, setBody] = useState(unit.body ?? '');
  useEffect(() => { setTitle(unit.title); setBody(unit.body ?? ''); }, [unit.title, unit.body]);
  const opens = unit.unlocked ? 'Open to students' : unit.unlocksAt ? `Opens after the session of ${formatTeacherDate(unit.unlocksAt, viewerTimeZone)}` : 'Opens after a future session (not scheduled yet)';
  return <li className="course-unit">
    <div className="course-unit-heading">
      <span className="course-unit-number">{unit.position}</span>
      <div><strong>{unit.title}</strong><span className={unit.unlocked ? 'course-unit-open' : 'course-unit-locked'}>{unit.unlocked ? '🔓' : '🔒'} {opens}</span><span>{unit.files?.length ?? 0} file{unit.files?.length === 1 ? '' : 's'}</span></div>
      <div className="course-unit-actions">
        <button className="text-button" type="button" disabled={busy || unit.position === 1} onClick={() => onMove(-1)} aria-label={`Move ${unit.title} up`}>↑</button>
        <button className="text-button" type="button" disabled={busy || unit.position === total} onClick={() => onMove(1)} aria-label={`Move ${unit.title} down`}>↓</button>
        <button className="text-button" type="button" onClick={() => setOpen((current) => !current)}>{open ? 'Close' : 'Edit'}</button>
      </div>
    </div>
    {open ? <div className="course-unit-body">
      <label>Title<input required minLength={2} maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label>Content (text, links, instructions)<textarea rows={8} maxLength={20000} value={body} onChange={(event) => setBody(event.target.value)} /></label>
      <div className="course-unit-buttons">
        <button className="register-button" type="button" disabled={busy || title.trim().length < 2} onClick={() => onSave(title, body)}>Save</button>
        <button className="text-button" type="button" disabled={busy} onClick={() => { if (window.confirm(`Delete “${unit.title}” and its files?`)) onDelete(); }}>Delete unit</button>
      </div>
      <p className="dashboard-card-label">Files</p>
      {unit.files?.length ? <ul className="course-file-list">{unit.files.map((file) => <li key={file.id}>
        <a href={`${apiBaseUrl}/v1/course/files/${file.id}`}>{file.name}</a><span>{fileSize(file.sizeBytes)}</span>
        <button className="text-button" type="button" disabled={busy} onClick={() => { if (window.confirm(`Delete ${file.name}?`)) onDeleteFile(file.id); }}>Remove</button>
      </li>)}</ul> : <p className="teacher-muted">No file yet.</p>}
      <label className="course-file-upload">Add a file (PDF, image, Word, PowerPoint, Excel, MP3, text — 20 MB max)
        <input type="file" disabled={busy} accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.ppt,.pptx,.xlsx,.mp3,.m4a,.txt" onChange={(event) => { const file = event.target.files?.[0]; if (file) onUpload(file); event.target.value = ''; }} />
      </label>
    </div> : null}
  </li>;
}

export default function TeacherClassPage({ params }: { params: Promise<{ classId: string }> }) {
  const { classId } = use(params);
  const { apiBaseUrl, viewerTimeZone, dashboard } = useTeacherDashboard();
  const [detail, setDetail] = useState<TeacherClassDetailResponse | null>(null);
  const [candidates, setCandidates] = useState<ClassCandidatesResponse['students'] | null>(null);
  const [selected, setSelected] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [unitTitle, setUnitTitle] = useState('');
  const [unitBody, setUnitBody] = useState('');
  const [schedule, setSchedule] = useState<ScheduleValue | null>(null);
  const [showPast, setShowPast] = useState(false);
  const base = `${apiBaseUrl}/v1/teacher`;

  async function request(url: string, init: RequestInit, success: string) {
    setBusy(true); setMessage('');
    try {
      const response = await apiFetch(url, init);
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(errorText(payload, 'The change could not be saved.', dashboard.timeZone));
      setDetail(payload as TeacherClassDetailResponse);
      setMessage(success);
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The change could not be saved.');
      return false;
    } finally { setBusy(false); }
  }
  const json = (method: string, body?: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

  const loadCandidates = () => void apiFetch(`${base}/classes/${classId}/candidates`).then(async (response) => response.ok ? (await response.json() as ClassCandidatesResponse).students : []).then(setCandidates).catch(() => setCandidates([]));
  useEffect(() => {
    void apiFetch(`${base}/classes/${classId}`)
      .then(async (response) => { const payload: unknown = await response.json().catch(() => null); if (!response.ok) throw new Error(errorText(payload, 'This class could not be loaded.', viewerTimeZone)); return payload as TeacherClassDetailResponse; })
      .then(setDetail).catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'This class could not be loaded.'));
    loadCandidates();
  }, [base, classId]);

  if (!detail) return <p className="signup-feedback form-error" role="status">{message || 'Loading class…'}</p>;
  const info = detail.class;
  const units = detail.units;
  const now = Date.now();
  const upcoming = detail.sessions.filter((session) => new Date(session.endsAt).getTime() > now);
  const past = detail.sessions.filter((session) => new Date(session.endsAt).getTime() <= now).reverse();

  async function addMember(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    if (await request(`${base}/classes/${classId}/members`, json('POST', { studentId: selected }), 'Student added to the class.')) { setSelected(''); loadCandidates(); }
  }
  async function removeMember(studentId: string, name: string) {
    if (!window.confirm(`Remove ${name} from this class? Their past lessons stay in their history.`)) return;
    if (await request(`${base}/classes/${classId}/members/${studentId}`, { method: 'DELETE' }, 'Student removed from the class.')) loadCandidates();
  }
  async function addUnit(event: FormEvent) {
    event.preventDefault();
    if (await request(`${base}/classes/${classId}/units`, json('POST', { title: unitTitle, body: unitBody || null }), 'Course unit added.')) { setUnitTitle(''); setUnitBody(''); }
  }
  function move(unit: CourseUnitView, direction: -1 | 1) {
    const order = units.map((item) => item.id);
    const index = order.indexOf(unit.id);
    [order[index], order[index + direction]] = [order[index + direction]!, order[index]!];
    void request(`${base}/classes/${classId}/units/order`, json('PUT', { unitIds: order }), 'Order updated.');
  }
  function upload(unitId: string, file: File) {
    if (file.size > 20 * 1024 * 1024) { setMessage('Files must be 20 MB or less.'); return; }
    const form = new FormData(); form.append('file', file);
    void request(`${base}/units/${unitId}/files`, { method: 'POST', body: form }, `${file.name} uploaded.`);
  }
  async function saveSchedule(event: FormEvent) {
    event.preventDefault();
    if (!schedule) return;
    if (!window.confirm('Future sessions will be replaced by the new timetable. Past sessions are kept. Continue?')) return;
    if (await request(`${base}/classes/${classId}/schedule`, json('PUT', schedule), 'Timetable updated and future sessions regenerated.')) setSchedule(null);
  }
  async function archive() {
    if (!window.confirm('Archive this class? Future sessions are cancelled and students leave the class. History is kept.')) return;
    await request(`${base}/classes/${classId}/archive`, { method: 'POST' }, 'Class archived.');
  }

  return <>
    <a className="teacher-back-link" href="/teacher/dashboard/classes">← All classes</a>
    <section className="dashboard-hero">
      <p className="home-eyebrow">{classKind(info)}{info.archived ? ' · Archived' : ''}</p>
      <h1>{info.name}</h1>
      <p>{info.memberCount}/{info.capacity} student{info.capacity > 1 ? 's' : ''} · {info.slots.map(slotLabel).join(' · ')} · {info.sessionsDone}/{info.sessionsTotal} sessions done</p>
    </section>
    {message ? <p className="signup-feedback" role="status">{message}</p> : null}

    <section className="dashboard-section">
      <p className="dashboard-card-label">Students</p><h2>Members</h2>
      {detail.members.length ? <ul className="teacher-lesson-list">{detail.members.map((member) => <li key={member.id}>
        <div><strong>{member.name}</strong><span>{member.email ?? 'Child profile (managed by a parent)'} · joined {formatTeacherDate(member.joinedAt, viewerTimeZone)}</span></div>
        {!info.archived ? <button className="text-button" type="button" disabled={busy} onClick={() => void removeMember(member.id, member.name)}>Remove</button> : null}
      </li>)}</ul> : <p className="teacher-muted">No student in this class yet.</p>}
      {!info.archived && info.memberCount < info.capacity ? <form className="class-form-row class-member-form" onSubmit={(event) => void addMember(event)}>
        <label>Add a student<select value={selected} onChange={(event) => setSelected(event.target.value)}>
          <option value="">{candidates === null ? 'Loading…' : candidates.length ? 'Choose a student…' : 'No available student in this track'}</option>
          {candidates?.map((student) => <option key={student.id} value={student.id}>{student.name}{student.schoolStage ? ` · ${stageLabels[student.schoolStage]}` : ''}{student.preferredFormat ? ` · prefers ${formatLabels[student.preferredFormat].toLowerCase()}` : ''}</option>)}
        </select></label>
        <button className="register-button" type="submit" disabled={busy || !selected}>Add</button>
      </form> : null}
      {!info.archived && info.memberCount >= info.capacity ? <p className="teacher-muted">This class is full.</p> : null}
    </section>

    <section className="dashboard-section">
      <p className="dashboard-card-label">Course plan</p><h2>Course units</h2>
      <p className="teacher-muted">Students see every title from the start. Unit 1 opens after the first session, unit 2 after the second, and so on.</p>
      {units.length ? <ol className="course-unit-list">{units.map((unit) => <UnitEditor key={unit.id} unit={unit} total={units.length} busy={busy} apiBaseUrl={apiBaseUrl} viewerTimeZone={viewerTimeZone}
        onSave={(title, body) => void request(`${base}/units/${unit.id}`, json('PUT', { title, body: body || null }), 'Unit saved.')}
        onDelete={() => void request(`${base}/units/${unit.id}`, { method: 'DELETE' }, 'Unit deleted.')}
        onMove={(direction) => move(unit, direction)}
        onUpload={(file) => upload(unit.id, file)}
        onDeleteFile={(fileId) => void request(`${base}/course-files/${fileId}`, { method: 'DELETE' }, 'File removed.')} />)}</ol> : <p className="teacher-muted">No course unit yet.</p>}
      {!info.archived ? <form className="class-form" onSubmit={(event) => void addUnit(event)}>
        <h3>Add unit {units.length + 1}</h3>
        <label>Title<input required minLength={2} maxLength={160} value={unitTitle} onChange={(event) => setUnitTitle(event.target.value)} placeholder="e.g. Present simple and daily routines" /></label>
        <label>Content (optional — you can add files after)<textarea rows={4} maxLength={20000} value={unitBody} onChange={(event) => setUnitBody(event.target.value)} /></label>
        <button className="register-button" type="submit" disabled={busy}>Add unit</button>
      </form> : null}
      {units.length > info.sessionsTotal ? <p className="teacher-muted">There are more units ({units.length}) than scheduled sessions ({info.sessionsTotal}): the last ones will only open if you extend the timetable.</p> : null}
    </section>

    <section className="dashboard-section">
      <p className="dashboard-card-label">Timetable</p><h2>Weekly schedule</h2>
      <p>{info.slots.map(slotLabel).join(' · ')} · from {info.startsOn} to {info.endsOn} ({info.timeZone})</p>
      {!info.archived ? (schedule
        ? <form className="class-form" onSubmit={(event) => void saveSchedule(event)}>
            <ScheduleEditor idPrefix="edit-class" value={schedule} onChange={setSchedule} timeZone={info.timeZone} />
            <div className="course-unit-buttons"><button className="register-button" type="submit" disabled={busy}>Save timetable</button><button className="text-button" type="button" onClick={() => setSchedule(null)}>Cancel</button></div>
          </form>
        : <button className="text-button" type="button" onClick={() => setSchedule({ startsOn: info.startsOn, endsOn: info.endsOn, slots: info.slots })}>Change timetable</button>) : null}
    </section>

    <section className="dashboard-section">
      <p className="dashboard-card-label">Sessions</p><h2>Upcoming sessions ({upcoming.length})</h2>
      {upcoming.length ? <ul className="teacher-lesson-list">{upcoming.slice(0, 8).map((session) => <li key={session.id}>
        <div><strong>{formatTeacherDate(session.startsAt, viewerTimeZone)}</strong><span>{statusLabels[session.status]}</span></div>
        <a className="teacher-profile-link" href={`/teacher/dashboard/lessons/${session.id}`}>Open</a>
      </li>)}</ul> : <p className="teacher-muted">No upcoming session.</p>}
      {upcoming.length > 8 ? <p className="teacher-muted">…and {upcoming.length - 8} more until {info.endsOn}.</p> : null}
      {past.length ? <>
        <button className="text-button" type="button" onClick={() => setShowPast((current) => !current)}>{showPast ? 'Hide' : 'Show'} past sessions ({past.length})</button>
        {showPast ? <ul className="teacher-lesson-list">{past.map((session) => <li key={session.id}>
          <div><strong>{formatTeacherDate(session.startsAt, viewerTimeZone)}</strong><span>{statusLabels[session.status]}</span></div>
          <a className="teacher-profile-link" href={`/teacher/dashboard/lessons/${session.id}`}>Open</a>
        </li>)}</ul> : null}
      </> : null}
    </section>

    {!info.archived ? <section className="dashboard-section">
      <p className="dashboard-card-label">End of the class</p>
      <button className="text-button" type="button" disabled={busy} onClick={() => void archive()}>Archive this class</button>
    </section> : null}
  </>;
}
