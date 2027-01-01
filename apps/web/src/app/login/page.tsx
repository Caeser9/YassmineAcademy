'use client';

import Image from 'next/image';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { loginSchema, type ApiError, type LoginResponse } from '@yassmine/shared';
import { LanguageSwitch } from '@/app/components/language-switch';
import { announceAccountChange } from '@/lib/accounts';
import { apiFetch, publicFetch, withAuthLock } from '@/lib/api-fetch';
import { t } from '@/lib/i18n';

type LoginField = 'email' | 'password';

export default function LoginPage() {
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Partial<Record<LoginField, string>>>({});
  const [message, setMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submissionInProgress = useRef(false);
  const [mfaStep, setMfaStep] = useState(false);
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [mfaCode, setMfaCode] = useState('');
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

  /** `/login?add=1`: a signed-in student adds a second account, and keeps the first. */
  const [adding, setAdding] = useState(false);
  useEffect(() => { setAdding(new URLSearchParams(window.location.search).has('add')); }, []);

  async function addAccount(credentials: { email: string; password: string }) {
    // Renews the session of the account in use first, if it has expired.
    await apiFetch(`${apiBaseUrl}/v1/auth/accounts`);
    const response = await withAuthLock(() => publicFetch(`${apiBaseUrl}/v1/auth/accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(credentials),
    }));
    if (!response.ok) {
      const error = await response.json().catch(() => null) as ApiError | null;
      setMessage(error?.error?.message ?? t('We could not sign you in. Please try again.'));
      return;
    }
    setPassword('');
    announceAccountChange();
    window.location.assign('/onboarding');
  }

  function signedIn(result: LoginResponse | null) {
    if (!result || result.mfaRequired) return;
    setSuccessMessage(result.message);
    const destination = result.user.role === 'teacher'
      ? (result.mfaEnrollmentRequired ? '/teacher/security' : '/teacher/dashboard')
      : '/onboarding';
    window.setTimeout(() => window.location.assign(destination), 300);
  }

  async function submitMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submissionInProgress.current) return;
    const value = mfaCode.trim();
    if (useRecoveryCode ? value.length < 12 : !/^\d{6}$/.test(value)) {
      setMessage(useRecoveryCode ? t('Enter one of your recovery codes.') : t('Enter the 6-digit code from your authenticator app.'));
      return;
    }
    setMessage('');
    submissionInProgress.current = true;
    setIsSubmitting(true);
    try {
      const response = await publicFetch(`${apiBaseUrl}/v1/auth/login/mfa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(useRecoveryCode ? { recoveryCode: value } : { code: value }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setMfaCode('');
        setMessage((payload as ApiError | null)?.error?.message ?? t('We could not verify this code. Please try again.'));
        return;
      }
      setMfaCode('');
      signedIn(payload as LoginResponse);
    } catch {
      setMessage(t('The service is temporarily unavailable. Please try again.'));
    } finally {
      submissionInProgress.current = false;
      setIsSubmitting(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submissionInProgress.current) return;
    setMessage('');
    setSuccessMessage('');

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const next: Partial<Record<LoginField, string>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as LoginField | undefined;
        if (key && !next[key]) next[key] = t(issue.message);
      }
      setErrors(next);
      setMessage(t('Please correct the highlighted fields and try again.'));
      return;
    }

    setErrors({});
    submissionInProgress.current = true;
    setIsSubmitting(true);
    try {
      if (adding) {
        await addAccount(parsed.data);
        return;
      }
      const response = await publicFetch(`${apiBaseUrl}/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(parsed.data),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const apiError = payload as ApiError | null;
        if (apiError?.error?.fields) {
          const next: Partial<Record<LoginField, string>> = {};
          for (const [key, messages] of Object.entries(apiError.error.fields)) {
            if (messages?.[0]) next[key as LoginField] = messages[0];
          }
          setErrors(next);
        }
        setMessage(apiError?.error?.message ?? t('We could not sign you in. Please try again.'));
        return;
      }
      const result = payload as LoginResponse | null;
      setPassword('');
      if (result?.mfaRequired) {
        setMfaStep(true);
        return;
      }
      signedIn(result);
    } catch {
      setMessage(t('The service is temporarily unavailable. Please try again.'));
    } finally {
      submissionInProgress.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <main className="login-page">
      <header className="signup-header">
        <a className="brand" href="/" aria-label={t('Yassmine Academy home')}>
          <Image src="/images/logo-yassmine-academy.png" alt="Yassmine Academy" width={700} height={135} priority />
        </a><LanguageSwitch />
      </header>
      <section className="login-layout" aria-labelledby="login-title">
        <div className="login-card">
          <p className="home-eyebrow">{adding ? t('Add another account') : t('Welcome back')}</p>
          <h1 id="login-title">{t('Sign in to your account')}</h1>
          <p className="login-intro">{adding ? t('Sign in with the second student account. You will stay signed in to the first one.') : mfaStep || successMessage ? t('Continue your English learning journey.') : t('First time here? Confirm your address first, with the link received by email.')}</p>
          {successMessage ? (
            <div className="login-success" role="status">
              <p className="signup-feedback success-message">{successMessage}</p>
              <a className="verification-button" href="/">{t('Continue to Yassmine Academy')}</a>
            </div>
          ) : mfaStep ? (
            <form className="login-form" onSubmit={submitMfa} noValidate>
              <div className="form-field">
                <label htmlFor="login-mfa-code">{useRecoveryCode ? t('Recovery code') : t('Authentication code')}</label>
                <input
                  id="login-mfa-code" name="code" required autoFocus
                  inputMode={useRecoveryCode ? 'text' : 'numeric'} autoComplete="one-time-code" maxLength={useRecoveryCode ? 20 : 6}
                  value={mfaCode} onChange={(event) => setMfaCode(event.target.value)}
                />
                <p className="login-intro">{useRecoveryCode ? t('Each recovery code works only once.') : t('Open your authenticator app and enter the current 6-digit code.')}</p>
              </div>
              {message && <p className="signup-feedback form-error" role="alert">{message}</p>}
              <button className="register-button" type="submit" disabled={isSubmitting}>{isSubmitting ? t('Verifying…') : t('Verify')}</button>
              <p className="login-help">
                <button className="show-password" type="button" onClick={() => { setUseRecoveryCode((current) => !current); setMfaCode(''); setMessage(''); }}>
                  {useRecoveryCode ? t('Use the authenticator app instead') : t('Lost your phone? Use a recovery code')}
                </button>
              </p>
            </form>
          ) : (
            <form className="login-form" onSubmit={submit} noValidate>
              <div className="form-field">
                <label htmlFor="login-email">{t('Email address')}</label>
                <input
                  id="login-email" name="email" type="email" autoComplete="email" required maxLength={254}
                  value={email} onChange={(event) => { setEmail(event.target.value); setErrors((current) => ({ ...current, email: undefined })); }}
                  aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'login-email-error' : undefined}
                />
                {errors.email && <p className="field-error" id="login-email-error">{errors.email}</p>}
              </div>
              <div className="form-field">
                <label htmlFor="login-password">{t('Password')}</label>
                <div className="password-control">
                  <input
                    id="login-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required maxLength={128}
                    value={password} onChange={(event) => { setPassword(event.target.value); setErrors((current) => ({ ...current, password: undefined })); }}
                    aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? 'login-password-error' : undefined}
                  />
                  <button className="show-password" type="button" aria-pressed={showPassword} onClick={() => setShowPassword((current) => !current)}>
                    {showPassword ? t('Hide') : t('Show')}
                  </button>
                </div>
                {errors.password && <p className="field-error" id="login-password-error">{errors.password}</p>}
              </div>
              {message && <p className="signup-feedback form-error" role="alert">{message}</p>}
              <button className="register-button" type="submit" disabled={isSubmitting}>{isSubmitting ? t('Signing in…') : t('Sign in')}</button>
            </form>
          )}
          {adding && <p className="login-help"><a href="/dashboard">{t('Cancel')}</a></p>}
          <p className="login-help"><a href="/forgot-password">{t('Forgot your password?')}</a></p>
          <p className="go-back">{t('New to Yassmine Academy?')} <a href="/signup">{t('Create an account')}</a>.</p>
        </div>
      </section>
    </main>
  );
}
