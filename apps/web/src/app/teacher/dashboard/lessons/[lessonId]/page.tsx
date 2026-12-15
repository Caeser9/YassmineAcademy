'use client';

import { apiFetch } from '@/lib/api-fetch';

import { use, useCallback, useEffect, useState } from 'react';
import type { ApiError, GoogleConnectionStatus, LessonDetailResponse } from '@yassmine/shared';
import { formatTeacherDate, useTeacherDashboard } from '../../components/teacher-dashboard-provider';
import { ClassAttendance } from '../../components/class-attendance';
import { StartLessonPanel } from '../../components/start-lesson-panel';

const statusLabels: Record<LessonDetailResponse['status'], string> = { scheduled: 'Scheduled', cancelled: 'Cancelled', completed: 'Done', no_show: 'Absent' };

export default function TeacherLessonDetailPage({ params }: { params: Promise<{ lessonId: string }> }) {
  const { lessonId } = use(params);
  const { apiBaseUrl, viewerTimeZone } = useTeacherDashboard();
  const [lesson, setLesson] = useState<LessonDetailResponse | null>(null);
  const [message, setMessage] = useState('Loading lesson…');
  const [saving, setSaving] = useState(false);
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const [google, setGoogle] = useState<GoogleConnectionStatus | null>(null);
  useEffect(() => { void apiFetch(`${apiBaseUrl}/v1/teacher/google`).then(async (r) => r.ok ? setGoogle(await r.json() as GoogleConnectionStatus) : undefined).catch(() => undefined); }, [apiBaseUrl]);
  const [outcome, setOutcome] = useState<'pending' | 'completed' | 'no_show'>('pending');
  const [sharedNotes, setSharedNotes] = useState('');
  const [privateNotes, setPrivateNotes] = useState('');
  const [homework, setHomework] = useState({ title: '', instructions: '', dueAt: '' });
  const [vocabulary, setVocabulary] = useState({ term: '', definition: '', example: '' });

  const load = () => void apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}`, { credentials: 'include' }).then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Lesson could not be loaded.'); return p as LessonDetailResponse; }).then((result) => { setLesson(result); setOutcome(result.status === 'completed' || result.status === 'no_show' ? result.status : 'pending'); setSharedNotes(result.sharedNotes ?? ''); setPrivateNotes(result.privateNotes ?? ''); }).catch((e: unknown) => setMessage(e instanceof Error ? e.message : 'Lesson could not be loaded.'));
  useEffect(load, [apiBaseUrl, lessonId]);
  const patchLesson = useCallback((patch: Partial<LessonDetailResponse>) => setLesson((current) => current ? { ...current, ...patch } : current), []);

  async function saveLink(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoUrl: linkDraft?.trim() || null }) });
      const p: unknown = await r.json().catch(() => null);
      if (!r.ok) throw new Error((p as ApiError | null)?.error?.fields?.videoUrl?.[0] ?? (p as ApiError | null)?.error?.message ?? 'The link could not be saved.');
      setLesson(p as LessonDetailResponse); setLinkDraft(null); setMessage('Meeting link saved.');
    } catch (e) { setMessage(e instanceof Error ? e.message : 'The link could not be saved.'); } finally { setSaving(false); }
  }

  async function save() { setSaving(true); try { const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ ...(outcome === 'pending' ? {} : { outcome }), sharedNotes: sharedNotes || null, privateNotes: privateNotes || null }) }); const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Lesson could not be saved.'); setLesson(p as LessonDetailResponse); setMessage('Lesson updated.'); } catch (e) { setMessage(e instanceof Error ? e.message : 'Lesson could not be saved.'); } finally { setSaving(false); } }
  async function cancel() { if (!window.confirm('Cancel this lesson?')) return; const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/cancel`, { method: 'POST', credentials: 'include' }); const p: unknown = await r.json().catch(() => null); if (r.ok) { setMessage((p as { message: string }).message); load(); } else setMessage((p as ApiError | null)?.error?.message ?? 'Lesson could not be cancelled.'); }
  async function addHomework(event: React.FormEvent) { event.preventDefault(); try { const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/homework`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ ...homework, dueAt: homework.dueAt || null }) }); const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Homework could not be added.'); setLesson(p as LessonDetailResponse); setHomework({ title: '', instructions: '', dueAt: '' }); setMessage('Homework added.'); } catch (e) { setMessage(e instanceof Error ? e.message : 'Homework could not be added.'); } }
  async function addVocabulary(event: React.FormEvent) { event.preventDefault(); try { const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/vocabulary`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ ...vocabulary, example: vocabulary.example || null }) }); const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Vocabulary could not be added.'); setLesson(p as LessonDetailResponse); setVocabulary({ term: '', definition: '', example: '' }); setMessage('Vocabulary item added.'); } catch (e) { setMessage(e instanceof Error ? e.message : 'Vocabulary could not be added.'); } }
  if (!lesson) return <p className="signup-feedback form-error" role="status">{message}</p>;

  const finished = new Date(lesson.endsAt) <= new Date();
  const recordable = finished && lesson.status !== 'cancelled';
  const minutes = Math.round((new Date(lesson.endsAt).getTime() - new Date(lesson.startsAt).getTime()) / 60_000);

  return <>
    <a className="teacher-back-link" href="/teacher/dashboard/lessons">← All lessons</a>
    <section className="dashboard-hero">
      <p className="home-eyebrow">{lesson.className ? `Class session · ${lesson.className}` : `Lesson with ${lesson.student?.name ?? 'student'}`}</p>
      <h1>{formatTeacherDate(lesson.startsAt, viewerTimeZone)}</h1>
      <p>{minutes} min{lesson.className ? '' : ` · ${lesson.student?.email ?? ''}`} <span className={`lesson-status lesson-status-${lesson.status}`}>{statusLabels[lesson.status]}</span></p>
    </section>

    <section className="teacher-detail-grid">
      <article className="teacher-meet-panel">
        <p className="dashboard-card-label">Online classroom</p>
        <h2>Start the lesson</h2>
        <StartLessonPanel lesson={lesson} google={google} apiBaseUrl={apiBaseUrl} timeZone={viewerTimeZone} onChange={patchLesson} onMessage={setMessage} />
        <div className="meeting-link">
          <p className="dashboard-card-label">Meeting link</p>
          {lesson.videoUrl ? <p><a href={lesson.videoUrl} target="_blank" rel="noopener noreferrer">{lesson.videoUrl}</a></p>
            : google?.connected ? <p className="teacher-muted">{google.creationMode === 'manual'
              ? <>The Google Meet will be created when you click <strong>Start lesson</strong> (from 5 minutes before the start). Students wait until then.</>
              : <>A Google Meet will be created automatically 5 minutes before the start (account {google.email ?? 'connected'}).</>}</p>
            : <p className="teacher-muted">No meeting link yet. <a href="/teacher/dashboard/classes">Connect your Google account</a> to create links automatically.</p>}
          {lesson.classId
            ? <p className="teacher-muted">This session uses the link of its class. <a href={`/teacher/dashboard/classes/${lesson.classId}#settings`}>Change it in the class settings</a>.</p>
            : linkDraft === null
              ? <button className="link-button" type="button" onClick={() => setLinkDraft(lesson.videoUrl ?? '')}>{lesson.videoUrl ? 'Change link' : 'Add a link'}</button>
              : <form className="meeting-link-form" onSubmit={(event) => void saveLink(event)}>
                  <input type="url" required placeholder="https://meet.google.com/…" value={linkDraft} onChange={(event) => setLinkDraft(event.target.value)} />
                  <button className="register-button compact" type="submit" disabled={saving}>Save</button>
                  <button className="text-button" type="button" onClick={() => setLinkDraft(null)}>Cancel</button>
                </form>}
        </div>
      </article>

      <article>
        <p className="dashboard-card-label">Lesson status</p>
        <h2>{lesson.classId ? 'Did it take place?' : 'Attendance'}</h2>
        <label>Status
          <select disabled={!recordable} value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}>
            <option value="pending" disabled={outcome !== 'pending'}>Not recorded yet</option>
            <option value="completed">{lesson.classId ? 'Yes' : 'Attended'}</option>
            <option value="no_show">{lesson.classId ? 'Nobody came' : 'Did not show up'}</option>
          </select>
        </label>
        <button className="text-button" type="button" disabled={!lesson.canCancel} onClick={() => void cancel()}>Cancel lesson</button>
        {lesson.classId && finished && lesson.canCancel ? <p className="teacher-muted">If this session did not take place, cancel it: the credits are given back.</p> : null}
      </article>
    </section>

    {lesson.classId ? <ClassAttendance key={lesson.status} apiBaseUrl={apiBaseUrl} lessonId={lesson.id} finished={finished} cancelled={lesson.status === 'cancelled'} timeZone={viewerTimeZone} /> : null}

    <section className="dashboard-section">
      <p className="dashboard-card-label">After the lesson</p>
      <h2>Notes and materials</h2>
      <label className="lesson-notes-field">Notes for the student
        <textarea disabled={!recordable} rows={5} maxLength={4000} value={sharedNotes} onChange={(e) => setSharedNotes(e.target.value)} />
        <small className="teacher-muted">Visible to the student on their lesson page.</small>
      </label>
      <label className="lesson-notes-field">Private notes
        <textarea disabled={!recordable} rows={5} maxLength={4000} value={privateNotes} onChange={(e) => setPrivateNotes(e.target.value)} />
        <small className="teacher-muted">Only you can see these. Never shown to students or parents.</small>
      </label>
      <button className="register-button availability-save" type="button" disabled={saving || !recordable} onClick={() => void save()}>{saving ? 'Saving…' : 'Save lesson'}</button>
      {!finished ? <p className="teacher-muted">Attendance, notes and materials unlock after the lesson ends.</p> : <div className="teacher-material-forms"><form onSubmit={addHomework}><h3>Add homework</h3><label>Title<input required value={homework.title} onChange={(e) => setHomework({ ...homework, title: e.target.value })} /></label><label>Instructions<textarea required value={homework.instructions} onChange={(e) => setHomework({ ...homework, instructions: e.target.value })} /></label><label>Due date<input type="date" value={homework.dueAt} onChange={(e) => setHomework({ ...homework, dueAt: e.target.value })} /></label><button className="text-button">Add homework</button></form><form onSubmit={addVocabulary}><h3>Add vocabulary</h3><label>Word or phrase<input required value={vocabulary.term} onChange={(e) => setVocabulary({ ...vocabulary, term: e.target.value })} /></label><label>Definition<textarea required value={vocabulary.definition} onChange={(e) => setVocabulary({ ...vocabulary, definition: e.target.value })} /></label><label>Example<input value={vocabulary.example} onChange={(e) => setVocabulary({ ...vocabulary, example: e.target.value })} /></label><button className="text-button">Add vocabulary</button></form></div>}
    </section>
    {lesson.homework.length || lesson.vocabulary.length ? <section className="dashboard-section"><p className="dashboard-card-label">Already added</p>{lesson.homework.map((item) => <p key={item.id}><strong>Homework:</strong> {item.title}</p>)}{lesson.vocabulary.map((item) => <p key={item.id}><strong>Vocabulary:</strong> {item.term}</p>)}</section> : null}
    {message && <p className="signup-feedback" role="status">{message}</p>}
  </>;
}
