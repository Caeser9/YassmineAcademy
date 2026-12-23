'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useRef, useState, type FormEvent } from 'react';
import { type ApiError, type CreditBalance, type CreditBalancesResponse } from '@yassmine/shared';
import { creditKey, creditLabel } from '../../../components/credits-view';
import { t } from '@/lib/i18n';

/** Corrects a balance by hand, without a payment: a free session, or a mistake. */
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
    if (mode === 'remove' && !window.confirm(t('Remove {sessions} session{v1} of {creditLabel}?', { sessions, v1: sessions > 1 ? 's' : '', creditLabel: creditLabel(target) }))) return;
    requestId.current ??= crypto.randomUUID();
    setBusy(true);
    setNotice(null);
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/teacher/students/${studentId}/credits`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serviceId: target.service?.id ?? null, schoolStage: target.service ? null : target.schoolStage, format: target.format, sessions: mode === 'add' ? sessions : -sessions, note, requestId: requestId.current }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('The sessions could not be saved.'));
      requestId.current = null;
      setCount('');
      setNote('');
      setNotice({ ok: true, text: mode === 'add' ? t('Sessions added. The family was told.') : t('Sessions removed.') });
      onSaved((payload as CreditBalancesResponse).balances);
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : t('The sessions could not be saved.') });
    } finally {
      setBusy(false);
    }
  }

  if (!balances.length) return null;
  return <form className="class-form credit-form" onSubmit={(event) => void save(event)}>
    <p className="teacher-muted">{t('For a free session or a mistake. It creates no payment and no receipt.')}</p>
    <div className="class-form-row">
      <label>{t('For')}<select required value={target ? creditKey(target) : ''} onChange={(event) => { edited(); setKey(event.target.value); }}>
        <option value="">{t('Choose…')}</option>
        {balances.map((item) => <option key={creditKey(item)} value={creditKey(item)}>{creditLabel(item)}</option>)}
      </select></label>
      <label>{t('Action')}<select value={mode} onChange={(event) => { edited(); setMode(event.target.value as typeof mode); }}><option value="add">{t('Add')}</option><option value="remove">{t('Remove')}</option></select></label>
      <label>{t('Sessions')}<input type="number" required min={1} max={100} value={count} onChange={(event) => { edited(); setCount(event.target.value); }} /></label>
    </div>
    <label>{t('Note (optional)')}<small>{t('The family can see it.')}</small><input maxLength={300} value={note} placeholder={t('e.g. Free session')} onChange={(event) => { edited(); setNote(event.target.value); }} /></label>
    {notice ? <p className={`class-notice ${notice.ok ? 'class-notice-success' : 'class-notice-error'}`} role={notice.ok ? 'status' : 'alert'}>{notice.text}</p> : null}
    <div><button className="register-button compact" type="submit" disabled={busy || !target || sessions < 1}>{busy ? t('Saving…') : mode === 'add' ? t('Add sessions') : t('Remove sessions')}</button></div>
  </form>;
}
