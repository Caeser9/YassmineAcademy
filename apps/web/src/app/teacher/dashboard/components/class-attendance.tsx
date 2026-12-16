'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, AttendanceInput, AttendanceResponse, AttendanceStudent } from '@yassmine/shared';
import { formatTeacherDate } from './teacher-dashboard-provider';

const choice = (value: boolean | null) => value === null ? '' : value ? 'yes' : 'no';
const parse = (value: string) => value === '' ? null : value === 'yes';

/** Who came to a class session, who announced an absence, and whether it costs each student a credit. */
export function ClassAttendance({ apiBaseUrl, lessonId, finished, cancelled, timeZone }: { apiBaseUrl: string; lessonId: string; finished: boolean; cancelled: boolean; timeZone: string }) {
  const url = `${apiBaseUrl}/v1/teacher/lessons/${lessonId}/attendance`;
  const [data, setData] = useState<AttendanceResponse | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    void apiFetch(url, { credentials: 'include' }).then(async (response) => { if (!response.ok) throw new Error(); setData(await response.json() as AttendanceResponse); })
      .catch(() => setError('The attendance could not be loaded. Refresh the page.'));
  }, [url]);

  async function save(student: AttendanceStudent, change: Partial<AttendanceInput>) {
    setBusy(student.id);
    setError('');
    try {
      const response = await apiFetch(`${url}/${student.id}`, {
        method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attended: student.attended, charged: student.charged, ...change }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'The attendance could not be saved.');
      setData(payload as AttendanceResponse);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The attendance could not be saved.');
    } finally {
      setBusy('');
    }
  }

  const counts = data?.credits === 'counted' && !cancelled;
  return <section className="dashboard-section" aria-labelledby="attendance-title">
    <p className="dashboard-card-label">Students</p>
    <h2 id="attendance-title">Attendance and credits</h2>
    {cancelled ? <p className="teacher-muted">This session was cancelled: nobody is charged.</p>
      : data?.credits === 'before_credits' ? <p className="teacher-muted">This session took place before credits existed: nobody is charged.</p>
      : data?.credits === 'no_service' ? <p className="class-notice class-notice-warning">This class has no service yet. Its sessions will be counted once you choose one in the class settings.</p>
      : <p className="teacher-muted">Each student uses one credit when the session ends, unless the absence was announced in time. Changes are saved at once.</p>}
    {error ? <p className="class-notice class-notice-error" role="alert">{error}</p> : null}
    {!data ? error ? null : <p role="status">Loading the students…</p> : data.students.length ? <ul className="member-list">{data.students.map((student) => <li key={student.id} className="request-row">
      <div>
        <strong><a href={`/teacher/dashboard/students/${student.id}`}>{student.name}</a></strong>
        {student.absence ? <span>Absence announced {formatTeacherDate(student.absence.announcedAt, timeZone)} ({student.absence.late ? 'too late' : 'in time'}){student.absence.reason ? `: “${student.absence.reason}”` : ''}</span> : null}
        {student.withoutCredit ? <span className="credit-balance credit-owed">{finished ? 'No credit: could not join' : 'No credit left: cannot join'}</span> : student.joinAllowed ? <span className="credit-balance credit-low">Allowed to join without credit</span> : null}
        {counts ? <span className={`credit-balance ${student.counted ? 'credit-used' : 'credit-good'}`}>{student.counted ? (finished ? '1 credit used' : 'Will use 1 credit') : 'Not counted'}</span> : null}
      </div>
      {cancelled ? null : <div className="attendance-fields">
        {!finished && (student.withoutCredit || student.joinAllowed) ? <button className="text-button" type="button" disabled={Boolean(busy)} onClick={() => void save(student, { joinAllowed: !student.joinAllowed })} aria-label={`${student.joinAllowed ? 'Stop allowing' : 'Let'} ${student.name} ${student.joinAllowed ? 'to join' : 'join this session'}`}>{student.joinAllowed ? 'Remove the permission' : 'Let them join'}</button> : null}
        {finished ? <label>Attendance<select disabled={Boolean(busy)} value={choice(student.attended)} onChange={(event) => void save(student, { attended: parse(event.target.value) })}>
          <option value="">Not recorded</option><option value="yes">Present</option><option value="no">Absent</option>
        </select></label> : null}
        {counts ? <label>Credit<select disabled={Boolean(busy)} value={choice(student.charged)} onChange={(event) => void save(student, { charged: parse(event.target.value) })}>
          <option value="">Automatic</option><option value="yes">Count it</option><option value="no">Do not count</option>
        </select></label> : null}
      </div>}
    </li>)}</ul> : <p className="teacher-muted">No student in the class for this session.</p>}
  </section>;
}
