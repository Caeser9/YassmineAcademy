'use client';

import Image from 'next/image';
import { FormEvent, useEffect, useState } from 'react';
import { isMinor, signupSchema, supportedLocales, type ApiError, type SignupResponse } from '@yassmine/shared';
import { LanguageSwitch } from '@/app/components/language-switch';
import { publicFetch } from '@/lib/api-fetch';
import { currentLang, lazyText, t } from '@/lib/i18n';

const months = lazyText([
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]);

type FieldName = 'email' | 'password' | 'passwordConfirmation' | 'dateOfBirth' | 'parentName' | 'parentPhone' | 'parentConsent' | 'termsAccepted';
type SignupValues = {
  email: string;
  password: string;
  passwordConfirmation: string;
  birthMonth: string;
  birthDay: string;
  birthYear: string;
  parentName: string;
  parentPhone: string;
  parentConsent: boolean;
  termsAccepted: boolean;
  timeZone: string;
  locale: (typeof supportedLocales)[number];
};

const initialValues: SignupValues = {
  email: '', password: '', passwordConfirmation: '', birthMonth: '', birthDay: '', birthYear: '', parentName: '', parentPhone: '', parentConsent: false,
  termsAccepted: false, timeZone: 'UTC', locale: 'en',
};

export default function SignupPage() {
  const [values, setValues] = useState(initialValues);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [formError, setFormError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    try {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      setValues((current) => ({ ...current, timeZone, locale: currentLang() }));
    } catch {
      // The server-provided defaults remain valid when browser locale APIs are unavailable.
    }
  }, []);

  const dateOfBirth = [values.birthYear.padStart(4, '0'), values.birthMonth.padStart(2, '0'), values.birthDay.padStart(2, '0')].join('-');
  const minor = /^(19|20)\d{2}$/.test(values.birthYear) && Boolean(values.birthMonth) && /^\d{1,2}$/.test(values.birthDay) && isMinor(dateOfBirth);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;
    setFormError('');
    setSuccessMessage('');

    const parsed = signupSchema.safeParse({
      email: values.email,
      password: values.password,
      passwordConfirmation: values.passwordConfirmation,
      dateOfBirth,
      ...(minor ? { parentName: values.parentName, parentPhone: values.parentPhone, parentConsent: values.parentConsent } : {}),
      termsAccepted: values.termsAccepted,
      timeZone: values.timeZone,
      locale: values.locale,
    });
    if (!parsed.success) {
      const next: Partial<Record<FieldName, string>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as FieldName | undefined;
        if (key && !next[key]) next[key] = t(issue.message);
      }
      setErrors(next);
      setFormError(t('Please correct the highlighted fields and try again.'));
      return;
    }

    setErrors({});
    setIsSubmitting(true);
    try {
      const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
      const response = await publicFetch(`${apiBaseUrl}/v1/auth/signup`, {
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
        setFormError(apiError?.error?.message ?? t('We could not complete your request. Please try again.'));
        return;
      }

      const result = payload as SignupResponse | null;
      setSuccessMessage(result?.message ?? t('If this address can be registered, the next steps would be sent by email. Email delivery is not enabled yet.'));
    } catch {
      setFormError(t('The service is temporarily unavailable. Please try again.'));
    } finally {
      setIsSubmitting(false);
    }
  }

  function update(name: keyof SignupValues, value: string | boolean) {
    setValues((current) => ({ ...current, [name]: value }));
    const errorName = name.startsWith('birth') ? 'dateOfBirth' : name as FieldName;
    setErrors((current) => ({ ...current, [errorName]: undefined }));
  }

  return (
    <div className="signup-page">
      <header className="signup-header">
        <a className="brand" href="/" aria-label={t('Yassmine Academy home')}>
          <Image
            src="/images/yassmine-academy-logo.png"
            alt="Yassmine Academy"
            width={700}
            height={135}
            priority
          />
        </a><LanguageSwitch />
      </header>

      <main className="signup-layout">
        <section className="signup-form-panel" aria-labelledby="signup-title">
          <h1 id="signup-title">{t('Register for an account')}</h1>
          <p className="signup-intro">
            {t('You need an account to join our classes. If you already have an account you can')} <a href="/login">{t('sign in')}</a>{t('. Registering your child? Use your own email address and your child’s date of birth.')}
          </p>

          {successMessage ? (
            <>
              <p className="signup-feedback success-message" role="status">{successMessage}</p>
              <ol className="signup-next">
                <li>{t('Open the email from Yassmine Academy. Not there after a few minutes? Look in your spam folder.')}</li>
                <li>{t('Click the button in the email to confirm your address.')}</li>
                <li>{t('Sign in, then complete your profile and take the level test.')}</li>
              </ol>
              <p className="go-back">{t('Still no email? Ask for a new link with')} <a href="/forgot-password">{t('Forgot your password?')}</a></p>
            </>
          ) : (
            <form className="signup-form" onSubmit={submit} noValidate>
              <div className="form-field">
                <label htmlFor="email">{t('Email address')}</label>
                <input
                  id="email" name="email" type="email" autoComplete="email" required maxLength={254}
                  value={values.email} onChange={(event) => update('email', event.target.value)}
                  aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'email-hint email-error' : 'email-hint'}
                />
                <p className="field-hint" id="email-hint">{t('We will send a link to this address to confirm it. For a child, use the address of a parent.')}</p>
                {errors.email && <p className="field-error" id="email-error">{errors.email}</p>}
              </div>

              <div className="form-field">
                <label htmlFor="password">{t('Password')}</label>
                <div className="password-control">
                  <input
                    id="password" name="password" type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password" required minLength={12} maxLength={128}
                    value={values.password} onChange={(event) => update('password', event.target.value)}
                    aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? 'password-hint password-error' : 'password-hint'}
                  />
                  <button
                    className="show-password" type="button" aria-pressed={showPassword}
                    onClick={() => setShowPassword((current) => !current)}
                  >
                    {showPassword ? t('Hide') : t('Show')}
                  </button>
                </div>
                <p className="field-hint" id="password-hint">{t('Use at least 12 characters. A few words together are easy to remember.')}</p>
                {errors.password && <p className="field-error" id="password-error">{errors.password}</p>}
              </div>

              <div className="form-field">
                <label htmlFor="password-confirmation">{t('Confirm password')}</label>
                <input
                  id="password-confirmation" name="passwordConfirmation"
                  type={showPassword ? 'text' : 'password'} autoComplete="new-password" required
                  value={values.passwordConfirmation}
                  onChange={(event) => update('passwordConfirmation', event.target.value)}
                  aria-invalid={Boolean(errors.passwordConfirmation)}
                  aria-describedby={errors.passwordConfirmation ? 'password-confirmation-error' : undefined}
                />
                {errors.passwordConfirmation && <p className="field-error" id="password-confirmation-error">{errors.passwordConfirmation}</p>}
              </div>

              <fieldset className="form-field date-of-birth" aria-describedby={errors.dateOfBirth ? 'birth-date-error' : undefined}>
                <legend>{t('Date of birth')}</legend>
                <div className="date-fields">
                  <label className="visually-hidden" htmlFor="birth-month">{t('Month')}</label>
                  <select id="birth-month" name="birth-month" autoComplete="bday-month" required value={values.birthMonth} onChange={(event) => update('birthMonth', event.target.value)}>
                    <option value="">{t('Month')}</option>
                    {months.map((month, index) => <option value={String(index + 1)} key={month}>{month}</option>)}
                  </select>
                  <label className="visually-hidden" htmlFor="birth-day">{t('Day')}</label>
                  <input id="birth-day" name="birth-day" type="text" inputMode="numeric" autoComplete="bday-day" placeholder={t('Day')} required value={values.birthDay} onChange={(event) => update('birthDay', event.target.value)} />
                  <label className="visually-hidden" htmlFor="birth-year">{t('Year')}</label>
                  <input id="birth-year" name="birth-year" type="text" inputMode="numeric" autoComplete="bday-year" placeholder={t('Year')} required value={values.birthYear} onChange={(event) => update('birthYear', event.target.value)} />
                </div>
                <p className="date-help">{t('The date of birth of the student. Under 18, a parent must agree.')}</p>
                {errors.dateOfBirth && <p className="field-error" id="birth-date-error">{errors.dateOfBirth}</p>}
              </fieldset>

              {minor ? <>
                <p className="date-help" role="status">{t('This student is under 18. Tell us which parent the teacher can contact.')}</p>
                <div className="form-field">
                  <label htmlFor="parent-name">{t('Parent’s full name')}</label>
                  <input id="parent-name" name="parentName" autoComplete="off" required maxLength={120} value={values.parentName} onChange={(event) => update('parentName', event.target.value)} aria-invalid={Boolean(errors.parentName)} aria-describedby={errors.parentName ? 'parent-name-error' : undefined} />
                  {errors.parentName && <p className="field-error" id="parent-name-error">{errors.parentName}</p>}
                </div>
                <div className="form-field">
                  <label htmlFor="parent-phone">{t('Parent’s phone number')}</label>
                  <input id="parent-phone" name="parentPhone" type="tel" autoComplete="off" required maxLength={20} value={values.parentPhone} onChange={(event) => update('parentPhone', event.target.value)} aria-invalid={Boolean(errors.parentPhone)} aria-describedby={errors.parentPhone ? 'parent-phone-hint parent-phone-error' : 'parent-phone-hint'} />
                  <p className="field-hint" id="parent-phone-hint">{t('With the country code, for example +216 20 000 000.')}</p>
                  {errors.parentPhone && <p className="field-error" id="parent-phone-error">{errors.parentPhone}</p>}
                </div>
                <label className="terms-check" htmlFor="parent-consent">
                  <input id="parent-consent" name="parentConsent" type="checkbox" checked={values.parentConsent} onChange={(event) => update('parentConsent', event.target.checked)} aria-invalid={Boolean(errors.parentConsent)} aria-describedby={errors.parentConsent ? 'parent-consent-error' : undefined} />
                  <span>{t('I am the parent or legal guardian of this student. I agree to this account and to the use of their information as explained in the')} <a href="/privacy" target="_blank">{t('privacy page')}</a>.</span>
                </label>
                {errors.parentConsent && <p className="field-error terms-error" id="parent-consent-error">{errors.parentConsent}</p>}
              </> : null}

              <label className="terms-check" htmlFor="terms">
                <input id="terms" name="termsAccepted" type="checkbox" checked={values.termsAccepted} onChange={(event) => update('termsAccepted', event.target.checked)} aria-invalid={Boolean(errors.termsAccepted)} aria-describedby={errors.termsAccepted ? 'terms-error' : undefined} />
                <span>{t('I agree to the')} <a href="/terms" target="_blank">{t('terms of use')}</a> {t('and have read the')} <a href="/privacy" target="_blank">{t('privacy page')}</a>.</span>
              </label>
              {errors.termsAccepted && <p className="field-error terms-error" id="terms-error">{errors.termsAccepted}</p>}

              {formError && <p className="signup-feedback form-error" role="alert">{formError}</p>}
              <button className="register-button" type="submit" disabled={isSubmitting}>
                {isSubmitting ? t('Registering…') : t('Register for an account')}
              </button>
              <p className="go-back">{t('If you’re not ready, you can')} <a href="/">{t('go back')}</a>.</p>
            </form>
          )}
        </section>

        <aside className="signup-art" aria-label={t('Students learning together')}>
          <Image
            src="/images/students-composition.png"
            alt={t('Three students studying English together around a laptop')}
            width={1550}
            height={1360}
            priority
          />
        </aside>
      </main>
    </div>
  );
}
