'use client';

import Image from 'next/image';
import { FormEvent, useEffect, useState } from 'react';
import { guardianSignupSchema, supportedLocales, type ApiError, type SignupResponse } from '@yassmine/shared';

type FieldName = 'firstName' | 'lastName' | 'email' | 'password' | 'passwordConfirmation' | 'termsAccepted';
type FormValues = {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  passwordConfirmation: string;
  termsAccepted: boolean;
  timeZone: string;
  locale: (typeof supportedLocales)[number];
};

const initialValues: FormValues = {
  firstName: '', lastName: '', email: '', password: '', passwordConfirmation: '',
  termsAccepted: false, timeZone: 'UTC', locale: 'en',
};

export default function GuardianSignupPage() {
  const [values, setValues] = useState(initialValues);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [formError, setFormError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    try {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      const browserLocale = navigator.language.toLowerCase().startsWith('fr') ? 'fr' : 'en';
      setValues((current) => ({ ...current, timeZone, locale: browserLocale }));
    } catch {
      // The server-provided defaults remain valid when browser locale APIs are unavailable.
    }
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;
    setFormError('');
    setSuccessMessage('');

    const parsed = guardianSignupSchema.safeParse({
      firstName: values.firstName,
      lastName: values.lastName,
      email: values.email,
      password: values.password,
      passwordConfirmation: values.passwordConfirmation,
      termsAccepted: values.termsAccepted,
      timeZone: values.timeZone,
      locale: values.locale,
    });
    if (!parsed.success) {
      const next: Partial<Record<FieldName, string>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as FieldName | undefined;
        if (key && !next[key]) next[key] = issue.message;
      }
      setErrors(next);
      setFormError('Please correct the highlighted fields and try again.');
      return;
    }

    setErrors({});
    setIsSubmitting(true);
    try {
      const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
      const response = await fetch(`${apiBaseUrl}/v1/auth/signup-guardian`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        body: JSON.stringify(parsed.data),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const apiError = payload as ApiError | null;
        if (apiError?.error?.fields) {
          const next: Partial<Record<FieldName, string>> = {};
          for (const [key, messages] of Object.entries(apiError.error.fields)) {
            if (messages?.[0]) next[key as FieldName] = messages[0];
          }
          setErrors(next);
        }
        setFormError(apiError?.error?.message ?? 'We could not complete your request. Please try again.');
        return;
      }
      const result = payload as SignupResponse | null;
      setSuccessMessage(result?.message ?? 'Your guardian account is ready. Check your inbox to verify your email.');
    } catch {
      setFormError('The service is temporarily unavailable. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  function update(name: keyof FormValues, value: string | boolean) {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name as FieldName]: undefined }));
  }

  return (
    <div className="signup-page">
      <header className="signup-header">
        <a className="brand" href="/" aria-label="YasmineAcademy home">
          <Image src="/images/yassmine-academy-logo.png" alt="YasmineAcademy" width={700} height={135} priority />
        </a>
      </header>

      <main className="signup-layout">
        <section className="signup-form-panel" aria-labelledby="guardian-signup-title">
          <h1 id="guardian-signup-title">Create a guardian account</h1>
          <p className="signup-intro">
            For parents and legal guardians of students under 18. You can link a student aged 12–17 or manage the account of a child under 12.
            Students can <a href="/signup">create their own account</a>.
          </p>

          {successMessage ? (
            <p className="signup-feedback success-message" role="status">{successMessage}</p>
          ) : (
            <form className="signup-form" onSubmit={submit} noValidate>
              <div className="form-field">
                <label htmlFor="guardian-first-name">First name</label>
                <input id="guardian-first-name" name="firstName" autoComplete="given-name" required minLength={2} maxLength={80} value={values.firstName} onChange={(e) => update('firstName', e.target.value)} aria-invalid={Boolean(errors.firstName)} aria-describedby={errors.firstName ? 'first-name-error' : undefined} />
                {errors.firstName && <p className="field-error" id="first-name-error">{errors.firstName}</p>}
              </div>

              <div className="form-field">
                <label htmlFor="guardian-last-name">Last name</label>
                <input id="guardian-last-name" name="lastName" autoComplete="family-name" required minLength={2} maxLength={80} value={values.lastName} onChange={(e) => update('lastName', e.target.value)} aria-invalid={Boolean(errors.lastName)} aria-describedby={errors.lastName ? 'last-name-error' : undefined} />
                {errors.lastName && <p className="field-error" id="last-name-error">{errors.lastName}</p>}
              </div>

              <div className="form-field">
                <label htmlFor="guardian-email">Email address</label>
                <input id="guardian-email" name="email" type="email" autoComplete="email" required maxLength={254} value={values.email} onChange={(e) => update('email', e.target.value)} aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'guardian-email-error' : undefined} />
                {errors.email && <p className="field-error" id="guardian-email-error">{errors.email}</p>}
              </div>

              <div className="form-field">
                <label htmlFor="guardian-password">Password</label>
                <div className="password-control">
                  <input id="guardian-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" required minLength={12} maxLength={128} value={values.password} onChange={(e) => update('password', e.target.value)} aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? 'guardian-password-error' : undefined} />
                  <button className="show-password" type="button" aria-pressed={showPassword} onClick={() => setShowPassword((c) => !c)}>{showPassword ? 'Hide' : 'Show'}</button>
                </div>
                {errors.password && <p className="field-error" id="guardian-password-error">{errors.password}</p>}
              </div>

              <div className="form-field">
                <label htmlFor="guardian-password-confirmation">Confirm password</label>
                <input id="guardian-password-confirmation" name="passwordConfirmation" type={showPassword ? 'text' : 'password'} autoComplete="new-password" required value={values.passwordConfirmation} onChange={(e) => update('passwordConfirmation', e.target.value)} aria-invalid={Boolean(errors.passwordConfirmation)} aria-describedby={errors.passwordConfirmation ? 'guardian-password-confirmation-error' : undefined} />
                {errors.passwordConfirmation && <p className="field-error" id="guardian-password-confirmation-error">{errors.passwordConfirmation}</p>}
              </div>

              <label className="terms-check" htmlFor="guardian-terms">
                <input id="guardian-terms" name="termsAccepted" type="checkbox" checked={values.termsAccepted} onChange={(e) => update('termsAccepted', e.target.checked)} aria-invalid={Boolean(errors.termsAccepted)} aria-describedby={errors.termsAccepted ? 'guardian-terms-error' : undefined} />
                <span>I am a parent or legal guardian and I agree to the <a href="#terms-of-use">Terms of use</a>, including accepting them on behalf of any child I register.</span>
              </label>
              {errors.termsAccepted && <p className="field-error terms-error" id="guardian-terms-error">{errors.termsAccepted}</p>}

              {formError && <p className="signup-feedback form-error" role="alert">{formError}</p>}
              <button className="register-button" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Registering…' : 'Create guardian account'}</button>
              <p className="go-back">Already registered? <a href="/login">Sign in</a>.</p>
            </form>
          )}
        </section>

        <aside className="signup-art" aria-label="Parent and child learning together">
          <Image src="/images/students-composition.png" alt="Students studying English together" width={1550} height={1360} priority />
        </aside>
      </main>
    </div>
  );
}
