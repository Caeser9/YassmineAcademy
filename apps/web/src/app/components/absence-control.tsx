'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useState, type FormEvent } from 'react';
import type { ApiError, LessonAbsence } from '@yassmine/shared';

/**
 * "I will be absent" for a class session, with what it costs. `path` is the session's absence
 * route: `/lessons/:id/absence`, or the guardian's one for a child.
 */
export function AbsenceControl({ path, absence, timeZone, canAct = true, onChange }: {
  path: string; absence: LessonAbsence; timeZone: string; canAct?: boolean; onChange: (absence: LessonAbsence) => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const freeUntil = new Date(absence.freeUntil);
  const tooLate = freeUntil.getTime() < Date.now();
  const deadline = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(freeUntil);

  async function send(method: 'POST' | 'DELETE') {
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch(`${process.env.NEXT_PUBLIC_API_URL ?? '/api'}/v1${path}`, {
        method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: method === 'POST' ? JSON.stringify({ reason }) : undefined,
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'The absence could not be saved.');
      setOpen(false);
      setReason('');
      onChange(payload as LessonAbsence);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The absence could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  function withdraw() {
    if (!absence.counted && tooLate && !window.confirm('This absence is free now. If you withdraw it and announce it again, the session will be counted. Continue?')) return;
    void send('DELETE');
  }

  const message = error ? <p className="field-error" role="alert">{error}</p> : null;
  if (absence.announcedAt) return <div className="absence-control">
    <p className="absence-state"><strong>Absence announced.</strong> {absence.counted ? 'This session is counted.' : 'This session is not counted.'}</p>
    {absence.canChange && canAct ? <button className="link-button" type="button" disabled={busy} onClick={withdraw}>Coming after all</button> : null}
    {message}
  </div>;
  if (!absence.canChange || !canAct) return null;
  if (!open) return <div className="absence-control"><button className="link-button" type="button" onClick={() => setOpen(true)}>Announce an absence</button></div>;
  return <form className="absence-control absence-form" onSubmit={(event: FormEvent) => { event.preventDefault(); void send('POST'); }}>
    <p className={`class-notice${tooLate ? ' class-notice-warning' : ''}`}>{tooLate
      ? `The free period ended on ${deadline}: this session will be counted. It still helps to tell the teacher.`
      : `Free if announced before ${deadline}: this session will not be counted.`}</p>
    <label>Reason (optional)<input maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
    <div className="service-actions">
      <button className="register-button compact" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Confirm the absence'}</button>
      <button className="text-button" type="button" disabled={busy} onClick={() => setOpen(false)}>Back</button>
    </div>
    {message}
  </form>;
}
