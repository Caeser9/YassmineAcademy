'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, AttendanceInput, AttendanceResponse, AttendanceStudent } from '@yassmine/shared';
import { formatTeacherDate } from './teacher-dashboard-provider';
import { t } from '@/lib/i18n';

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
      .catch(() => setError(t('The attendance could not be loaded. Refresh the page.')));
  }, [url]);

  async function save(student: AttendanceStudent, change: Partial<AttendanceInput>) {
    setBusy(student.id);
    setError('');
    try {
      const response = await apiFetch(`${url}/${student.id}`, {
        method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attended: student.attended, charged: student.charged, ...change }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('The attendance could not be saved.'));
      setData(payload as AttendanceResponse);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('The attendance could not be saved.'));
    } finally {
      setBusy('');
    }
  }

  const counts = data?.credits === 'counted' && !cancelled;
  return <section className="dashboard-section" aria-labelledby="attendance-title">
    <p className="dashboard-card-label">{t('Students')}</p>
    <h2 id="attendance-title">{t('Attendance and credits')}</h2>
    {cancelled ? <p className="teacher-muted">{t('This session was cancelled: nobody is charged.')}</p>
      : data?.credits === 'before_credits' ? <p className="teacher-muted">{t('This session took place before credits existed: nobody is charged.')}</p>
      : data?.credits === 'no_service' ? <p className="class-notice class-notice-warning">{t('This class has no service yet. Its sessions will be counted once you choose one in the class settings.')}</p>
      : <p className="teacher-muted">{t('Each student uses one credit when the session ends, unless the absence was announced in time. Changes are saved at once.')}</p>}
    {error ? <p className="class-notice class-notice-error" role="alert">{error}</p> : null}
    {!data ? error ? null : <p role="status">{t('Loading the students…')}</p> : data.students.length ? <ul className="member-list">{data.students.map((student) => <li key={student.id} className="request-row">
      <div>
        <strong><a href={`/teacher/dashboard/students/${student.id}`}>{student.name}</a></strong>
        {student.absence ? <span>{t('Absence announced {formatTeacherDate} ({v3}){v5}', { formatTeacherDate: formatTeacherDate(student.absence.announcedAt, timeZone), v3: student.absence.late ? t('too late') : t('in time'), v5: student.absence.reason ? `: “${student.absence.reason}”` : '' })}</span> : null}
        {student.withoutCredit ? <span className="credit-balance credit-owed">{finished ? t('No credit: could not join') : t('No credit left: cannot join')}</span> : student.joinAllowed ? <span className="credit-balance credit-low">{t('Allowed to join without credit')}</span> : null}
        {counts ? <span className={`credit-balance ${student.counted ? 'credit-used' : 'credit-good'}`}>{student.counted ? (finished ? t('1 credit used') : t('Will use 1 credit')) : t('Not counted')}</span> : null}
      </div>
      {cancelled ? null : <div className="attendance-fields">
        {!finished && (student.withoutCredit || student.joinAllowed) ? <button className="text-button" type="button" disabled={Boolean(busy)} onClick={() => void save(student, { joinAllowed: !student.joinAllowed })} aria-label={`${student.joinAllowed ? t('Stop allowing') : t('Let')} ${student.name} ${student.joinAllowed ? t('to join') : t('join this session')}`}>{student.joinAllowed ? t('Remove the permission') : t('Let them join')}</button> : null}
        {finished ? <label>{t('Attendance')}<select disabled={Boolean(busy)} value={choice(student.attended)} onChange={(event) => void save(student, { attended: parse(event.target.value) })}>
          <option value="">{t('Not recorded')}</option><option value="yes">{t('Present')}</option><option value="no">{t('Absent')}</option>
        </select></label> : null}
        {counts ? <label>{t('Credit')}<select disabled={Boolean(busy)} value={choice(student.charged)} onChange={(event) => void save(student, { charged: parse(event.target.value) })}>
          <option value="">{t('Automatic')}</option><option value="yes">{t('Count it')}</option><option value="no">{t('Do not count')}</option>
        </select></label> : null}
      </div>}
    </li>)}</ul> : <p className="teacher-muted">{t('No student in the class for this session.')}</p>}
  </section>;
}
