'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useRef, useState, type FormEvent } from 'react';
import { formatDinars, type ApiError, type CreditBalance, type CreditBalancesResponse } from '@yassmine/shared';
import { creditKey, creditLabel } from '../../../components/credits-view';

/** Adds the sessions a student paid, or removes some to fix a mistake. */
export function AddCredits({ apiBaseUrl, studentId, balances, onSaved }: { apiBaseUrl: string; studentId: string; balances: CreditBalance[]; onSaved: (balances: CreditBalance[]) => void }) {
  const [key, setKey] = useState('');
  const [mode, setMode] = useState<'add' | 'remove'>('add');
  const [count, setCount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  // The same id is sent again after a network error, so the sessions are never added twice.
  const requestId = useRef<string | null>(null);
  const target = balances.find((item) => creditKey(item) === key) ?? (balances.length === 1 ? balances[0] : undefined);
  const sessions = Number(count) || 0;
  const edited = () => { requestId.current = null; setNotice(null); };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!target || sessions < 1) return;
    if (mode === 'remove' && !window.confirm(`Remove ${sessions} session${sessions > 1 ? 's' : ''} of ${creditLabel(target)}?`)) return;
    requestId.current ??= crypto.randomUUID();
    setBusy(true);
    setNotice(null);
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/teacher/students/${studentId}/credits`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serviceId: target.service?.id ?? null, schoolStage: target.service ? null : target.schoolStage, format: target.format, sessions: mode === 'add' ? sessions : -sessions, note, requestId: requestId.current }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'The sessions could not be saved.');
      requestId.current = null;
      setCount('');
      setNote('');
      setNotice({ ok: true, text: mode === 'add' ? 'Sessions added. The family was told.' : 'Sessions removed.' });
      onSaved((payload as CreditBalancesResponse).balances);
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : 'The sessions could not be saved.' });
    } finally {
      setBusy(false);
    }
  }

  if (!balances.length) return null;
  return <form className="class-form credit-form" onSubmit={(event) => void save(event)}>
    <h3>Add or remove sessions</h3>
    <div className="class-form-row">
      <label>For<select required value={target ? creditKey(target) : ''} onChange={(event) => { edited(); setKey(event.target.value); }}>
        <option value="">Choose…</option>
        {balances.map((item) => <option key={creditKey(item)} value={creditKey(item)}>{creditLabel(item)}</option>)}
      </select></label>
      <label>Action<select value={mode} onChange={(event) => { edited(); setMode(event.target.value as typeof mode); }}><option value="add">Add</option><option value="remove">Remove</option></select></label>
      <label>Sessions<input type="number" required min={1} max={100} value={count} onChange={(event) => { edited(); setCount(event.target.value); }} /></label>
    </div>
    <label>Note (optional)<small>The family can see it.</small><input maxLength={300} value={note} placeholder="e.g. Cash, 15 December" onChange={(event) => { edited(); setNote(event.target.value); }} /></label>
    {mode === 'add' && target?.priceMillimes && sessions > 0 ? <p className="teacher-muted">{sessions} × {formatDinars(target.priceMillimes)} = <strong>{formatDinars(sessions * target.priceMillimes)}</strong></p> : null}
    {notice ? <p className={`class-notice ${notice.ok ? 'class-notice-success' : 'class-notice-error'}`} role={notice.ok ? 'status' : 'alert'}>{notice.text}</p> : null}
    <div><button className="register-button compact" type="submit" disabled={busy || !target || sessions < 1}>{busy ? 'Saving…' : mode === 'add' ? 'Add sessions' : 'Remove sessions'}</button></div>
  </form>;
}
