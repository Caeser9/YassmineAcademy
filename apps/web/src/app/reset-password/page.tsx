'use client';

import Image from 'next/image';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { passwordResetSchema, type ApiError } from '@yassmine/shared';
import { LanguageSwitch } from '@/app/components/language-switch';
import { publicFetch } from '@/lib/api-fetch';
import { t, translateFields } from '@/lib/i18n';

export default function ResetPasswordPage() {
  // undefined: not read yet. null: the link has no token.
  const [token, setToken] = useState<string | null>();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState<{ password?: string; passwordConfirmation?: string }>({});
  const [message, setMessage] = useState('');
  const [state, setState] = useState<'form' | 'done' | 'expired'>('form');
  const [busy, setBusy] = useState(false);
  const read = useRef(false);

  // The token is in the part of the address that browsers never send, and is removed from it at once.
  useEffect(() => {
    if (read.current) return;
    read.current = true;
    setToken(new URLSearchParams(window.location.hash.slice(1)).get('token'));
    window.history.replaceState(null, '', window.location.pathname);
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setMessage('');
    const parsed = passwordResetSchema.safeParse({ token, password, passwordConfirmation: confirmation });
    if (!parsed.success) {
      const fields = translateFields(parsed.error.flatten().fieldErrors);
      if (fields.token) { setState('expired'); return; }
      setErrors({ password: fields.password?.[0], passwordConfirmation: fields.passwordConfirmation?.[0] });
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const response = await publicFetch(`${process.env.NEXT_PUBLIC_API_URL ?? '/api'}/v1/auth/password-reset`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit', body: JSON.stringify(parsed.data),
      });
      const payload = await response.json().catch(() => null) as ApiError | null;
      if (response.ok) { setPassword(''); setConfirmation(''); setState('done'); return; }
      if (payload?.error?.code === 'RESET_LINK_INVALID') { setState('expired'); return; }
      setMessage(response.status === 429 ? t('Too many attempts. Wait a minute and try again.') : payload?.error?.message ?? t('The service is temporarily unavailable. Please try again.'));
    } catch {
      setMessage(t('The service is temporarily unavailable. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  const field = (id: string, label: string, value: string, change: (value: string) => void, error?: string) => <div className="form-field">
    <label htmlFor={id}>{label}</label>
    <input id={id} type={show ? 'text' : 'password'} autoComplete="new-password" required minLength={12} maxLength={128} value={value} onChange={(event) => { change(event.target.value); setErrors({}); }} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} />
    {error ? <p className="field-error" id={`${id}-error`}>{error}</p> : null}
  </div>;

  return <main className="login-page">
    <header className="signup-header"><a className="brand" href="/" aria-label={t('Yassmine Academy home')}><Image src="/images/logo-yassmine-academy.png" alt="Yassmine Academy" width={700} height={135} priority /></a><LanguageSwitch /></header>
    <section className="login-layout" aria-labelledby="reset-title">
      <div className="login-card">
        <p className="home-eyebrow">{t('Your account')}</p>
        {state === 'done' ? <>
          <h1 id="reset-title">{t('Your password is changed')}</h1>
          <p className="signup-feedback success-message" role="status">{t('You can sign in with your new password. For your safety, every other device was signed out.')}</p>
          <a className="verification-button" href="/login">{t('Sign in')}</a>
        </> : state === 'expired' || token === null ? <>
          <h1 id="reset-title">{t('This link cannot be used')}</h1>
          <p className="signup-feedback form-error" role="alert">{t('The link has expired or was already used. Ask for a new one.')}</p>
          <a className="verification-button" href="/forgot-password">{t('Get a new link')}</a>
        </> : <>
          <h1 id="reset-title">{t('Choose a new password')}</h1>
          <p className="login-intro">{t('Use at least 12 characters. A few words together are easy to remember.')}</p>
          <form className="login-form" onSubmit={(event) => void submit(event)} noValidate>
            {field('new-password', t('New password'), password, setPassword, errors.password)}
            {field('new-password-confirmation', t('Confirm the new password'), confirmation, setConfirmation, errors.passwordConfirmation)}
            <p className="login-help"><button className="show-password" type="button" aria-pressed={show} onClick={() => setShow((current) => !current)}>{show ? t('Hide the passwords') : t('Show the passwords')}</button></p>
            {message ? <p className="signup-feedback form-error" role="alert">{message}</p> : null}
            <button className="register-button" type="submit" disabled={busy || !token}>{busy ? t('Saving…') : t('Change my password')}</button>
          </form>
        </>}
        <p className="go-back"><a href="/login">{t('Back to sign in')}</a></p>
      </div>
    </section>
  </main>;
}
