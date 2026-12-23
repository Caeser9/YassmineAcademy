'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { GoogleConnectionStatus, GoogleMeetCreationMode } from '@yassmine/shared';
import { lazyText, t } from '@/lib/i18n';

const results: Record<string, { kind: 'success' | 'error' | 'warning'; text: string }> = lazyText({
  connected: { kind: 'success', text: 'Google account connected. A Google Meet will now be created automatically 5 minutes before each session.' },
  failed: { kind: 'error', text: 'The Google account could not be connected. Try again and accept the calendar permission.' },
  cancelled: { kind: 'warning', text: 'Google connection cancelled.' },
});

/** Connects the teacher's Google account so each session gets its own Google Meet automatically. */
export function GoogleConnectionCard({ apiBaseUrl }: { apiBaseUrl: string }) {
  const [status, setStatus] = useState<GoogleConnectionStatus | null>(null);
  const [result, setResult] = useState<(typeof results)[string] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void apiFetch(`${apiBaseUrl}/v1/teacher/google`).then(async (response) => response.ok ? setStatus(await response.json() as GoogleConnectionStatus) : undefined).catch(() => undefined);
    const outcome = new URLSearchParams(window.location.search).get('google');
    if (outcome && results[outcome]) {
      setResult(results[outcome]!);
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, [apiBaseUrl]);

  async function disconnect() {
    if (!window.confirm(t('Disconnect the Google account? New sessions will no longer get a Google Meet automatically.'))) return;
    setBusy(true);
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/teacher/google`, { method: 'DELETE' });
      if (response.ok) { setStatus(await response.json() as GoogleConnectionStatus); setResult({ kind: 'warning', text: t('Google account disconnected.') }); }
    } finally { setBusy(false); }
  }

  async function chooseMode(creationMode: GoogleMeetCreationMode) {
    if (!status || creationMode === status.creationMode) return;
    setBusy(true);
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/teacher/google/mode`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ creationMode }) });
      if (response.ok) {
        setStatus(await response.json() as GoogleConnectionStatus);
        setResult({ kind: 'success', text: creationMode === 'manual' ? t('Manual mode: each Google Meet is created when you click “Start lesson”.') : t('Automatic mode: each Google Meet is created 5 minutes before the session.') });
      } else setResult({ kind: 'error', text: t('The setting could not be saved. Try again.') });
    } finally { setBusy(false); }
  }

  if (!status) return null;
  const manual = status.creationMode === 'manual';
  return <section className={`google-card${status.connected ? ' google-card-connected' : ''}`} aria-labelledby="google-card-title">
    <div className="google-card-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="28" height="28"><rect x="2" y="6" width="13" height="12" rx="2.5" fill="currentColor" /><path d="M16 10.2 21.2 7v10L16 13.8z" fill="currentColor" /></svg>
    </div>
    <div className="google-card-text">
      <p className="dashboard-card-label">{t('Google Meet')}</p>
      <h2 id="google-card-title">{status.connected ? (manual ? t('Meeting links on “Start lesson”') : t('Automatic meeting links are on')) : t('Create Google Meet links automatically')}</h2>
      {status.connected
        ? <>
            <p>{t('Connected as')} <strong>{status.email ?? t('your Google account')}</strong>{t('. Each session gets its own Google Meet in your Google Calendar.')}</p>
            <fieldset className="google-mode" disabled={busy}>
              <legend>{t('When is the Google Meet created?')}</legend>
              <label className={`google-mode-option${!manual ? ' google-mode-option-active' : ''}`}>
                <input type="radio" name="google-mode" checked={!manual} onChange={() => void chooseMode('automatic')} />
                <span><strong>{t('Automatically, 5 minutes before')}</strong>{t('Students can join on their own, even before you arrive.')}</span>
              </label>
              <label className={`google-mode-option${manual ? ' google-mode-option-active' : ''}`}>
                <input type="radio" name="google-mode" checked={manual} onChange={() => void chooseMode('manual')} />
                <span><strong>{t('When I click “Start lesson”')}</strong>{t('Nothing is created until you start. Students see “Waiting for your teacher” until then.')}</span>
              </label>
            </fieldset>
          </>
        : status.configured
          ? <p>{t('Connect your Google account once: the platform will then create the Google Meet of every session 5 minutes before it starts, and the students’ “Join lesson” button turns green at that moment.')}</p>
          : <p>{t('Google sign-in is not set up on the server yet (Google Cloud credentials missing). Until then, add a fixed meeting link in each class’s settings.')}</p>}
      {status.lastError ? <p className="class-notice class-notice-error">{t('Last Google error: {lastError}', { lastError: status.lastError })}</p> : null}
      {result ? <p className={`class-notice class-notice-${result.kind}`} role="status">{result.text}</p> : null}
    </div>
    <div className="google-card-actions">
      {status.connected
        ? <>
            <a className="text-button" href={`${apiBaseUrl}/v1/teacher/google/connect`}>{t('Reconnect')}</a>
            <button className="link-button danger" type="button" disabled={busy} onClick={() => void disconnect()}>{t('Disconnect')}</button>
          </>
        : status.configured ? <a className="register-button compact" href={`${apiBaseUrl}/v1/teacher/google/connect`}>{t('Connect Google account')}</a> : null}
    </div>
  </section>;
}
