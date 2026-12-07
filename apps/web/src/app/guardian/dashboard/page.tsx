'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState, type FormEvent } from 'react';
import { isLessonDay, type ApiError, type GuardianStudentLessonsResponse, type NotificationsResponse, type StudentDashboardLesson, type StudentProfileInput } from '@yassmine/shared';
import { JoinLessonButton } from '../../components/join-lesson-button';
import { ageCategoryLabel, formatGuardianDate, guardianStudentName, useGuardianDashboard } from './components/guardian-dashboard-provider';

function LessonRow({ lesson, viewerTimeZone, canAct, onCancel, onWindowOpen }: { lesson: StudentDashboardLesson; viewerTimeZone: string; canAct: boolean; onCancel: (id: string) => void; onWindowOpen?: () => void }) {
  const today = isLessonDay(lesson.startsAt, lesson.endsAt, viewerTimeZone);
  return <li>
    <div>
      <strong>{formatGuardianDate(lesson.startsAt, viewerTimeZone)}</strong>
      <span>{lesson.className ? `${lesson.className} · ` : ''}{Math.round((new Date(lesson.endsAt).getTime() - new Date(lesson.startsAt).getTime()) / 60_000)} min{today ? ' · Today' : ''}</span>
      {today && onWindowOpen ? <JoinLessonButton compact startsAt={lesson.startsAt} endsAt={lesson.endsAt} status={lesson.status} url={lesson.videoUrl} timeZone={viewerTimeZone} onWindowOpen={onWindowOpen} waitsForTeacher={lesson.waitsForTeacher} /> : null}
    </div>
    {canAct && lesson.canCancel ? <button className="text-button" type="button" onClick={() => onCancel(lesson.id)}>Cancel</button> : null}
  </li>;
}

export default function GuardianDashboardPage() {
  const { dashboard, apiBaseUrl, viewerTimeZone, selectedStudent, selectStudent, refreshStudents } = useGuardianDashboard();
  const [lessons, setLessons] = useState<GuardianStudentLessonsResponse | null>(null);
  const [notifications, setNotifications] = useState<NotificationsResponse | null>(null);
  const [message, setMessage] = useState('');
  const [profile, setProfile] = useState<StudentProfileInput | null>(null);
  const student = selectedStudent;
  const manageable = Boolean(student && !student.hasLogin);

  useEffect(() => {
    setLessons(null); setNotifications(null); setMessage(''); setProfile(null);
    if (!student || student.status !== 'active') return;
    void apiFetch(`${apiBaseUrl}/v1/guardian/students/${student.id}/lessons`, { credentials: 'include' })
      .then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Lessons could not be loaded.'); return p as GuardianStudentLessonsResponse; })
      .then(setLessons).catch((e: unknown) => setMessage(e instanceof Error ? e.message : 'Lessons could not be loaded.'));
    void apiFetch(`${apiBaseUrl}/v1/guardian/students/${student.id}/notifications`, { credentials: 'include' })
      .then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'Notifications could not be loaded.'); return p as NotificationsResponse; })
      .then(setNotifications).catch(() => setNotifications({ notifications: [], unreadCount: 0 }));
    if (manageable) {
      void apiFetch(`${apiBaseUrl}/v1/guardian/students/${student.id}/profile`, { credentials: 'include' })
        .then(async (r) => { const p: unknown = await r.json().catch(() => null); if (!r.ok) throw new Error(); return p as { profile: { displayName: string | null; timeZone: string; locale: 'fr' | 'en'; learningGoal: string | null } }; })
        .then((result) => setProfile({
          displayName: result.profile.displayName ?? guardianStudentName(student),
          timeZone: result.profile.timeZone,
          locale: result.profile.locale,
          learningGoal: result.profile.learningGoal ?? '',
        }))
        .catch(() => setProfile(null));
    }
  }, [apiBaseUrl, student?.id, student?.status, manageable]);

  function reloadLessons() {
    if (!student) return;
    void apiFetch(`${apiBaseUrl}/v1/guardian/students/${student.id}/lessons`).then(async (r) => r.ok ? await r.json() as GuardianStudentLessonsResponse : null).then((l) => l && setLessons(l));
  }

  async function cancelLesson(lessonId: string) {
    if (!window.confirm('Cancel this lesson?')) return;
    const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/cancel`, { method: 'POST', credentials: 'include' });
    const p: unknown = await r.json().catch(() => null);
    if (r.ok) { setMessage((p as { message: string }).message); setLessons(null); }
    else setMessage((p as ApiError | null)?.error?.message ?? 'Lesson could not be cancelled.');
    if (student) void apiFetch(`${apiBaseUrl}/v1/guardian/students/${student.id}/lessons`, { credentials: 'include' }).then(async (r2) => r2.ok ? await r2.json() as GuardianStudentLessonsResponse : null).then((l) => l && setLessons(l));
  }

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    if (!student || !profile) return;
    const r = await apiFetch(`${apiBaseUrl}/v1/guardian/students/${student.id}/profile`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(profile),
    });
    const p: unknown = await r.json().catch(() => null);
    setMessage(r.ok ? 'Profile updated.' : (p as ApiError | null)?.error?.message ?? 'Profile could not be updated.');
    refreshStudents();
  }

  return <>
    <section className="dashboard-hero" aria-labelledby="guardian-title">
      <p className="home-eyebrow">Guardian space</p>
      <h1 id="guardian-title">Hello, {dashboard.guardianName}.</h1>
      <p>Follow your students&apos; lessons and schedule. {dashboard.students.length} linked student{dashboard.students.length > 1 ? 's' : ''}.</p>
    </section>

    {dashboard.students.length ? (
      <section className="dashboard-section">
        <label htmlFor="guardian-student-select">Student</label>
        <select id="guardian-student-select" value={student?.id ?? ''} onChange={(e) => selectStudent(e.target.value)}>
          {dashboard.students.map((item) => <option key={item.id} value={item.id}>{guardianStudentName(item)}{item.status === 'pending' ? ' (pending)' : ''}</option>)}
        </select>
        {student ? <p className="teacher-muted">{ageCategoryLabel[student.ageCategory]}{student.relationship ? ` · ${student.relationship}` : ''}{student.nextLessonAt ? ` · Next lesson ${formatGuardianDate(student.nextLessonAt, viewerTimeZone)}` : ''}</p> : null}
      </section>
    ) : (
      <section className="dashboard-section dashboard-empty">
        <h2>No students linked yet</h2>
        <p>Add a child profile or link a student account from the Students page.</p>
        <a className="home-primary-action" href="/guardian/dashboard/students">Manage students</a>
      </section>
    )}

    {student && student.status !== 'active' ? (
      <section className="dashboard-section dashboard-empty"><h2>Waiting for the student</h2><p>This student must accept your guardian request from their dashboard before you can follow their lessons.</p></section>
    ) : null}

    {student?.status === 'active' && lessons ? (
      <section className="dashboard-section">
        <div className="dashboard-section-heading"><div><p className="dashboard-card-label">Schedule</p><h2>Upcoming lessons</h2></div></div>
        {lessons.upcomingLessons.length ? <ul className="teacher-lesson-list">{lessons.upcomingLessons.map((lesson) => <LessonRow key={lesson.id} lesson={lesson} viewerTimeZone={viewerTimeZone} canAct={manageable} onCancel={(id) => void cancelLesson(id)} onWindowOpen={reloadLessons} />)}</ul> : <article className="dashboard-empty"><h3>No upcoming lessons</h3><p>Sessions appear here once the teacher adds the student to a class.</p></article>}
      </section>
    ) : null}

    {student?.status === 'active' && lessons && lessons.pastLessons.length ? (
      <section className="dashboard-section">
        <div className="dashboard-section-heading"><div><p className="dashboard-card-label">History</p><h2>Past lessons</h2></div></div>
        <ul className="teacher-lesson-list">{lessons.pastLessons.map((lesson) => <LessonRow key={lesson.id} lesson={lesson} viewerTimeZone={viewerTimeZone} canAct={false} onCancel={() => undefined} />)}</ul>
      </section>
    ) : null}

    {student?.status === 'active' && notifications ? (
      <section className="dashboard-section">
        <div className="dashboard-section-heading"><div><p className="dashboard-card-label">Alerts</p><h2>Notifications</h2></div></div>
        {notifications.notifications.length ? <ul className="teacher-lesson-list">{notifications.notifications.map((item) => <li key={item.id}><div><strong>{item.title}</strong><span>{formatGuardianDate(item.createdAt, viewerTimeZone)}{item.readAt ? '' : ' · unread'}</span><p>{item.message}</p></div>{item.linkUrl ? <a className="text-button" href={item.linkUrl} target="_blank" rel="noopener noreferrer">Open</a> : null}</li>)}</ul> : <article className="dashboard-empty"><h3>No notifications</h3><p>Class alerts and invitations will appear here.</p></article>}
      </section>
    ) : null}

    {student?.status === 'active' && manageable ? (
      <section className="dashboard-section">
        <div className="dashboard-section-heading"><div><p className="dashboard-card-label">Profile</p><h2>Edit student profile</h2></div></div>
        {profile ? (
          <form className="signup-form" onSubmit={(e) => void saveProfile(e)}>
            <div className="form-field"><label htmlFor="guardian-display-name">Display name</label>
              <input id="guardian-display-name" required minLength={2} maxLength={120} value={profile.displayName} onChange={(e) => setProfile({ ...profile, displayName: e.target.value })} />
            </div>
            <div className="form-field"><label htmlFor="guardian-goal-profile">Learning goal</label>
              <input id="guardian-goal-profile" required minLength={2} maxLength={500} value={profile.learningGoal} onChange={(e) => setProfile({ ...profile, learningGoal: e.target.value })} />
            </div>
            <div className="form-field"><label htmlFor="guardian-locale">Language</label>
              <select id="guardian-locale" value={profile.locale} onChange={(e) => setProfile({ ...profile, locale: e.target.value as StudentProfileInput['locale'] })}>
                <option value="en">English</option><option value="fr">Français</option>
              </select>
            </div>
            <div className="form-field"><label htmlFor="guardian-timezone">Time zone</label>
              <input id="guardian-timezone" required value={profile.timeZone} onChange={(e) => setProfile({ ...profile, timeZone: e.target.value })} />
            </div>
            <button className="register-button" type="submit">Save profile</button>
          </form>
        ) : <p className="teacher-muted">Loading profile…</p>}
      </section>
    ) : null}

    {message && <p className="signup-feedback" role="status">{message}</p>}
  </>;
}
