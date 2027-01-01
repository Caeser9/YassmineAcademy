'use client';

import { useEffect, useState } from 'react';
import type { AccountsResponse, ApiError } from '@yassmine/shared';
import { announceAccountChange, onAccountChange } from '@/lib/accounts';
import { apiFetch, withAuthLock } from '@/lib/api-fetch';
import { t } from '@/lib/i18n';
import { AddAccountDialog } from './add-account-dialog';

function AccountIcon({ kind }: { kind: 'switch' | 'add' | 'remove' }) {
  return (
    <svg className="account-action-icon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {kind === 'switch' && <><path d="M4 8h15l-3-3m3 3-3 3" /><path d="M20 16H5l3 3m-3-3 3-3" /></>}
      {kind === 'add' && <><circle cx="9" cy="8" r="3" /><path d="M3 20v-2a6 6 0 0 1 12 0v2m4-11v6m-3-3h6" /></>}
      {kind === 'remove' && <><path d="M5 7h14M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v5m4-5v5" /></>}
    </svg>
  );
}

/** Switching between two student accounts on this browser, for example two children of one parent. */
export function AccountSwitcher({ apiBaseUrl }: Readonly<{ apiBaseUrl: string }>) {
  const [accounts, setAccounts] = useState<AccountsResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [adding, setAdding] = useState(false);

  const load = () => apiFetch(`${apiBaseUrl}/v1/auth/accounts`)
    .then(async (response) => { if (response.ok) setAccounts(await response.json() as AccountsResponse); })
    .catch(() => undefined);

  useEffect(() => { void load(); }, [apiBaseUrl]);
  // Another tab switched: this page still shows the previous student.
  useEffect(() => onAccountChange(() => window.location.assign('/dashboard')), []);

  async function switchAccount() {
    setBusy(true);
    setMessage('');
    try {
      const response = await withAuthLock(() => fetch(`${apiBaseUrl}/v1/auth/accounts/switch`, { method: 'POST', credentials: 'include' }));
      if (response.ok) {
        announceAccountChange();
        window.location.assign('/onboarding');
        return;
      }
      const error = await response.json().catch(() => null) as ApiError | null;
      setMessage(t(error?.error?.message ?? 'The service is temporarily unavailable. Please try again.'));
      await load();
    } catch {
      setMessage(t('The service is temporarily unavailable. Please try again.'));
    }
    setBusy(false);
  }

  async function removeAccount() {
    setBusy(true);
    setMessage('');
    try { await apiFetch(`${apiBaseUrl}/v1/auth/accounts`, { method: 'DELETE' }); await load(); } catch {
      setMessage(t('The service is temporarily unavailable. Please try again.'));
    }
    setBusy(false);
  }

  if (!accounts) return null;
  const { other } = accounts;
  return (
    <div className="account-switcher">
      {other ? <>
        <button type="button" className="account-switch" disabled={busy} onClick={() => void switchAccount()}>
          <AccountIcon kind="switch" />
          <span className="account-action-text"><span>{t('Switch account')}</span><strong>{other.displayName ?? other.email}</strong></span>
        </button>
        <button type="button" className="account-link" disabled={busy} onClick={() => void removeAccount()}><AccountIcon kind="remove" />{t('Remove this account')}</button>
      </> : <button type="button" className="account-link" disabled={busy} onClick={() => setAdding(true)}><AccountIcon kind="add" />{t('Add another account')}</button>}
      {adding && <AddAccountDialog apiBaseUrl={apiBaseUrl} onClose={() => setAdding(false)} />}
      {message && <p className="signup-feedback form-error" role="alert">{message}</p>}
    </div>
  );
}
