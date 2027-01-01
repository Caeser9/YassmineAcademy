'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { loginSchema, type ApiError } from '@yassmine/shared';
import { announceAccountChange } from '@/lib/accounts';
import { apiFetch, publicFetch, withAuthLock } from '@/lib/api-fetch';
import { t } from '@/lib/i18n';

type Field = 'email' | 'password';

/** Signing in with the second student account, over the dashboard. The first one stays signed in. */
export function AddAccountDialog({ apiBaseUrl, onClose }: Readonly<{ apiBaseUrl: string; onClose: () => void }>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const submissionInProgress = useRef(false);
  const [mounted, setMounted] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => { setMounted(true); }, []);
  useEffect(() => {
    if (mounted && !dialog.current?.open) dialog.current?.showModal();
  }, [mounted]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submissionInProgress.current) return;
    setMessage('');
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const next: Partial<Record<Field, string>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as Field | undefined;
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
      // Renew the session in use first, if its access token has expired.
      await apiFetch(`${apiBaseUrl}/v1/auth/accounts`);
      const response = await withAuthLock(() => publicFetch(`${apiBaseUrl}/v1/auth/accounts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(parsed.data),
      }));
      if (response.ok) {
        announceAccountChange();
        window.location.assign('/onboarding');
        return;
      }
      const error = await response.json().catch(() => null) as ApiError | null;
      setMessage(error?.error?.message ?? t('We could not sign you in. Please try again.'));
    } catch {
      setMessage(t('The service is temporarily unavailable. Please try again.'));
    }
    submissionInProgress.current = false;
    setIsSubmitting(false);
  }

  if (!mounted) return null;
  return createPortal(
    <dialog ref={dialog} className="add-account-dialog" aria-labelledby="add-account-title" onClose={onClose} onCancel={(event) => { if (isSubmitting) event.preventDefault(); }}>
      <h2 id="add-account-title">{t('Add another account')}</h2>
      <p className="login-intro">{t('Sign in with the second student account. You will stay signed in to the first one.')}</p>
      <form className="login-form" onSubmit={submit} noValidate>
        <div className="form-field">
          <label htmlFor="add-account-email">{t('Email address')}</label>
          <input
            id="add-account-email" name="email" type="email" autoComplete="off" required maxLength={254} autoFocus
            value={email} onChange={(event) => { setEmail(event.target.value); setErrors((current) => ({ ...current, email: undefined })); }}
            aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'add-account-email-error' : undefined}
          />
          {errors.email && <p className="field-error" id="add-account-email-error">{errors.email}</p>}
        </div>
        <div className="form-field">
          <label htmlFor="add-account-password">{t('Password')}</label>
          <div className="password-control">
            <input
              id="add-account-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="off" required maxLength={128}
              value={password} onChange={(event) => { setPassword(event.target.value); setErrors((current) => ({ ...current, password: undefined })); }}
              aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? 'add-account-password-error' : undefined}
            />
            <button className="show-password" type="button" aria-pressed={showPassword} onClick={() => setShowPassword((current) => !current)}>
              {showPassword ? t('Hide') : t('Show')}
            </button>
          </div>
          {errors.password && <p className="field-error" id="add-account-password-error">{errors.password}</p>}
        </div>
        {message && <p className="signup-feedback form-error" role="alert">{message}</p>}
        <button className="register-button" type="submit" disabled={isSubmitting}>{isSubmitting ? t('Signing in…') : t('Sign in')}</button>
        <button className="account-dialog-cancel" type="button" disabled={isSubmitting} onClick={() => dialog.current?.close()}>{t('Cancel')}</button>
      </form>
    </dialog>,
    document.body,
  );
}
