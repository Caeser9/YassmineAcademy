'use client';

import { apiFetch } from '@/lib/api-fetch';

import { use, useCallback, useEffect, useState } from 'react';
import type { ApiError, GoogleConnectionStatus, LessonDetailResponse } from '@yassmine/shared';
import { formatTeacherDate, useTeacherDashboard } from '../../components/teacher-dashboard-provider';
import { ClassAttendance } from '../../components/class-attendance';
import { StartLessonPanel } from '../../components/start-lesson-panel';
import { RichText, RichTextEditor } from '../../../../components/rich-text';
import { dueDate, HomeworkStatus } from '../../../../components/homework-status';
import { LoadingState } from '../../../../components/page-loader';
import { lazyText, t } from '@/lib/i18n';

const statusLabels: Record<LessonDetailResponse['status'], string> = lazyText({ scheduled: 'Scheduled', cancelled: 'Cancelled', completed: 'Done', no_show: 'Absent' });

export default function TeacherLessonDetailPage({ params }: { params: Promise<{ lessonId: string }> }) {
  const { lessonId } = use(params);
  const { apiBaseUrl, viewerTimeZone } = useTeacherDashboard();
  const [lesson, setLesson] = useState<LessonDetailResponse | null>(null);
  const [message, setMessage] = useState(t('Loading lesson…'));
  const [saving, setSaving] = useState(false);
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const [google, setGoogle] = useState<GoogleConnectionStatus | null>(null);
  useEffect(() => { void apiFetch(`${apiBaseUrl}/v1/teacher/google`).then(async (r) => r.ok ? setGoogle(await r.json() as GoogleConnectionStatus) : undefined).catch(() => undefined); }, [apiBaseUrl]);
  const [outcome, setOutcome] = useState<'pending' | 'completed' | 'no_show'>('pending');
  const [sharedNotes, setSharedNotes] = useState('');
  const [privateNotes, setPrivateNotes] = useState('');
  const [homework, setHomework] = useState({ title: '', instructions: '', dueAt: '' });
  const [vocabulary, setVocabulary] = useState({ term: '', definition: '', example: '' });

  const load = () => void apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}`, { credentials: 'include' }).then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? t('Lesson could not be loaded.')); return p as LessonDetailResponse; }).then((result) => { setLesson(result); setOutcome(result.status === 'completed' || result.status === 'no_show' ? result.status : 'pending'); setSharedNotes(result.sharedNotes ?? ''); setPrivateNotes(result.privateNotes ?? ''); }).catch((e: unknown) => setMessage(e instanceof Error ? e.message : t('Lesson could not be loaded.')));
  useEffect(load, [apiBaseUrl, lessonId]);
  const patchLesson = useCallback((patch: Partial<LessonDetailResponse>) => setLesson((current) => current ? { ...current, ...patch } : current), []);

  async function saveLink(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoUrl: linkDraft?.trim() || null }) });
      const p: unknown = await r.json().catch(() => null);
      if (!r.ok) throw new Error((p as ApiError | null)?.error?.fields?.videoUrl?.[0] ?? (p as ApiError | null)?.error?.message ?? t('The link could not be saved.'));
      setLesson(p as LessonDetailResponse); setLinkDraft(null); setMessage(t('Meeting link saved.'));
    } catch (e) { setMessage(e instanceof Error ? e.message : t('The link could not be saved.')); } finally { setSaving(false); }
  }

  async function save() { setSaving(true); try { const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ ...(outcome === 'pending' ? {} : { outcome }), sharedNotes: sharedNotes || null, privateNotes: privateNotes || null }) }); const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? t('Lesson could not be saved.')); setLesson(p as LessonDetailResponse); setMessage(t('Lesson updated.')); } catch (e) { setMessage(e instanceof Error ? e.message : t('Lesson could not be saved.')); } finally { setSaving(false); } }
  async function cancel() { if (!window.confirm(t('Cancel this lesson?'))) return; const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/cancel`, { method: 'POST', credentials: 'include' }); const p: unknown = await r.json().catch(() => null); if (r.ok) { setMessage((p as { message: string }).message); load(); } else setMessage((p as ApiError | null)?.error?.message ?? t('Lesson could not be cancelled.')); }
  async function addHomework(event: React.FormEvent) { event.preventDefault(); try { const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/homework`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ ...homework, dueAt: homework.dueAt || null }) }); const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? t('Homework could not be added.')); setLesson(p as LessonDetailResponse); setHomework({ title: '', instructions: '', dueAt: '' }); setMessage(t('Homework added.')); } catch (e) { setMessage(e instanceof Error ? e.message : t('Homework could not be added.')); } }
  async function addVocabulary(event: React.FormEvent) { event.preventDefault(); try { const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/vocabulary`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ ...vocabulary, example: vocabulary.example || null }) }); const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? t('Vocabulary could not be added.')); setLesson(p as LessonDetailResponse); setVocabulary({ term: '', definition: '', example: '' }); setMessage(t('Vocabulary item added.')); } catch (e) { setMessage(e instanceof Error ? e.message : t('Vocabulary could not be added.')); } }
  if (!lesson) return <LoadingState message={message} />;

  const finished = new Date(lesson.endsAt) <= new Date();
  const recordable = finished && lesson.status !== 'cancelled';
  const minutes = Math.round((new Date(lesson.endsAt).getTime() - new Date(lesson.startsAt).getTime()) / 60_000);

  return <>
    <a className="teacher-back-link" href="/teacher/dashboard/lessons">{t('← All lessons')}</a>
    <section className="dashboard-hero">
      <p className="home-eyebrow">{lesson.className ? t('Class session · {className}', { className: lesson.className }) : t('Lesson with {v0}', { v0: lesson.student?.name ?? t('student') })}</p>
      <h1>{formatTeacherDate(lesson.startsAt, viewerTimeZone)}</h1>
      <p>{minutes} {t('min')}{lesson.className ? '' : ` · ${lesson.student?.email ?? ''}`} <span className={`lesson-status lesson-status-${lesson.status}`}>{statusLabels[lesson.status]}</span></p>
    </section>

    <section className="teacher-detail-grid">
      <article className="teacher-meet-panel">
        <p className="dashboard-card-label">{t('Online classroom')}</p>
        <h2>{t('Start the lesson')}</h2>
        <StartLessonPanel lesson={lesson} google={google} apiBaseUrl={apiBaseUrl} timeZone={viewerTimeZone} onChange={patchLesson} onMessage={setMessage} />
        <div className="meeting-link">
          <p className="dashboard-card-label">{t('Meeting link')}</p>
          {lesson.videoUrl ? <p><a href={lesson.videoUrl} target="_blank" rel="noopener noreferrer">{lesson.videoUrl}</a></p>
            : google?.connected ? <p className="teacher-muted">{google.creationMode === 'manual'
              ? <>{t('The Google Meet will be created when you click')} <strong>{t('Start lesson')}</strong> {t('(from 5 minutes before the start). Students wait until then.')}</>
              : <>{t('A Google Meet will be created automatically 5 minutes before the start (account {v1}).', { v1: google.email ?? t('connected') })}</>}</p>
            : <p className="teacher-muted">{t('No meeting link yet.')} <a href="/teacher/dashboard/classes">{t('Connect your Google account')}</a> {t('to create links automatically.')}</p>}
          {lesson.classId
            ? <p className="teacher-muted">{t('This session uses the link of its class.')} <a href={`/teacher/dashboard/classes/${lesson.classId}#settings`}>{t('Change it in the class settings')}</a>.</p>
            : linkDraft === null
              ? <button className="link-button" type="button" onClick={() => setLinkDraft(lesson.videoUrl ?? '')}>{lesson.videoUrl ? t('Change link') : t('Add a link')}</button>
              : <form className="meeting-link-form" onSubmit={(event) => void saveLink(event)}>
                  <input type="url" required placeholder="https://meet.google.com/…" value={linkDraft} onChange={(event) => setLinkDraft(event.target.value)} />
                  <button className="register-button compact" type="submit" disabled={saving}>{t('Save')}</button>
                  <button className="text-button" type="button" onClick={() => setLinkDraft(null)}>{t('Cancel')}</button>
                </form>}
        </div>
      </article>

      <article>
        <p className="dashboard-card-label">{t('Lesson status')}</p>
        <h2>{lesson.classId ? t('Did it take place?') : t('Attendance')}</h2>
        <label>{t('Status')}
          <select disabled={!recordable} value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}>
            <option value="pending" disabled={outcome !== 'pending'}>{t('Not recorded yet')}</option>
            <option value="completed">{lesson.classId ? t('Yes') : t('Attended')}</option>
            <option value="no_show">{lesson.classId ? t('Nobody came') : t('Did not show up')}</option>
          </select>
        </label>
        <button className="text-button" type="button" disabled={!lesson.canCancel} onClick={() => void cancel()}>{t('Cancel lesson')}</button>
        {lesson.classId && finished && lesson.canCancel ? <p className="teacher-muted">{t('If this session did not take place, cancel it: the credits are given back.')}</p> : null}
      </article>
    </section>

    {lesson.classId ? <ClassAttendance key={lesson.status} apiBaseUrl={apiBaseUrl} lessonId={lesson.id} finished={finished} cancelled={lesson.status === 'cancelled'} timeZone={viewerTimeZone} /> : null}

    <section className="dashboard-section">
      <p className="dashboard-card-label">{t('After the lesson')}</p>
      <h2>{t('Notes and materials')}</h2>
      <label className="lesson-notes-field">{t('Notes for the student')}
        <textarea disabled={!recordable} rows={5} maxLength={4000} value={sharedNotes} onChange={(e) => setSharedNotes(e.target.value)} />
        <small className="teacher-muted">{t('Visible to the student on their lesson page.')}</small>
      </label>
      <label className="lesson-notes-field">{t('Private notes')}
        <textarea disabled={!recordable} rows={5} maxLength={4000} value={privateNotes} onChange={(e) => setPrivateNotes(e.target.value)} />
        <small className="teacher-muted">{t('Only you can see these. Never shown to students or parents.')}</small>
      </label>
      <button className="register-button availability-save" type="button" disabled={saving || !recordable} onClick={() => void save()}>{saving ? t('Saving…') : t('Save lesson')}</button>
      {!finished ? <p className="teacher-muted">{t('Attendance, notes and materials unlock after the lesson ends.')}</p> : <div className="material-forms">
        <form className="material-card" onSubmit={addHomework}>
          <header className="material-card-head">
            <span className="material-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 4h6a1 1 0 0 1 1 1v1H8V5a1 1 0 0 1 1-1Z" /><path d="M8 6H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1h-2" /><path d="m9 13 2 2 4-4" /></svg></span>
            <div><h3>{t('Add homework')}</h3><p>{t('Every student gets a copy, and a reminder the day before the due date.')}</p></div>
          </header>
          <div className="material-card-body">
            <div className="material-row">
              <label className="material-field">{t('Title')}<input required maxLength={160} placeholder={t('e.g. Write about your weekend')} value={homework.title} onChange={(e) => setHomework({ ...homework, title: e.target.value })} /></label>
              <label className="material-field material-field-date"><span>{t('Due date')}<span className="rich-editor-optional">{t('optional')}</span></span><input type="date" value={homework.dueAt} onChange={(e) => setHomework({ ...homework, dueAt: e.target.value })} /></label>
            </div>
            <RichTextEditor label={t('Instructions')} required maxLength={2000} rows={6} placeholder={t('What should the students do?')} value={homework.instructions} onChange={(instructions) => setHomework((current) => ({ ...current, instructions }))} />
          </div>
          <footer className="material-card-foot"><button className="register-button compact" type="submit" disabled={homework.title.trim().length < 2 || homework.instructions.trim().length < 2 || homework.instructions.length > 2000}>{t('Add homework')}</button></footer>
        </form>
        <form className="material-card" onSubmit={addVocabulary}>
          <header className="material-card-head">
            <span className="material-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 5.5A1.5 1.5 0 0 1 6.5 4H19v14H6.5A1.5 1.5 0 0 0 5 19.5v-14Z" /><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3" /><path d="M9 8h6M9 11h4" /></svg></span>
            <div><h3>{t('Add vocabulary')}</h3><p>{t('A word or phrase to review after the session.')}</p></div>
          </header>
          <div className="material-card-body">
            <label className="material-field">{t('Word or phrase')}<input required maxLength={160} placeholder={t('e.g. to look forward to')} value={vocabulary.term} onChange={(e) => setVocabulary({ ...vocabulary, term: e.target.value })} /></label>
            <RichTextEditor label={t('Definition')} required maxLength={600} rows={4} placeholder={t('What does it mean?')} value={vocabulary.definition} onChange={(definition) => setVocabulary((current) => ({ ...current, definition }))} />
            <label className="material-field"><span>{t('Example')}<span className="rich-editor-optional">{t('optional')}</span></span><input maxLength={1000} placeholder={t('e.g. I look forward to meeting you.')} value={vocabulary.example} onChange={(e) => setVocabulary({ ...vocabulary, example: e.target.value })} /></label>
          </div>
          <footer className="material-card-foot"><button className="register-button compact" type="submit" disabled={!vocabulary.term.trim() || !vocabulary.definition.trim() || vocabulary.definition.length > 600}>{t('Add vocabulary')}</button></footer>
        </form>
      </div>}
    </section>
    {lesson.homework.length || lesson.vocabulary.length ? <section className="dashboard-section" aria-labelledby="materials-added-title">
      <p className="dashboard-card-label">{t('Already added')}</p>
      <h2 id="materials-added-title" className="visually-hidden">{t('Homework and vocabulary already added')}</h2>
      <div className="material-added">
        {lesson.homework.map((item) => <article key={item.id} className="material-added-item"><span className="material-added-kind">{t('Homework{v1}', { v1: item.dueAt ? t(' · due {dueDate}', { dueDate: dueDate(item.dueAt) }) : '' })}</span><h3>{item.title}</h3><RichText text={item.instructions} />
          {item.students?.length ? <div className="homework-students">
            <strong>{t('{v0} of {students} confirmed', { v0: item.students.filter((student) => student.completedAt).length, students: item.students.length })}</strong>
            <ul>{item.students.map((student) => <li key={student.id}><span>{student.name}</span><HomeworkStatus item={student} dueAt={item.dueAt} overdue={item.overdue} /></li>)}</ul>
          </div> : null}</article>)}
        {lesson.vocabulary.map((item) => <article key={item.id} className="material-added-item"><span className="material-added-kind">{t('Vocabulary')}</span><h3>{item.term}</h3><RichText text={item.definition} />{item.example ? <p className="material-added-example">{item.example}</p> : null}</article>)}
      </div>
    </section> : null}
    {message && !message.startsWith(t('Loading')) ? <p className="signup-feedback" role="status">{message}</p> : null}
  </>;
}
