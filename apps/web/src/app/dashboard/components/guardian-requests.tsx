'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, StudentGuardianLink, StudentGuardiansResponse } from '@yassmine/shared';
import { useStudentDashboard } from './student-dashboard-provider';

export function GuardianRequests() {
  const { apiBaseUrl } = useStudentDashboard();
  const [guardians, setGuardians] = useState<StudentGuardianLink[]>([]);
  const [message, setMessage] = useState('');

  const load = () => void apiFetch(`${apiBaseUrl}/v1/dashboard/student/guardians`, { credentials: 'include' })
    .then(async (r) => r.ok ? await r.json() as StudentGuardiansResponse : { guardians: [] })
    .then((result) => setGuardians(result.guardians))
    .catch(() => setGuardians([]));
  useEffect(load, [apiBaseUrl]);

  async function respond(link: StudentGuardianLink, accept: boolean) {
    const r = await apiFetch(`${apiBaseUrl}/v1/dashboard/student/guardians/${link.id}/${accept ? 'accept' : 'decline'}`, { method: 'POST', credentials: 'include' });
    const p: unknown = await r.json().catch(() => null);
    if (r.ok) {
      setGuardians((p as StudentGuardiansResponse).guardians);
      setMessage(accept ? `${link.guardianName} can now follow your lessons.` : 'Guardian request declined.');
    } else {
      setMessage((p as ApiError | null)?.error?.message ?? 'The request could not be updated.');
    }
  }

  const pending = guardians.filter((link) => link.status === 'pending');
  const active = guardians.filter((link) => link.status === 'active');
  if (!pending.length && !active.length && !message) return null;

  return <section className="dashboard-section" aria-labelledby="guardian-requests-title">
    <div className="dashboard-section-heading"><div><p className="dashboard-card-label">Family</p><h2 id="guardian-requests-title">Guardians</h2></div></div>
    {pending.map((link) => <article className="dashboard-panel" key={link.id}>
      <h3>{link.guardianName}</h3>
      <p>{link.guardianEmail} wants to follow your lessons and schedule.</p>
      <div>
        <button className="text-button" type="button" onClick={() => void respond(link, true)}>Accept</button>
        <button className="text-button" type="button" onClick={() => void respond(link, false)}>Decline</button>
      </div>
    </article>)}
    {active.map((link) => <article className="dashboard-panel" key={link.id}>
      <h3>{link.guardianName}</h3>
      <p className="teacher-muted">Following your lessons and notifications.</p>
    </article>)}
    {message && <p className="signup-feedback" role="status">{message}</p>}
  </section>;
}
