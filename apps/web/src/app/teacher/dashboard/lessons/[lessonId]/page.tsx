'use client';

import { apiFetch } from '@/lib/api-fetch';

import { use, useEffect, useState } from 'react';
import { isLessonDay, isLessonFutureDay, type ApiError, type LessonDetailResponse, type StartMeetResponse } from '@yassmine/shared';
import { formatTeacherDate, useTeacherDashboard } from '../../components/teacher-dashboard-provider';

export default function TeacherLessonDetailPage({ params }: { params: Promise<{ lessonId: string }> }) {
  const { lessonId } = use(params);
  const { apiBaseUrl, viewerTimeZone } = useTeacherDashboard();
  const [lesson, setLesson] = useState<LessonDetailResponse | null>(null);
  const [message, setMessage] = useState('Loading lesson…');
  const [saving, setSaving] = useState(false);
  const [startingMeet, setStartingMeet] = useState(false);
  const [outcome, setOutcome] = useState<'pending' | 'completed' | 'no_show'>('pending');
  const [sharedNotes, setSharedNotes] = useState('');
  const [privateNotes, setPrivateNotes] = useState('');
  const [homework, setHomework] = useState({ title: '', instructions: '', dueAt: '' });
  const [vocabulary, setVocabulary] = useState({ term: '', definition: '', example: '' });

  const load = () => void apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}`, { credentials: 'include' }).then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Lesson could not be loaded.'); return p as LessonDetailResponse; }).then((result) => { setLesson(result); setOutcome(result.status === 'completed' || result.status === 'no_show' ? result.status : 'pending'); setSharedNotes(result.sharedNotes ?? ''); setPrivateNotes(result.privateNotes ?? ''); }).catch((e: unknown) => setMessage(e instanceof Error ? e.message : 'Lesson could not be loaded.'));
  useEffect(load, [apiBaseUrl, lessonId]);

  async function startMeet(autoOpen = true) {
    setStartingMeet(true);
    try {
      const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/start-meet`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });
      const p: unknown = await r.json().catch(() => null);
      if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Impossible de démarrer la réunion Google Meet.');
      const responseData = p as StartMeetResponse;
      if (lesson) setLesson({ ...lesson, videoUrl: responseData.meetUrl });
      setMessage(responseData.message);
      if (autoOpen && responseData.meetUrl) {
        window.open(responseData.meetUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Erreur lors du démarrage de Google Meet.');
    } finally {
      setStartingMeet(false);
    }
  }

  async function save() { setSaving(true); try { const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ ...(outcome === 'pending' ? {} : { outcome }), sharedNotes: sharedNotes || null, privateNotes: privateNotes || null }) }); const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Lesson could not be saved.'); setLesson(p as LessonDetailResponse); setMessage('Lesson updated.'); } catch (e) { setMessage(e instanceof Error ? e.message : 'Lesson could not be saved.'); } finally { setSaving(false); } }
  async function cancel() { if (!window.confirm('Cancel this lesson?')) return; const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/cancel`, { method: 'POST', credentials: 'include' }); const p: unknown = await r.json().catch(() => null); if (r.ok) { setMessage((p as { message: string }).message); load(); } else setMessage((p as ApiError | null)?.error?.message ?? 'Lesson could not be cancelled.'); }
  async function addHomework(event: React.FormEvent) { event.preventDefault(); try { const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/homework`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ ...homework, dueAt: homework.dueAt || null }) }); const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Homework could not be added.'); setLesson(p as LessonDetailResponse); setHomework({ title: '', instructions: '', dueAt: '' }); setMessage('Homework added.'); } catch (e) { setMessage(e instanceof Error ? e.message : 'Homework could not be added.'); } }
  async function addVocabulary(event: React.FormEvent) { event.preventDefault(); try { const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/vocabulary`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ ...vocabulary, example: vocabulary.example || null }) }); const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Vocabulary could not be added.'); setLesson(p as LessonDetailResponse); setVocabulary({ term: '', definition: '', example: '' }); setMessage('Vocabulary item added.'); } catch (e) { setMessage(e instanceof Error ? e.message : 'Vocabulary could not be added.'); } }
  if (!lesson) return <p className="signup-feedback form-error" role="status">{message}</p>;

  const finished = new Date(lesson.endsAt) <= new Date();
  const recordable = finished && lesson.status !== 'cancelled';
  const isToday = isLessonDay(lesson.startsAt, lesson.endsAt, viewerTimeZone);
  const isFuture = isLessonFutureDay(lesson.startsAt, viewerTimeZone);

  return <>
    <a className="teacher-back-link" href="/teacher/dashboard/lessons">← All lessons</a>
    <section className="dashboard-hero">
      <p className="home-eyebrow">{lesson.className ? `Class session · ${lesson.className}` : `Lesson with ${lesson.student?.name ?? 'student'}`}</p>
      <h1>{formatTeacherDate(lesson.startsAt, viewerTimeZone)}</h1>
      <p>{lesson.className ? null : lesson.student?.email} <span className={`lesson-status lesson-status-${lesson.status}`}>{lesson.status}</span></p>
    </section>

    <section className="teacher-detail-grid">
      <article className="teacher-meet-panel">
        <p className="dashboard-card-label">Google Meet</p>
        <h2>Salle de cours</h2>

        {isToday && !finished ? (
          <div className="meet-today-box">
            <div className="meet-live-badge-group">
              <span className="meet-live-pulse" aria-hidden="true"></span>
              <span className="meet-live-label">JOUR J DU COURS</span>
            </div>
            <p>La leçon a lieu aujourd&apos;hui. Cliquez sur le bouton ci-dessous pour ouvrir la salle Google Meet et prévenir l&apos;élève.</p>
            <div className="meet-action-group">
              <button
                className="home-primary-action meet-start-btn"
                type="button"
                disabled={startingMeet || lesson.status !== 'scheduled'}
                onClick={() => void startMeet(true)}
              >
                {startingMeet ? 'Ouverture de Google Meet…' : '🚀 Démarrer le cours sur Google Meet'}
              </button>
            </div>
            <p className="teacher-muted meet-info-note">
              💡 Un clic ouvre directement la réunion Google Meet dans un nouvel onglet et envoie instantanément un email ainsi qu&apos;une notification sur le tableau de bord de l&apos;élève.
            </p>
          </div>
        ) : isFuture ? (
          <div className="meet-future-box">
            <p className="meet-room-badge">🔒 Salle programmée</p>
            <p>Ce cours est programmé pour le <strong>{formatTeacherDate(lesson.startsAt, viewerTimeZone)}</strong>.</p>
            <p className="teacher-muted">Le bouton pour démarrer et ouvrir la réunion Google Meet s&apos;activera automatiquement le jour J.</p>
          </div>
        ) : (
          <div className="meet-past-box">
            <p className="teacher-muted">Ce cours est terminé.</p>
          </div>
        )}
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
