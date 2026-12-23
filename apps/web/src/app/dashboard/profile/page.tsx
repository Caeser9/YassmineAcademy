'use client';

import { apiFetch } from '@/lib/api-fetch';

import { FormEvent, useEffect, useState } from 'react';
import { studentProfileSchema, type ApiError, type StudentProfileInput, type UpdateStudentAvatarResponse, type UpdateStudentProfileResponse } from '@yassmine/shared';
import { LearningChoice } from '../../components/learning-choice';
import { useStudentDashboard } from '../components/student-dashboard-provider';
import { chooseLanguage, currentLang, t } from '@/lib/i18n';

type ProfileField = keyof StudentProfileInput;

function fallbackName(email: string) {
  return email.split('@')[0]?.replace(/[._-]+/g, ' ') || t('Student');
}

export default function ProfilePage() {
  const { dashboard, setDashboard, apiBaseUrl } = useStudentDashboard();
  const [draft, setDraft] = useState<StudentProfileInput | null>(null);
  const [errors, setErrors] = useState<Partial<Record<ProfileField, string>>>({});
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarMessage, setAvatarMessage] = useState('');
  const { profile, upcomingLessons } = dashboard;

  useEffect(() => {
    setDraft({
      displayName: profile.displayName ?? fallbackName(profile.email),
      timeZone: profile.timeZone,
      locale: currentLang(),
      learningGoal: profile.learningGoal ?? upcomingLessons[0]?.goal ?? t('Improve my English'),
      parentName: profile.parentName ?? '',
      parentPhone: profile.parentPhone ?? '',
    });
  }, [profile.displayName, profile.email, profile.timeZone, profile.learningGoal, profile.parentName, profile.parentPhone, upcomingLessons]);

  function update(name: ProfileField, value: string) {
    setDraft((current) => current ? { ...current, [name]: value } : current);
    setErrors((current) => ({ ...current, [name]: undefined }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    setMessage('');
    const parsed = studentProfileSchema.safeParse(draft);
    if (!parsed.success) {
      const next: Partial<Record<ProfileField, string>> = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as ProfileField | undefined;
        if (field && !next[field]) next[field] = t(issue.message);
      }
      setErrors(next);
      setMessage(t('Please correct the highlighted profile details.'));
      return;
    }
    setSaving(true);
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/dashboard/student/profile`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(parsed.data) });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const error = payload as ApiError | null;
        setMessage(error?.error?.message ?? t('Your profile could not be saved.'));
        return;
      }
      const result = payload as UpdateStudentProfileResponse;
      setDashboard((current) => ({ ...current, profile: result.profile }));
      setMessage(t('Your profile has been updated.'));
      if (parsed.data.locale !== currentLang()) chooseLanguage(parsed.data.locale);
    } catch {
      setMessage(t('The service is temporarily unavailable. Please try again.'));
    } finally {
      setSaving(false);
    }
  }

  async function uploadAvatar(file: File | undefined) {
    if (!file || uploadingAvatar) return;
    setAvatarMessage('');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      setAvatarMessage(t('Choose a JPEG, PNG or WebP image smaller than 2 MB.'));
      return;
    }
    setUploadingAvatar(true);
    try {
      const formData = new FormData();
      formData.append('avatar', file);
      const response = await apiFetch(`${apiBaseUrl}/v1/dashboard/student/avatar`, { method: 'POST', credentials: 'include', body: formData });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const error = payload as ApiError | null;
        setAvatarMessage(error?.error?.message ?? t('Your photo could not be uploaded.'));
        return;
      }
      const result = payload as UpdateStudentAvatarResponse;
      setDashboard((current) => ({ ...current, profile: result.profile }));
      setAvatarMessage(t('Your profile photo has been updated.'));
    } catch {
      setAvatarMessage(t('The service is temporarily unavailable. Please try again.'));
    } finally {
      setUploadingAvatar(false);
    }
  }

  if (!draft) return null;
  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">{t('Account settings')}</p><h1>{t('My profile')}</h1><p>{t('Keep your learning goal and local time zone accurate so your schedule stays clear.')}</p></section>
    <section className="dashboard-section dashboard-profile" aria-labelledby="profile-title"><h2 id="profile-title">{t('Personal information')}</h2><div className="dashboard-avatar-editor"><span className="dashboard-profile-photo" aria-hidden="true">{profile.avatarPath ? <img src={`${apiBaseUrl}${profile.avatarPath}`} alt="" /> : (profile.displayName ?? fallbackName(profile.email)).charAt(0).toUpperCase()}</span><div><p className="dashboard-upload-label">{t('Profile photo')}</p><input className="visually-hidden file-upload-input" id="profile-avatar" type="file" accept="image/jpeg,image/png,image/webp" disabled={uploadingAvatar} onChange={(event) => void uploadAvatar(event.target.files?.[0])} aria-describedby="profile-avatar-help" /><label className="file-upload-button" htmlFor="profile-avatar">{uploadingAvatar ? t('Uploading…') : profile.avatarPath ? t('Change photo') : t('Choose a photo')}</label><p className="date-help" id="profile-avatar-help">{t('JPEG, PNG or WebP. Maximum size: 2 MB.')}</p>{avatarMessage && <p className={`field-error ${avatarMessage === 'Your profile photo has been updated.' ? 'dashboard-upload-success' : ''}`} role="status">{avatarMessage}</p>}</div></div><form onSubmit={save} noValidate><div className="dashboard-profile-grid"><div className="form-field"><label htmlFor="profile-name">{t('Full name')}</label><input id="profile-name" value={draft.displayName} maxLength={120} autoComplete="name" onChange={(event) => update('displayName', event.target.value)} aria-invalid={Boolean(errors.displayName)} />{errors.displayName && <p className="field-error">{errors.displayName}</p>}</div><div className="form-field"><label htmlFor="profile-email">{t('Email address')}</label><input id="profile-email" value={profile.email} type="email" readOnly aria-describedby="profile-email-help" /><p className="date-help" id="profile-email-help">{t('Email changes are not available yet.')}</p></div><div className="form-field"><label htmlFor="profile-timezone">{t('Time zone')}</label><input id="profile-timezone" value={draft.timeZone} maxLength={64} autoComplete="off" onChange={(event) => update('timeZone', event.target.value)} aria-invalid={Boolean(errors.timeZone)} />{errors.timeZone && <p className="field-error">{errors.timeZone}</p>}</div><div className="form-field"><label htmlFor="profile-locale">{t('Language')}</label><select id="profile-locale" value={draft.locale} onChange={(event) => update('locale', event.target.value)}><option value="en">{t('English')}</option><option value="fr">{t('Français')}</option></select></div>{profile.minor || profile.parentName || profile.parentPhone ? <>
      <div className="form-field"><label htmlFor="profile-parent-name">{t('Parent’s name')}</label><input id="profile-parent-name" value={String(draft.parentName ?? '')} maxLength={120} autoComplete="off" onChange={(event) => update('parentName', event.target.value)} aria-invalid={Boolean(errors.parentName)} />{errors.parentName && <p className="field-error">{errors.parentName}</p>}</div>
      <div className="form-field"><label htmlFor="profile-parent-phone">{t('Parent’s phone')}</label><input id="profile-parent-phone" type="tel" value={String(draft.parentPhone ?? '')} maxLength={20} autoComplete="off" onChange={(event) => update('parentPhone', event.target.value)} aria-invalid={Boolean(errors.parentPhone)} />{errors.parentPhone && <p className="field-error">{errors.parentPhone}</p>}</div>
    </> : null}<div className="form-field dashboard-profile-goal"><label htmlFor="profile-goal">{t('Learning goal')}</label><textarea id="profile-goal" rows={4} maxLength={500} value={draft.learningGoal} onChange={(event) => update('learningGoal', event.target.value)} aria-invalid={Boolean(errors.learningGoal)} />{errors.learningGoal && <p className="field-error">{errors.learningGoal}</p>}</div></div>{message && <p className={`signup-feedback ${message === 'Your profile has been updated.' ? 'success-message' : 'form-error'}`} role="status">{message}</p>}<button className="register-button" type="submit" disabled={saving}>{saving ? t('Saving…') : t('Save profile')}</button></form></section>
    <section className="dashboard-section" aria-labelledby="learning-title"><h2 id="learning-title">{t('My course')}</h2><LearningChoice path="/learning/choice" idPrefix="profile" /></section>
  </>;
}
