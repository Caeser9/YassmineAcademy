'use client';

import { apiFetch } from '@/lib/api-fetch';

import { use, useCallback, useEffect, useState } from 'react';
import type { ApiError, GoogleConnectionStatus, LessonDetailResponse, StartMeetResponse } from '@yassmine/shared';
import { formatTeacherDate, useTeacherDashboard } from '../../components/teacher-dashboard-provider';
import { JoinLessonButton } from '../../../../components/join-lesson-button';

const statusLabels: Record<LessonDetailResponse['status'], string> = { scheduled: 'Scheduled', cancelled: 'Cancelled', completed: 'Done', no_show: 'Absent' };

export default function TeacherLessonDetailPage({ params }: { params: Promise<{ lessonId: string }> }) {
  const { lessonId } = use(params);
  const { apiBaseUrl, viewerTimeZone } = useTeacherDashboard();
  const [lesson, setLesson] = useState<LessonDetailResponse | null>(null);
  const [message, setMessage] = useState('Loading lesson…');
  const [saving, setSaving] = useState(false);
  const [startingMeet, setStartingMeet] = useState(false);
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
  // While the Google Meet is being created, only the link is refreshed (notes being typed stay untouched).
  const refreshLink = useCallback(() => { void apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}`).then(async (r) => r.ok ? await r.json() as LessonDetailResponse : null).then((fresh) => { if (fresh) setLesson((current) => current ? { ...current, videoUrl: fresh.videoUrl } : current); }).catch(() => undefined); }, [apiBaseUrl, lessonId]);

  async function startMeet() {
    setStartingMeet(true);
    const tab = window.open('', '_blank');
    try {
      const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/start-meet`, { method: 'POST', credentials: 'include' });
      const p: unknown = await r.json().catch(() => null);
      if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'The lesson could not be started.');
      const result = p as StartMeetResponse;
      if (tab) { tab.opener = null; tab.location.href = result.meetUrl; } else window.open(result.meetUrl, '_blank', 'noopener,noreferrer');
      setLesson((current) => current ? { ...current, videoUrl: result.meetUrl, studentsNotifiedAt: result.notifiedAt } : current);
      setMessage(!result.notified ? 'Meeting reopened. Your students were already notified, so nothing was sent again.'
        : result.emailSent ? 'Lesson started: your students were notified by email and on their dashboard.' : 'Lesson started: your students were notified on their dashboard.');
    } catch (e) {
      tab?.close();
      setMessage(e instanceof Error ? e.message : 'The lesson could not be started.');
    } finally {
      setStartingMeet(false);
    }
  }

  async function resendNotification() {
    if (!window.confirm('Send the notification and email to your students again?')) return;
    setStartingMeet(true);
    try {
      const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/resend-notification`, { method: 'POST' });
      const p: unknown = await r.json().catch(() => null);
      if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'The notification could not be sent.');
      const result = p as StartMeetResponse;
      setLesson((current) => current ? { ...current, studentsNotifiedAt: result.notifiedAt } : current);
      setMessage('Your students were notified again.');
    } catch (e) { setMessage(e instanceof Error ? e.message : 'The notification could not be sent.'); } finally { setStartingMeet(false); }
  }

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
        <JoinLessonButton startsAt={lesson.startsAt} endsAt={lesson.endsAt} status={lesson.status} url={lesson.videoUrl} timeZone={viewerTimeZone}
          onWindowOpen={google?.connected && google.creationMode === 'automatic' ? refreshLink : undefined}
          onStart={() => void startMeet()} starting={startingMeet}
          missingLinkHint={google?.connected ? undefined : 'Connect your Google account on the Classes page, or add a fixed link, to start the lesson.'} />
        {lesson.studentsNotifiedAt && lesson.status === 'scheduled' && !finished
          ? <p className="meet-notified" role="status">
              <span aria-hidden="true">✓</span> Students notified at {new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: viewerTimeZone }).format(new Date(lesson.studentsNotifiedAt))}. Clicking Start lesson again only reopens the meeting.
              {' '}<button className="link-button" type="button" disabled={startingMeet} onClick={() => void resendNotification()}>Resend notification</button>
            </p>
          : null}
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
        <h2>Attendance</h2>
        <label>Status
          <select disabled={!recordable} value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}>
            <option value="pending" disabled={outcome !== 'pending'}>Not recorded yet</option>
            <option value="completed">Attended</option>
            <option value="no_show">Did not show up</option>
          </select>
        </label>
        <button className="text-button" type="button" disabled={!lesson.canCancel} onClick={() => void cancel()}>Cancel lesson</button>
      </article>
    </section>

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
