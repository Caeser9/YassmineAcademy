'use client';

import { apiFetch } from '@/lib/api-fetch';

import Image from 'next/image';
import { FormEvent, useEffect, useState } from 'react';
import { onboardingProfileSchema, type ApiError, type OnboardingProfileInput, type OnboardingStatusResponse, type UpdateStudentAvatarResponse } from '@yassmine/shared';
import { TrackFields, type TrackValue } from '../../components/track-fields';
import { OnboardingProgress } from '@/app/components/onboarding-progress';
import { LanguageSwitch } from '@/app/components/language-switch';
import { currentLang, t } from '@/lib/i18n';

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
    try { setValues((current) => ({ ...current, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', locale: currentLang() })); } catch { /* Defaults remain valid. */ }
  }, []);

  function update(name: Field, value: string) { setValues((current) => ({ ...current, [name]: value })); setErrors((current) => ({ ...current, [name]: undefined })); }

  async function uploadPhoto(file: File | undefined) {
    if (!file || uploading) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) { setMessage(t('Choose a JPEG, PNG or WebP image smaller than 2 MB.')); return; }
    setUploading(true); setMessage('');
    try {
      const data = new FormData(); data.append('avatar', file);
      const response = await apiFetch(`${apiBaseUrl}/v1/dashboard/student/avatar`, { method: 'POST', credentials: 'include', body: data });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('Your photo could not be uploaded.'));
      setAvatarPath((payload as UpdateStudentAvatarResponse).profile.avatarPath);
      setMessage(t('Your photo has been added.'));
    } catch (error) { setMessage(error instanceof Error ? error.message : t('Your photo could not be uploaded.')); } finally { setUploading(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (saving) return; setMessage('');
    const parsed = onboardingProfileSchema.safeParse(values);
    if (!parsed.success) { const next: Partial<Record<Field, string>> = {}; for (const issue of parsed.error.issues) { const field = issue.path[0] as Field | undefined; if (field && !next[field]) next[field] = t(issue.message); } setErrors(next); setMessage(t('Please complete the highlighted details.')); return; }
    setSaving(true);
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/onboarding/profile`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(parsed.data) });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('Your profile could not be saved.'));
      window.location.assign((payload as OnboardingStatusResponse).nextPath);
    } catch (error) { setMessage(error instanceof Error ? error.message : t('Your profile could not be saved.')); } finally { setSaving(false); }
  }

  return <main className="onboarding-page"><header className="signup-header"><a className="brand" href="/" aria-label={t('Yassmine Academy home')}><Image src="/images/logo-yassmine-academy.png" alt="Yassmine Academy" width={700} height={135} priority /></a><LanguageSwitch /></header><section className="onboarding-layout" aria-labelledby="profile-title"><OnboardingProgress step={1} showLevelTest={values.track !== 'support'} /><h1 id="profile-title">{t('Tell us about yourself.')}</h1><p className="onboarding-intro">{t('This helps your teacher understand your goals before your first lesson.')}</p><form className="onboarding-form" onSubmit={submit} noValidate><div className="onboarding-photo"><span>{avatarPath ? <img src={`${apiBaseUrl}${avatarPath}`} alt={t('Your profile')} /> : t('Photo')}</span><div><p className="dashboard-upload-label">{t('Add a profile photo')} <small>{t('(optional)')}</small></p><input className="visually-hidden file-upload-input" id="onboarding-photo" type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} onChange={(event) => void uploadPhoto(event.target.files?.[0])} /><label className="file-upload-button" htmlFor="onboarding-photo">{uploading ? t('Uploading…') : avatarPath ? t('Change photo') : t('Choose a photo')}</label><p>{t('JPEG, PNG or WebP, up to 2 MB.')}</p></div></div><div className="onboarding-grid"><div className="form-field"><label htmlFor="first-name">{t('First name')}</label><input id="first-name" autoComplete="given-name" maxLength={80} value={values.firstName} onChange={(event) => update('firstName', event.target.value)} aria-invalid={Boolean(errors.firstName)} />{errors.firstName && <p className="field-error">{errors.firstName}</p>}</div><div className="form-field"><label htmlFor="last-name">{t('Last name')}</label><input id="last-name" autoComplete="family-name" maxLength={80} value={values.lastName} onChange={(event) => update('lastName', event.target.value)} aria-invalid={Boolean(errors.lastName)} />{errors.lastName && <p className="field-error">{errors.lastName}</p>}</div><div className="form-field"><label htmlFor="time-zone">{t('Time zone')}</label><input id="time-zone" maxLength={64} value={values.timeZone} onChange={(event) => update('timeZone', event.target.value)} aria-invalid={Boolean(errors.timeZone)} aria-describedby="time-zone-hint" /><p className="field-hint" id="time-zone-hint">{t('Found automatically. Change it only if it is wrong: your timetable depends on it.')}</p>{errors.timeZone && <p className="field-error">{errors.timeZone}</p>}</div><div className="form-field"><label htmlFor="locale">{t('Preferred language')}</label><select id="locale" value={values.locale} onChange={(event) => update('locale', event.target.value)}><option value="en">{t('English')}</option><option value="fr">{t('Français')}</option></select></div></div><TrackFields idPrefix="onboarding" value={values} onChange={(next) => { setValues((current) => ({ ...current, ...next })); setErrors((current) => ({ ...current, track: undefined, schoolStage: undefined, preferredFormat: undefined, serviceIds: undefined })); }} errors={errors} /><div className="form-field"><label htmlFor="learning-goal">{values.track === 'support' ? t('What would you like help with?') : t('What do you want to achieve in English?')}</label><textarea id="learning-goal" rows={4} maxLength={500} value={values.learningGoal} onChange={(event) => update('learningGoal', event.target.value)} aria-invalid={Boolean(errors.learningGoal)} aria-describedby="learning-goal-hint" /><p className="field-hint" id="learning-goal-hint">{values.track === 'support' ? t('For example: improve your school grades or prepare for an exam.') : t('For example: speak without fear, succeed in an exam, use English at work.')}</p>{errors.learningGoal && <p className="field-error">{errors.learningGoal}</p>}</div>{message && <p className="signup-feedback form-error" role="status">{message}</p>}<button className="register-button" type="submit" disabled={saving || uploading}>{saving ? t('Saving…') : values.track === 'support' ? t('Continue to my dashboard') : t('Continue to level test')}</button></form></section></main>;
}
