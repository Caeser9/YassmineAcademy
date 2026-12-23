'use client';

import Image from 'next/image';
import { FormEvent, useEffect, useState } from 'react';
import type { ApiError, SessionResponse, TotpEnableResponse, TotpSetupResponse } from '@yassmine/shared';
import { apiFetch } from '@/lib/api-fetch';
import { LanguageSwitch } from '@/app/components/language-switch';
import { t } from '@/lib/i18n';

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
      .catch(() => setMessage(t('The service is temporarily unavailable. Please try again.')));
  }, [apiBaseUrl]);

  async function startSetup() {
    setBusy(true); setMessage('');
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/auth/totp/setup`, { method: 'POST' });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) { setMessage((payload as ApiError | null)?.error?.message ?? t('Setup could not start. Please try again.')); return; }
      setSetup(payload as TotpSetupResponse);
      setStage('scan');
    } catch {
      setMessage(t('The service is temporarily unavailable. Please try again.'));
    } finally { setBusy(false); }
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) { setMessage(t('Enter the 6-digit code from your authenticator app.')); return; }
    setBusy(true); setMessage('');
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/auth/totp/enable`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: code.trim() }),
      });
      const payload: unknown = await response.json().catch(() => null);
      setCode('');
      if (!response.ok) { setMessage((payload as ApiError | null)?.error?.message ?? t('This code is invalid. Please try again.')); return; }
      setRecoveryCodes((payload as TotpEnableResponse).recoveryCodes);
      setStage('codes');
    } catch {
      setMessage(t('The service is temporarily unavailable. Please try again.'));
    } finally { setBusy(false); }
  }

  const groupedSecret = setup?.secret.match(/.{1,4}/g)?.join(' ') ?? '';

  return (
    <main className="login-page">
      <header className="signup-header">
        <a className="brand" href="/" aria-label={t('Yassmine Academy home')}>
          <Image src="/images/logo-yassmine-academy.png" alt="Yassmine Academy" width={700} height={135} priority />
        </a><LanguageSwitch />
      </header>
      <section className="login-layout" aria-labelledby="security-title">
        <div className="login-card">
          <p className="home-eyebrow">{t('Account security')}</p>
          <h1 id="security-title">{t('Two-step verification')}</h1>

          {stage === 'loading' && <p className="login-intro" role="status">{message || t('Loading…')}</p>}

          {stage === 'intro' && <>
            <p className="login-intro">{t('Your teacher account protects students’ personal data, so it needs a second step at sign-in: a 6-digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password…).')}</p>
            {message && <p className="signup-feedback form-error" role="alert">{message}</p>}
            <button className="register-button" type="button" disabled={busy} onClick={() => void startSetup()}>{busy ? t('Preparing…') : t('Set up two-step verification')}</button>
          </>}

          {stage === 'scan' && setup && <form className="login-form totp-setup" onSubmit={confirm} noValidate>
            <ol className="totp-steps">
              <li>
                <span className="totp-step-number" aria-hidden="true">1</span>
                <div>
                  <strong>{t('Scan this QR code')}</strong>
                  <p>{t('Open your authenticator app, tap')} <strong>+</strong> {t('or')} <strong>{t('Add account')}</strong>{t(', then')} <strong>{t('Scan a QR code')}</strong>.</p>
                  <img className="totp-qr" src={setup.qrCodeDataUrl} alt={t('QR code to add Yassmine Academy to your authenticator app')} width={208} height={208} />
                  <details className="totp-manual">
                    <summary>{t('Can’t scan the code?')}</summary>
                    <p>{t('Choose')} <strong>{t('Enter a setup key')}</strong> {t('in the app, select')} <strong>{t('Time-based')}</strong>{t(', and type:')}</p>
                    <code className="totp-key">{groupedSecret}</code>
                    <p>{t('On the phone itself?')} <a href={setup.otpauthUri}>{t('Open in your authenticator app')}</a>.</p>
                  </details>
                </div>
              </li>
              <li>
                <span className="totp-step-number" aria-hidden="true">2</span>
                <div className="form-field">
                  <label htmlFor="totp-code"><strong>{t('Enter the 6-digit code')}</strong> {t('shown in the app')}</label>
                  <input id="totp-code" className="totp-code-input" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required placeholder="123456"
                    value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
                </div>
              </li>
            </ol>
            {message && <p className="signup-feedback form-error" role="alert">{message}</p>}
            <button className="register-button" type="submit" disabled={busy || code.length !== 6}>{busy ? t('Verifying…') : t('Turn on two-step verification')}</button>
          </form>}

          {stage === 'codes' && <>
            <p className="signup-feedback success-message" role="status">{t('Two-step verification is on.')}</p>
            <p className="login-intro">{t('Save these recovery codes somewhere safe (printed or in a password manager). Each one lets you sign in once if you lose your phone. They will not be shown again.')}</p>
            <ul className="totp-recovery-codes">
              {recoveryCodes.map((recoveryCode) => <li key={recoveryCode}>{recoveryCode}</li>)}
            </ul>
            <div className="totp-recovery-actions">
              <button className="text-button" type="button" onClick={() => { void navigator.clipboard?.writeText(recoveryCodes.join('\n')).then(() => setCopied(true)); }}>{copied ? t('Copied ✓') : t('Copy codes')}</button>
              <a className="text-button" download="yassmine-academy-recovery-codes.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(`Yassmine Academy recovery codes\n\n${recoveryCodes.join('\n')}\n`)}`}>{t('Download .txt')}</a>
            </div>
            <a className="register-button" href="/teacher/dashboard">{t('I saved them — go to my dashboard')}</a>
          </>}

          {stage === 'done' && <>
            <p className="login-intro">{t('Two-step verification is already enabled for this account.')}</p>
            <a className="verification-button" href="/teacher/dashboard">{t('Go to my dashboard')}</a>
          </>}
        </div>
      </section>
    </main>
  );
}
