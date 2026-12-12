'use client';

import { apiFetch } from '@/lib/api-fetch';

import Image from 'next/image';
import { FormEvent, useEffect, useState } from 'react';
import { onboardingProfileSchema, type ApiError, type OnboardingProfileInput, type OnboardingStatusResponse, type UpdateStudentAvatarResponse } from '@yassmine/shared';
import { TrackFields, type TrackValue } from '../../components/track-fields';

type Field = keyof OnboardingProfileInput;
type FormValues = Omit<OnboardingProfileInput, 'track'> & TrackValue;

export default function OnboardingProfilePage() {
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
  const [values, setValues] = useState<FormValues>({ firstName: '', lastName: '', timeZone: 'UTC', locale: 'en', learningGoal: '' });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [avatarPath, setAvatarPath] = useState<string | null>(null);

  useEffect(() => {
    try { setValues((current) => ({ ...current, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', locale: navigator.language.startsWith('fr') ? 'fr' : 'en' })); } catch { /* Defaults remain valid. */ }
  }, []);

  function update(name: Field, value: string) { setValues((current) => ({ ...current, [name]: value })); setErrors((current) => ({ ...current, [name]: undefined })); }

  async function uploadPhoto(file: File | undefined) {
    if (!file || uploading) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) { setMessage('Choose a JPEG, PNG or WebP image smaller than 2 MB.'); return; }
    setUploading(true); setMessage('');
    try {
      const data = new FormData(); data.append('avatar', file);
      const response = await apiFetch(`${apiBaseUrl}/v1/dashboard/student/avatar`, { method: 'POST', credentials: 'include', body: data });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'Your photo could not be uploaded.');
      setAvatarPath((payload as UpdateStudentAvatarResponse).profile.avatarPath);
      setMessage('Your photo has been added.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Your photo could not be uploaded.'); } finally { setUploading(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (saving) return; setMessage('');
    const parsed = onboardingProfileSchema.safeParse(values);
    if (!parsed.success) { const next: Partial<Record<Field, string>> = {}; for (const issue of parsed.error.issues) { const field = issue.path[0] as Field | undefined; if (field && !next[field]) next[field] = issue.message; } setErrors(next); setMessage('Please complete the highlighted details.'); return; }
    setSaving(true);
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/onboarding/profile`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(parsed.data) });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'Your profile could not be saved.');
      window.location.assign((payload as OnboardingStatusResponse).nextPath);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Your profile could not be saved.'); } finally { setSaving(false); }
  }

  return <main className="onboarding-page"><header className="signup-header"><a className="brand" href="/" aria-label="YasmineAcademy home"><Image src="/images/yassmine-academy-logo.png" alt="YasmineAcademy" width={700} height={135} priority /></a></header><section className="onboarding-layout" aria-labelledby="profile-title"><p className="onboarding-step">Step 1 of 2</p><h1 id="profile-title">Tell us about yourself.</h1><p className="onboarding-intro">This helps your teacher understand your goals before your first lesson.</p><form className="onboarding-form" onSubmit={submit} noValidate><div className="onboarding-photo"><span>{avatarPath ? <img src={`${apiBaseUrl}${avatarPath}`} alt="Your profile" /> : 'Photo'}</span><div><p className="dashboard-upload-label">Add a profile photo <small>(optional)</small></p><input className="visually-hidden file-upload-input" id="onboarding-photo" type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} onChange={(event) => void uploadPhoto(event.target.files?.[0])} /><label className="file-upload-button" htmlFor="onboarding-photo">{uploading ? 'Uploading…' : avatarPath ? 'Change photo' : 'Choose a photo'}</label><p>JPEG, PNG or WebP, up to 2 MB.</p></div></div><div className="onboarding-grid"><div className="form-field"><label htmlFor="first-name">First name</label><input id="first-name" autoComplete="given-name" maxLength={80} value={values.firstName} onChange={(event) => update('firstName', event.target.value)} aria-invalid={Boolean(errors.firstName)} />{errors.firstName && <p className="field-error">{errors.firstName}</p>}</div><div className="form-field"><label htmlFor="last-name">Last name</label><input id="last-name" autoComplete="family-name" maxLength={80} value={values.lastName} onChange={(event) => update('lastName', event.target.value)} aria-invalid={Boolean(errors.lastName)} />{errors.lastName && <p className="field-error">{errors.lastName}</p>}</div><div className="form-field"><label htmlFor="time-zone">Time zone</label><input id="time-zone" maxLength={64} value={values.timeZone} onChange={(event) => update('timeZone', event.target.value)} aria-invalid={Boolean(errors.timeZone)} />{errors.timeZone && <p className="field-error">{errors.timeZone}</p>}</div><div className="form-field"><label htmlFor="locale">Preferred language</label><select id="locale" value={values.locale} onChange={(event) => update('locale', event.target.value)}><option value="en">English</option><option value="fr">Français</option></select></div></div><TrackFields idPrefix="onboarding" value={values} onChange={(next) => { setValues((current) => ({ ...current, ...next })); setErrors((current) => ({ ...current, track: undefined, schoolStage: undefined, preferredFormat: undefined, serviceIds: undefined })); }} errors={errors} /><div className="form-field"><label htmlFor="learning-goal">What do you want to achieve in English?</label><textarea id="learning-goal" rows={4} maxLength={500} value={values.learningGoal} onChange={(event) => update('learningGoal', event.target.value)} aria-invalid={Boolean(errors.learningGoal)} />{errors.learningGoal && <p className="field-error">{errors.learningGoal}</p>}</div>{message && <p className="signup-feedback form-error" role="status">{message}</p>}<button className="register-button" type="submit" disabled={saving || uploading}>{saving ? 'Saving…' : 'Continue to level test'}</button></form></section></main>;
}
