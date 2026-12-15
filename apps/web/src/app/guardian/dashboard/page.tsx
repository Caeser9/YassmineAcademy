'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState, type FormEvent } from 'react';
import { isLessonDay, type ApiError, type NotificationsResponse, type StudentDashboardLesson, type StudentProfileInput } from '@yassmine/shared';
import { AbsenceControl } from '../../components/absence-control';
import { JoinLessonButton } from '../../components/join-lesson-button';
import { StudentLessonList, studentLessonStatusLabels } from '../../components/student-lesson-list';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useServerList } from '../../components/list-controls';
import { ageCategoryLabel, formatGuardianDate, guardianStudentName, useGuardianDashboard } from './components/guardian-dashboard-provider';

function LessonRow({ lesson, studentId, viewerTimeZone, canAct, onCancel, onWindowOpen }: { studentId: string; lesson: StudentDashboardLesson; viewerTimeZone: string; canAct: boolean; onCancel: (id: string) => void; onWindowOpen?: () => void }) {
  const today = lesson.status === 'scheduled' && isLessonDay(lesson.startsAt, lesson.endsAt, viewerTimeZone);
  const ended = new Date(lesson.endsAt).getTime() <= Date.now();
  return <li>
    <div>
      <strong>{formatGuardianDate(lesson.startsAt, viewerTimeZone)}</strong>
      <span>{lesson.className ? `${lesson.className} · ` : ''}{Math.round((new Date(lesson.endsAt).getTime() - new Date(lesson.startsAt).getTime()) / 60_000)} min{today ? ' · Today' : ''}</span>
      {today && onWindowOpen ? <JoinLessonButton compact startsAt={lesson.startsAt} endsAt={lesson.endsAt} status={lesson.status} url={lesson.videoUrl} timeZone={viewerTimeZone} onWindowOpen={onWindowOpen} waitsForTeacher={lesson.waitsForTeacher} /> : null}
      {lesson.absence && lesson.status === 'scheduled' && !ended ? <AbsenceControl path={`/guardian/students/${studentId}/lessons/${lesson.id}/absence`} absence={lesson.absence} timeZone={viewerTimeZone} canAct={canAct} onChange={() => onWindowOpen?.()} /> : null}
    </div>
    {canAct && lesson.canCancel ? <button className="text-button" type="button" onClick={() => onCancel(lesson.id)}>Cancel</button>
      : ended || lesson.status === 'cancelled' ? <span className={`lesson-status lesson-status-${lesson.status}`}>{lesson.status === 'scheduled' ? 'Waiting for the teacher' : studentLessonStatusLabels[lesson.status]}</span> : null}
  </li>;
}

/** The child's notifications with search, filters and pagination. */
function GuardianNotifications({ apiBaseUrl, studentId, viewerTimeZone }: { apiBaseUrl: string; studentId: string; viewerTimeZone: string }) {
  const { list, data, error } = useServerList<NotificationsResponse & { total: number; page: number; pageSize: number }, { state: string; type: string }>(
    `${apiBaseUrl}/v1/guardian/students/${studentId}/notifications`, { state: 'all', type: 'all' }, 10);
  return <section className="dashboard-section">
    <div className="dashboard-section-heading"><div><p className="dashboard-card-label">Alerts</p><h2>Notifications</h2></div></div>
    <ListToolbar list={list} placeholder="Title or message">
      <FilterSelect label="Show" value={list.filters.state} options={[['all', 'All'], ['unread', 'Unread'], ['read', 'Read']]} onChange={(value) => list.setFilter('state', value)} />
      <FilterSelect label="Type" value={list.filters.type} options={[['all', 'All types'], ['google_meet', 'Google Meet'], ['lesson_update', 'Lessons'], ['general', 'General']]} onChange={(value) => list.setFilter('type', value)} />
    </ListToolbar>
    {error ? <p className="class-notice class-notice-error" role="alert">{error}</p> : null}
    <ListSummary list={list} noun="notification" />
    {data?.notifications.length ? <ul className={`teacher-lesson-list${list.loading ? ' is-loading' : ''}`}>{data.notifications.map((item) => <li key={item.id}><div><strong>{item.title}</strong><span>{formatGuardianDate(item.createdAt, viewerTimeZone)}{item.readAt ? '' : ' · unread'}</span><p>{item.message}</p></div>{item.linkUrl ? <a className="text-button" href={item.linkUrl} target="_blank" rel="noopener noreferrer">Open</a> : null}</li>)}</ul>
      : data && !list.loading ? <ListEmpty list={list} title="No notifications" text="Class alerts and invitations will appear here." /> : null}
    <Pagination list={list} label="Notification pages" />
  </section>;
}

export default function GuardianDashboardPage() {
  const { dashboard, apiBaseUrl, viewerTimeZone, selectedStudent, selectStudent, refreshStudents } = useGuardianDashboard();
  const [reloadKey, setReloadKey] = useState(0);
  const [message, setMessage] = useState('');
  const [profile, setProfile] = useState<StudentProfileInput | null>(null);
  const student = selectedStudent;
  const manageable = Boolean(student && !student.hasLogin);

  useEffect(() => {
    setMessage(''); setProfile(null);
    if (!student || student.status !== 'active') return;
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


  async function cancelLesson(lessonId: string) {
    if (!window.confirm('Cancel this lesson?')) return;
    const r = await apiFetch(`${apiBaseUrl}/v1/lessons/${lessonId}/cancel`, { method: 'POST', credentials: 'include' });
    const p: unknown = await r.json().catch(() => null);
    if (r.ok) { setMessage((p as { message: string }).message); setReloadKey((current) => current + 1); }
    else setMessage((p as ApiError | null)?.error?.message ?? 'Lesson could not be cancelled.');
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

    {student?.status === 'active' ? <>
      <StudentLessonList key={`upcoming-${student.id}`} path={`${apiBaseUrl}/v1/guardian/students/${student.id}/lessons/search`} relation="upcoming" pageSize={10}
        eyebrow="Schedule" title="Upcoming lessons" headingId="guardian-upcoming-title" reloadKey={reloadKey}
        emptyTitle="No upcoming lessons" emptyText="Sessions appear here once the teacher adds the student to a class."
        renderRow={(lesson, reload) => <LessonRow key={lesson.id} studentId={student.id} lesson={lesson} viewerTimeZone={viewerTimeZone} canAct={manageable} onCancel={(id) => void cancelLesson(id)} onWindowOpen={reload} />} />
      <StudentLessonList key={`past-${student.id}`} path={`${apiBaseUrl}/v1/guardian/students/${student.id}/lessons/search`} relation="past" pageSize={10}
        eyebrow="History" title="Past lessons" headingId="guardian-past-title" reloadKey={reloadKey}
        emptyTitle="No past lessons" emptyText="Finished lessons appear here."
        renderRow={(lesson) => <LessonRow key={lesson.id} studentId={student.id} lesson={lesson} viewerTimeZone={viewerTimeZone} canAct={false} onCancel={() => undefined} />} />
      <GuardianNotifications key={student.id} apiBaseUrl={apiBaseUrl} studentId={student.id} viewerTimeZone={viewerTimeZone} />
    </> : null}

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
