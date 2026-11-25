'use client';

import Image from 'next/image';
import { FormEvent, useRef, useState } from 'react';
import { loginSchema, type ApiError, type LoginResponse } from '@yassmine/shared';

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

  function signedIn(result: LoginResponse | null) {
    if (!result || result.mfaRequired) return;
    setSuccessMessage(result.message);
    const destination = result.user.role === 'teacher'
      ? (result.mfaEnrollmentRequired ? '/teacher/security' : '/teacher/dashboard')
      : result.user.role === 'guardian' ? '/guardian/dashboard' : '/onboarding';
    window.setTimeout(() => window.location.assign(destination), 300);
  }

  async function submitMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submissionInProgress.current) return;
    const value = mfaCode.trim();
    if (useRecoveryCode ? value.length < 12 : !/^\d{6}$/.test(value)) {
      setMessage(useRecoveryCode ? 'Enter one of your recovery codes.' : 'Enter the 6-digit code from your authenticator app.');
      return;
    }
    setMessage('');
    submissionInProgress.current = true;
    setIsSubmitting(true);
    try {
      const response = await fetch(`${apiBaseUrl}/v1/auth/login/mfa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(useRecoveryCode ? { recoveryCode: value } : { code: value }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setMfaCode('');
        setMessage((payload as ApiError | null)?.error?.message ?? 'We could not verify this code. Please try again.');
        return;
      }
      setMfaCode('');
      signedIn(payload as LoginResponse);
    } catch {
      setMessage('The service is temporarily unavailable. Please try again.');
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
        if (key && !next[key]) next[key] = issue.message;
      }
      setErrors(next);
      setMessage('Please correct the highlighted fields and try again.');
      return;
    }

    setErrors({});
    submissionInProgress.current = true;
    setIsSubmitting(true);
    try {
      const response = await fetch(`${apiBaseUrl}/v1/auth/login`, {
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
        setMessage(apiError?.error?.message ?? 'We could not sign you in. Please try again.');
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
      setMessage('The service is temporarily unavailable. Please try again.');
    } finally {
      submissionInProgress.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <main className="login-page">
      <header className="signup-header">
        <a className="brand" href="/" aria-label="YasmineAcademy home">
          <Image src="/images/yassmine-academy-logo.png" alt="YasmineAcademy" width={700} height={135} priority />
        </a>
      </header>
      <section className="login-layout" aria-labelledby="login-title">
        <div className="login-card">
          <p className="home-eyebrow">Welcome back</p>
          <h1 id="login-title">Sign in to your account</h1>
          <p className="login-intro">Continue your English learning journey.</p>
          {successMessage ? (
            <div className="login-success" role="status">
              <p className="signup-feedback success-message">{successMessage}</p>
              <a className="verification-button" href="/">Continue to YasmineAcademy</a>
            </div>
          ) : mfaStep ? (
            <form className="login-form" onSubmit={submitMfa} noValidate>
              <div className="form-field">
                <label htmlFor="login-mfa-code">{useRecoveryCode ? 'Recovery code' : 'Authentication code'}</label>
                <input
                  id="login-mfa-code" name="code" required autoFocus
                  inputMode={useRecoveryCode ? 'text' : 'numeric'} autoComplete="one-time-code" maxLength={useRecoveryCode ? 20 : 6}
                  value={mfaCode} onChange={(event) => setMfaCode(event.target.value)}
                />
                <p className="login-intro">{useRecoveryCode ? 'Each recovery code works only once.' : 'Open your authenticator app and enter the current 6-digit code.'}</p>
              </div>
              {message && <p className="signup-feedback form-error" role="alert">{message}</p>}
              <button className="register-button" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Verifying…' : 'Verify'}</button>
              <p className="login-help">
                <button className="show-password" type="button" onClick={() => { setUseRecoveryCode((current) => !current); setMfaCode(''); setMessage(''); }}>
                  {useRecoveryCode ? 'Use the authenticator app instead' : 'Lost your phone? Use a recovery code'}
                </button>
              </p>
            </form>
          ) : (
            <form className="login-form" onSubmit={submit} noValidate>
              <div className="form-field">
                <label htmlFor="login-email">Email address</label>
                <input
                  id="login-email" name="email" type="email" autoComplete="email" required maxLength={254}
                  value={email} onChange={(event) => { setEmail(event.target.value); setErrors((current) => ({ ...current, email: undefined })); }}
                  aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'login-email-error' : undefined}
                />
                {errors.email && <p className="field-error" id="login-email-error">{errors.email}</p>}
              </div>
              <div className="form-field">
                <label htmlFor="login-password">Password</label>
                <div className="password-control">
                  <input
                    id="login-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required maxLength={128}
                    value={password} onChange={(event) => { setPassword(event.target.value); setErrors((current) => ({ ...current, password: undefined })); }}
                    aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? 'login-password-error' : undefined}
                  />
                  <button className="show-password" type="button" aria-pressed={showPassword} onClick={() => setShowPassword((current) => !current)}>
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                {errors.password && <p className="field-error" id="login-password-error">{errors.password}</p>}
              </div>
              {message && <p className="signup-feedback form-error" role="alert">{message}</p>}
              <button className="register-button" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Signing in…' : 'Sign in'}</button>
            </form>
          )}
          <p className="login-help"><a href="#password-reset">Forgot your password?</a></p>
          <p className="go-back">New to YasmineAcademy? <a href="/signup">Create an account</a>.</p>
        </div>
      </section>
    </main>
  );
}
