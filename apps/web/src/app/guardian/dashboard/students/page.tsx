'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useState, type FormEvent } from 'react';
import { learningChoiceSchema, type ApiError, type GuardianStudent, type StudentAgeCategory } from '@yassmine/shared';
import { ageCategoryLabel, formatGuardianDate, guardianStudentName, useGuardianDashboard } from '../components/guardian-dashboard-provider';
import { LearningChoice } from '../../../components/learning-choice';
import { TrackFields, type TrackErrors, type TrackValue } from '../../../components/track-fields';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../../components/list-controls';

const months = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

type LinkForm = { email: string; relationship: string; firstName: string; lastName: string; birthMonth: string; birthDay: string; birthYear: string; learningGoal: string };
const emptyLinkForm: LinkForm = { email: '', relationship: '', firstName: '', lastName: '', birthMonth: '', birthDay: '', birthYear: '', learningGoal: '' };

export default function GuardianStudentsPage() {
  const { dashboard, apiBaseUrl, viewerTimeZone, refreshStudents } = useGuardianDashboard();
  const [form, setForm] = useState<LinkForm>(emptyLinkForm);
  const linked = useClientList<GuardianStudent, { status: string; access: string }>(dashboard.students, {
    text: (student) => `${guardianStudentName(student)} ${student.email} ${student.relationship ?? ''}`,
    filters: { status: (student, value) => student.status === value, access: (student, value) => (value === 'managed') === !student.hasLogin },
    initialFilters: { status: 'all', access: 'all' },
    pageSize: 8,
  });
  const [childTrack, setChildTrack] = useState<TrackValue>({ track: 'support' });
  const [trackErrors, setTrackErrors] = useState<TrackErrors>({});
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function addStudent(event: FormEvent, kind: 'existing' | 'child') {
    event.preventDefault();
    if (kind === 'child') {
      const checked = learningChoiceSchema.safeParse(childTrack);
      if (!checked.success) {
        setTrackErrors(Object.fromEntries(Object.entries(checked.error.flatten().fieldErrors).map(([field, list]) => [field, list?.[0]])));
        return;
      }
    }
    setSubmitting(true); setMessage('');
    const body = kind === 'existing'
      ? { kind: 'existing' as const, email: form.email, relationship: form.relationship || undefined }
      : {
          kind: 'child' as const, firstName: form.firstName, lastName: form.lastName,
          dateOfBirth: [form.birthYear.padStart(4, '0'), form.birthMonth.padStart(2, '0'), form.birthDay.padStart(2, '0')].join('-'),
          relationship: form.relationship || undefined,
          learningGoal: form.learningGoal || null,
          ...childTrack,
        };
    try {
      const r = await apiFetch(`${apiBaseUrl}/v1/guardian/students`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(body) });
      const p: unknown = await r.json().catch(() => null);
      if (!r.ok) throw new Error((p as ApiError | null)?.error?.message ?? 'The student could not be added.');
      const created = p as { student: GuardianStudent };
      setMessage(created.student.status === 'pending'
        ? `${guardianStudentName(created.student)} must accept your request from their dashboard.`
        : `${guardianStudentName(created.student)} was added. You can now manage their account.`);
      setForm(emptyLinkForm);
      if (kind === 'child') setChildTrack({ track: 'support' });
      refreshStudents();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'The student could not be added.');
    } finally {
      setSubmitting(false);
    }
  }

  async function remove(student: GuardianStudent) {
    if (!window.confirm(`Remove ${guardianStudentName(student)} from your account?`)) return;
    const r = await apiFetch(`${apiBaseUrl}/v1/guardian/students/${student.id}`, { method: 'DELETE', credentials: 'include' });
    const p: unknown = await r.json().catch(() => null);
    setMessage(r.ok ? 'Student removed.' : (p as ApiError | null)?.error?.message ?? 'The student could not be removed.');
    if (r.ok) refreshStudents();
  }

  return <>
    <section className="dashboard-hero" aria-labelledby="guardian-students-title">
      <p className="home-eyebrow">Students</p>
      <h1 id="guardian-students-title">Your students</h1>
      <p>Link a student account aged 12–17, or create a profile for a child under 12 that you manage.</p>
    </section>

    <section className="dashboard-section">
      <div className="dashboard-section-heading"><div><p className="dashboard-card-label">Linked</p><h2>Students</h2></div></div>
      {dashboard.students.length > 3 ? <ListToolbar list={linked.list} placeholder="Name, email or relationship">
        <FilterSelect label="Status" value={linked.list.filters.status} options={[['all', 'All'], ['active', 'Linked'], ['pending', 'Waiting for the student']]} onChange={(value) => linked.list.setFilter('status', value)} />
        <FilterSelect label="Account" value={linked.list.filters.access} options={[['all', 'All'], ['managed', 'Managed by you'], ['own', 'Own login']]} onChange={(value) => linked.list.setFilter('access', value)} />
      </ListToolbar> : null}
      {dashboard.students.length > 3 ? <ListSummary list={linked.list} noun="student" /> : null}
      {linked.pageItems.length ? <div className="teacher-student-list">{linked.pageItems.map((student) => <article className="teacher-student-card teacher-student-compact" key={student.id}>
        <div>
          <h3>{guardianStudentName(student)}</h3>
          <p>{ageCategoryLabel[student.ageCategory as StudentAgeCategory]}{student.relationship ? ` · ${student.relationship}` : ''}</p>
          <p className="teacher-muted">{student.status === 'pending' ? 'Waiting for the student to accept' : student.hasLogin ? 'Student manages their own account — you have view access' : 'You manage this account'}{student.nextLessonAt ? ` · Next lesson ${formatGuardianDate(student.nextLessonAt, viewerTimeZone)}` : ''}</p>
          {student.status === 'active' ? <LearningChoice path={`/guardian/students/${student.id}/learning`} idPrefix={`student-${student.id}`} readOnly={student.hasLogin} /> : null}
        </div>
        <button className="text-button" type="button" onClick={() => void remove(student)}>Remove</button>
      </article>)}</div> : <ListEmpty list={linked.list} title="No students yet" text="Add your first student below." />}
      <Pagination list={linked.list} label="Student pages" />
    </section>

    <section className="dashboard-section">
      <div className="dashboard-section-heading"><div><p className="dashboard-card-label">Add</p><h2>Link or create a student</h2></div></div>
      <div className="teacher-material-forms">
        <form onSubmit={(e) => void addStudent(e, 'existing')}>
          <h3>Student account (age 12–17)</h3>
          <p className="teacher-muted">The student must already have a YassmineAcademy account. They will receive a request to accept in their dashboard.</p>
          <label>Email address<input required type="email" maxLength={254} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
          <label>Relationship (optional)<input maxLength={60} value={form.relationship} onChange={(e) => setForm({ ...form, relationship: e.target.value })} placeholder="e.g. mother, father" /></label>
          <button className="text-button" type="submit" disabled={submitting}>Send link request</button>
        </form>

        <form onSubmit={(e) => void addStudent(e, 'child')}>
          <h3>Child profile (under 12)</h3>
          <p className="teacher-muted">No login is created for the child — you manage the account, bookings and schedule on their behalf.</p>
          <label>First name<input required minLength={2} maxLength={80} value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} /></label>
          <label>Last name<input required minLength={2} maxLength={80} value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} /></label>
          <fieldset className="form-field date-of-birth">
            <legend>Date of birth</legend>
            <div className="date-fields">
              <label className="visually-hidden" htmlFor="child-birth-month">Month</label>
              <select id="child-birth-month" required value={form.birthMonth} onChange={(e) => setForm({ ...form, birthMonth: e.target.value })}>
                <option value="">Month</option>
                {months.map((month, index) => <option value={String(index + 1)} key={month}>{month}</option>)}
              </select>
              <label className="visually-hidden" htmlFor="child-birth-day">Day</label>
              <input id="child-birth-day" type="text" inputMode="numeric" placeholder="Day" required value={form.birthDay} onChange={(e) => setForm({ ...form, birthDay: e.target.value })} />
              <label className="visually-hidden" htmlFor="child-birth-year">Year</label>
              <input id="child-birth-year" type="text" inputMode="numeric" placeholder="Year" required value={form.birthYear} onChange={(e) => setForm({ ...form, birthYear: e.target.value })} />
            </div>
          </fieldset>
          <label>Relationship (optional)<input maxLength={60} value={form.relationship} onChange={(e) => setForm({ ...form, relationship: e.target.value })} placeholder="e.g. mother, father" /></label>
          <TrackFields idPrefix="child" value={childTrack} onChange={(next) => { setChildTrack(next); setTrackErrors({}); }} errors={trackErrors} />
          <label>Learning goal (optional)<input maxLength={500} value={form.learningGoal} onChange={(e) => setForm({ ...form, learningGoal: e.target.value })} placeholder="e.g. School support" /></label>
          <button className="text-button" type="submit" disabled={submitting}>Create child profile</button>
        </form>
      </div>
    </section>

    {message && <p className="signup-feedback" role="status">{message}</p>}
  </>;
}
