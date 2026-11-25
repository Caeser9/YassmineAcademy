'use client';

import { apiFetch } from '@/lib/api-fetch';

import Image from 'next/image';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { trialBookingSchema, type ApiError, type AvailabilityResponse, type AvailabilitySlot, type SessionResponse, type TrialBookingResponse } from '@yassmine/shared';

type BookingField = 'fullName' | 'email' | 'level' | 'goal' | 'startsAt';
type BookingValues = { fullName: string; email: string; level: string; goal: string; startsAt: string };

const levels = [
  ['unsure', 'I am not sure yet'],
  ['beginner', 'Beginner'],
  ['elementary', 'Elementary'],
  ['intermediate', 'Intermediate'],
  ['upper_intermediate', 'Upper-intermediate'],
  ['advanced', 'Advanced'],
] as const;

function localDay(date: string, timeZone: string) {
  return new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone }).format(new Date(date));
}

function localTime(date: string, timeZone: string) {
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(date));
}

export default function BookTrialPage() {
  const [availability, setAvailability] = useState<AvailabilityResponse | null>(null);
  const [values, setValues] = useState<BookingValues>({ fullName: '', email: '', level: 'unsure', goal: '', startsAt: '' });
  const [errors, setErrors] = useState<Partial<Record<BookingField, string>>>({});
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);
  const [sessionReady, setSessionReady] = useState(false);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const viewerTimeZone = useMemo(() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
  }, []);
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

  async function loadAvailability() {
    setLoading(true);
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/booking/availability?days=14`, { credentials: 'omit' });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'Available times could not be loaded.');
      setAvailability(payload as AvailabilityResponse);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Available times could not be loaded.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadAvailability(); }, []); // Availability is public and never contains student information.

  useEffect(() => {
    void apiFetch(`${apiBaseUrl}/v1/auth/session`, { credentials: 'include' })
      .then(async (response) => response.ok ? await response.json() as SessionResponse : { authenticated: false })
      .then((session) => {
        const email = session.authenticated ? session.user?.email ?? null : null;
        setAccountEmail(email);
        if (email) setValues((current) => ({ ...current, email }));
      })
      .catch(() => setAccountEmail(null))
      .finally(() => setSessionReady(true));
  }, []);

  const slotsByDay = useMemo(() => {
    const groups = new Map<string, AvailabilitySlot[]>();
    for (const slot of availability?.slots ?? []) {
      const label = localDay(slot.startsAt, viewerTimeZone);
      groups.set(label, [...(groups.get(label) ?? []), slot]);
    }
    return [...groups.entries()];
  }, [availability, viewerTimeZone]);

  function update(name: keyof BookingValues, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: undefined }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;
    setMessage('');
    const parsed = trialBookingSchema.safeParse(values);
    if (!parsed.success) {
      const next: Partial<Record<BookingField, string>> = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as BookingField | undefined;
        if (field && !next[field]) next[field] = issue.message;
      }
      setErrors(next);
      setMessage('Please complete the highlighted details and choose a time.');
      return;
    }
    setErrors({});
    setIsSubmitting(true);
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/booking/trial`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(parsed.data),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const apiError = payload as ApiError | null;
        if (apiError?.error?.fields) {
          const next: Partial<Record<BookingField, string>> = {};
          for (const [field, items] of Object.entries(apiError.error.fields)) if (items?.[0]) next[field as BookingField] = items[0];
          setErrors(next);
        }
        if (apiError?.error?.code === 'SLOT_UNAVAILABLE') {
          update('startsAt', '');
          void loadAvailability();
        }
        setMessage(apiError?.error?.message ?? 'Your trial lesson could not be booked. Please try again.');
        return;
      }
      const result = payload as TrialBookingResponse;
      setSuccess(result.message);
    } catch {
      setMessage('The booking service is temporarily unavailable. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="booking-page">
      <header className="signup-header">
        <a className="brand" href="/" aria-label="YasmineAcademy home"><Image src="/images/yassmine-academy-logo.png" alt="YasmineAcademy" width={700} height={135} priority /></a>
      </header>
      <section className="booking-layout" aria-labelledby="booking-title">
        <div className="booking-intro">
          <p className="home-eyebrow">Your first lesson</p>
          <h1 id="booking-title">Book your free trial lesson.</h1>
          <p>Choose a one-to-one, 60-minute lesson. Times below are shown in your time zone: <strong>{viewerTimeZone}</strong>.</p>
          <p className="booking-policy">Book at least 24 hours ahead. You can cancel from your confirmation email up to 12 hours before the lesson.</p>
        </div>
        {success ? (
          <div className="booking-success" role="status"><h2>Your lesson is confirmed</h2><p>{success}</p><p>A confirmation email includes your secure cancellation link.</p><a className="verification-button" href={accountEmail ? '/onboarding' : '/signup'}>{accountEmail ? 'Continue to your account' : 'Create your account'}</a></div>
        ) : (
          <form className="booking-form" onSubmit={submit} noValidate>
            <fieldset className="booking-slots" aria-describedby={errors.startsAt ? 'booking-slot-error' : undefined}>
              <legend>Choose a date and time</legend>
              {loading && <p role="status">Loading available times…</p>}
              {!loading && availability && slotsByDay.length === 0 && <p>No times are available in the next two weeks. Please check again soon.</p>}
              {!loading && slotsByDay.map(([day, slots]) => <div className="booking-day" key={day}><h2>{day}</h2><div className="booking-times">{slots.map((slot) => <button className="booking-time" type="button" key={slot.startsAt} aria-pressed={values.startsAt === slot.startsAt} onClick={() => update('startsAt', slot.startsAt)}>{localTime(slot.startsAt, viewerTimeZone)}</button>)}</div></div>)}
              {errors.startsAt && <p className="field-error" id="booking-slot-error">{errors.startsAt}</p>}
            </fieldset>
            <div className="form-field"><label htmlFor="booking-name">Full name</label><input id="booking-name" name="fullName" autoComplete="name" maxLength={120} value={values.fullName} onChange={(event) => update('fullName', event.target.value)} aria-invalid={Boolean(errors.fullName)} />{errors.fullName && <p className="field-error">{errors.fullName}</p>}</div>
            <div className="form-field"><label htmlFor="booking-email">Email address</label><input id="booking-email" name="email" type="email" autoComplete="email" maxLength={254} value={values.email} readOnly={Boolean(accountEmail)} onChange={(event) => update('email', event.target.value)} aria-invalid={Boolean(errors.email)} aria-describedby={accountEmail ? 'booking-account-email' : undefined} />{accountEmail && <p className="date-help" id="booking-account-email">This booking will be linked to your signed-in account.</p>}{errors.email && <p className="field-error">{errors.email}</p>}</div>
            <div className="form-field"><label htmlFor="booking-level">English level</label><select id="booking-level" name="level" value={values.level} onChange={(event) => update('level', event.target.value)}>{levels.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></div>
            <div className="form-field"><label htmlFor="booking-goal">What would you like to work on?</label><textarea id="booking-goal" name="goal" rows={4} maxLength={500} value={values.goal} onChange={(event) => update('goal', event.target.value)} aria-invalid={Boolean(errors.goal)} />{errors.goal && <p className="field-error">{errors.goal}</p>}</div>
            {message && <p className="signup-feedback form-error" role="alert">{message}</p>}
            <button className="register-button" type="submit" disabled={isSubmitting || loading || !sessionReady || !availability?.slots.length}>{isSubmitting ? 'Booking…' : 'Confirm free trial lesson'}</button>
            <p className="go-back"><a href="/">Go back</a></p>
          </form>
        )}
      </section>
    </main>
  );
}
