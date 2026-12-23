'use client';

import Image from 'next/image';
import { useState, type FormEvent } from 'react';
import { passwordResetRequestSchema, type ApiError } from '@yassmine/shared';
import { LanguageSwitch } from '@/app/components/language-switch';
import { publicFetch } from '@/lib/api-fetch';
import { t } from '@/lib/i18n';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const parsed = passwordResetRequestSchema.safeParse({ email });
    if (!parsed.success) { setError(t('Enter a valid email address.')); return; }
    setError('');
    setBusy(true);
    try {
      const response = await publicFetch(`${process.env.NEXT_PUBLIC_API_URL ?? '/api'}/v1/auth/password-reset/request`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit', body: JSON.stringify(parsed.data),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (response.status === 429) throw new Error(t('Too many attempts. Wait a minute and try again.'));
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('The service is temporarily unavailable. Please try again.'));
      setSent((payload as { message: string }).message);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('The service is temporarily unavailable. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  return <main className="login-page">
    <header className="signup-header"><a className="brand" href="/" aria-label={t('Yassmine Academy home')}><Image src="/images/yassmine-academy-logo.png" alt="Yassmine Academy" width={700} height={135} priority /></a><LanguageSwitch /></header>
    <section className="login-layout" aria-labelledby="forgot-title">
      <div className="login-card">
        <p className="home-eyebrow">{t('Your account')}</p>
        <h1 id="forgot-title">{t('Forgot your password?')}</h1>
        {sent ? <>
          <p className="signup-feedback success-message" role="status">{sent}</p>
          <p className="login-intro">{t('The link works once, for 1 hour. If you see nothing, check your spam folder and the address you typed.')}</p>
          <p className="login-help"><button className="show-password" type="button" onClick={() => setSent('')}>{t('Try another address')}</button></p>
        </> : <>
          <p className="login-intro">{t('Enter the email address of the account. We will send a link to choose a new password.')}</p>
          <form className="login-form" onSubmit={(event) => void submit(event)} noValidate>
            <div className="form-field">
              <label htmlFor="forgot-email">{t('Email address')}</label>
              <input id="forgot-email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => { setEmail(event.target.value); setError(''); }} aria-invalid={Boolean(error)} aria-describedby={error ? 'forgot-error' : undefined} />
            </div>
            {error ? <p className="signup-feedback form-error" id="forgot-error" role="alert">{error}</p> : null}
            <button className="register-button" type="submit" disabled={busy}>{busy ? t('Sending…') : t('Send the link')}</button>
          </form>
        </>}
        <p className="go-back"><a href="/login">{t('Back to sign in')}</a></p>
      </div>
    </section>
  </main>;
}
