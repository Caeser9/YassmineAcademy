'use client';

import Image from 'next/image';
import { FormEvent, useEffect, useState } from 'react';
import type { ApiError, SessionResponse, TotpEnableResponse, TotpSetupResponse } from '@yassmine/shared';
import { apiFetch } from '@/lib/api-fetch';

type Stage = 'loading' | 'intro' | 'scan' | 'codes' | 'done';

export default function TeacherSecurityPage() {
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? '/api';
  const [stage, setStage] = useState<Stage>('loading');
  const [setup, setSetup] = useState<TotpSetupResponse | null>(null);
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    void apiFetch(`${apiBaseUrl}/v1/auth/session`)
      .then(async (response) => (response.ok ? await response.json() as SessionResponse : { authenticated: false }))
      .then((session) => {
        if (!session.authenticated) { window.location.replace('/login'); return; }
        if (session.user?.role !== 'teacher' && session.user?.role !== 'admin') { window.location.replace('/'); return; }
        setStage(session.mfaEnrollmentRequired ? 'intro' : 'done');
      })
      .catch(() => setMessage('The service is temporarily unavailable. Please try again.'));
  }, [apiBaseUrl]);

  async function startSetup() {
    setBusy(true); setMessage('');
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/auth/totp/setup`, { method: 'POST' });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) { setMessage((payload as ApiError | null)?.error?.message ?? 'Setup could not start. Please try again.'); return; }
      setSetup(payload as TotpSetupResponse);
      setStage('scan');
    } catch {
      setMessage('The service is temporarily unavailable. Please try again.');
    } finally { setBusy(false); }
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) { setMessage('Enter the 6-digit code from your authenticator app.'); return; }
    setBusy(true); setMessage('');
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/auth/totp/enable`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: code.trim() }),
      });
      const payload: unknown = await response.json().catch(() => null);
      setCode('');
      if (!response.ok) { setMessage((payload as ApiError | null)?.error?.message ?? 'This code is invalid. Please try again.'); return; }
      setRecoveryCodes((payload as TotpEnableResponse).recoveryCodes);
      setStage('codes');
    } catch {
      setMessage('The service is temporarily unavailable. Please try again.');
    } finally { setBusy(false); }
  }

  const groupedSecret = setup?.secret.match(/.{1,4}/g)?.join(' ') ?? '';

  return (
    <main className="login-page">
      <header className="signup-header">
        <a className="brand" href="/" aria-label="YasmineAcademy home">
          <Image src="/images/yassmine-academy-logo.png" alt="YasmineAcademy" width={700} height={135} priority />
        </a>
      </header>
      <section className="login-layout" aria-labelledby="security-title">
        <div className="login-card">
          <p className="home-eyebrow">Account security</p>
          <h1 id="security-title">Two-step verification</h1>

          {stage === 'loading' && <p className="login-intro" role="status">{message || 'Loading…'}</p>}

          {stage === 'intro' && <>
            <p className="login-intro">Your teacher account protects students&apos; personal data, so it needs a second step at sign-in: a 6-digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password…).</p>
            {message && <p className="signup-feedback form-error" role="alert">{message}</p>}
            <button className="register-button" type="button" disabled={busy} onClick={() => void startSetup()}>{busy ? 'Preparing…' : 'Set up two-step verification'}</button>
          </>}

          {stage === 'scan' && setup && <form className="login-form totp-setup" onSubmit={confirm} noValidate>
            <ol className="totp-steps">
              <li>
                <span className="totp-step-number" aria-hidden="true">1</span>
                <div>
                  <strong>Scan this QR code</strong>
                  <p>Open your authenticator app, tap <strong>+</strong> or <strong>Add account</strong>, then <strong>Scan a QR code</strong>.</p>
                  <img className="totp-qr" src={setup.qrCodeDataUrl} alt="QR code to add YasmineAcademy to your authenticator app" width={208} height={208} />
                  <details className="totp-manual">
                    <summary>Can&apos;t scan the code?</summary>
                    <p>Choose <strong>Enter a setup key</strong> in the app, select <strong>Time-based</strong>, and type:</p>
                    <code className="totp-key">{groupedSecret}</code>
                    <p>On the phone itself? <a href={setup.otpauthUri}>Open in your authenticator app</a>.</p>
                  </details>
                </div>
              </li>
              <li>
                <span className="totp-step-number" aria-hidden="true">2</span>
                <div className="form-field">
                  <label htmlFor="totp-code"><strong>Enter the 6-digit code</strong> shown in the app</label>
                  <input id="totp-code" className="totp-code-input" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required placeholder="123456"
                    value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
                </div>
              </li>
            </ol>
            {message && <p className="signup-feedback form-error" role="alert">{message}</p>}
            <button className="register-button" type="submit" disabled={busy || code.length !== 6}>{busy ? 'Verifying…' : 'Turn on two-step verification'}</button>
          </form>}

          {stage === 'codes' && <>
            <p className="signup-feedback success-message" role="status">Two-step verification is on.</p>
            <p className="login-intro">Save these recovery codes somewhere safe (printed or in a password manager). Each one lets you sign in once if you lose your phone. They will not be shown again.</p>
            <ul className="totp-recovery-codes">
              {recoveryCodes.map((recoveryCode) => <li key={recoveryCode}>{recoveryCode}</li>)}
            </ul>
            <div className="totp-recovery-actions">
              <button className="text-button" type="button" onClick={() => { void navigator.clipboard?.writeText(recoveryCodes.join('\n')).then(() => setCopied(true)); }}>{copied ? 'Copied ✓' : 'Copy codes'}</button>
              <a className="text-button" download="yasmineacademy-recovery-codes.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(`YasmineAcademy recovery codes\n\n${recoveryCodes.join('\n')}\n`)}`}>Download .txt</a>
            </div>
            <a className="register-button" href="/teacher/dashboard">I saved them — go to my dashboard</a>
          </>}

          {stage === 'done' && <>
            <p className="login-intro">Two-step verification is already enabled for this account.</p>
            <a className="verification-button" href="/teacher/dashboard">Go to my dashboard</a>
          </>}
        </div>
      </section>
    </main>
  );
}
