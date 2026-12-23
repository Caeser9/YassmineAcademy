'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState, type FormEvent } from 'react';
import { learningChoiceSchema, type ApiError, type LearningChoiceResponse } from '@yassmine/shared';
import { formatLabels, stageLabels, TrackFields, trackLabels, type TrackErrors, type TrackValue } from './track-fields';
import { t, translateFields } from '@/lib/i18n';

const toValue = (choice: LearningChoiceResponse): TrackValue => ({
  track: choice.track ?? undefined, schoolStage: choice.schoolStage, preferredFormat: choice.preferredFormat, serviceIds: choice.services.map((service) => service.id),
});

/** True when an English course student still has to choose a service. */
const incomplete = (choice: LearningChoiceResponse) => !choice.track || (choice.track === 'training' && !choice.services.length);

/** Shows what a student wants to learn and lets them change it. `path` is the API route of the choice. */
export function LearningChoice({ path, idPrefix, startOpen = false, saveLabel = t('Save'), onSaved }: {
  path: string;
  idPrefix: string;
  startOpen?: boolean;
  saveLabel?: string;
  onSaved?: () => void;
}) {
  const url = `${process.env.NEXT_PUBLIC_API_URL ?? '/api'}/v1${path}`;
  const [choice, setChoice] = useState<LearningChoiceResponse | null>(null);
  const [draft, setDraft] = useState<TrackValue | null>(null);
  const [errors, setErrors] = useState<TrackErrors>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void apiFetch(url, { credentials: 'include' }).then(async (response) => {
      if (response.status === 401) { window.location.replace('/login'); return; }
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message);
      setChoice(payload as LearningChoiceResponse);
      if (startOpen) setDraft(toValue(payload as LearningChoiceResponse));
    }).catch((error: unknown) => setMessage({ ok: false, text: (error instanceof Error && error.message) || t('This choice could not be loaded.') }));
  }, [url, startOpen]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    const parsed = learningChoiceSchema.safeParse(draft);
    if (!parsed.success) {
      setErrors(Object.fromEntries(Object.entries(translateFields(parsed.error.flatten().fieldErrors)).map(([field, list]) => [field, list?.[0]])));
      return;
    }
    setSaving(true);
    try {
      const response = await apiFetch(url, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(parsed.data) });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('Your choice could not be saved.'));
      setChoice(payload as LearningChoiceResponse);
      if (onSaved) { onSaved(); return; }
      setDraft(null);
      setMessage({ ok: true, text: t('Choice saved.') });
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : t('Your choice could not be saved.') });
    } finally {
      setSaving(false);
    }
  }

  const feedback = message ? <p className={`class-notice ${message.ok ? 'class-notice-success' : 'class-notice-error'}`} role={message.ok ? 'status' : 'alert'}>{message.text}</p> : null;
  if (!choice) return feedback ?? <p className="teacher-muted" role="status">{t('Loading…')}</p>;

  if (draft) return <form className="learning-choice" onSubmit={(event) => void save(event)} noValidate>
    <TrackFields idPrefix={idPrefix} value={draft} onChange={(next) => { setDraft(next); setErrors({}); }} errors={errors} />
    {feedback}
    <div className="service-actions">
      <button className="register-button compact" type="submit" disabled={saving}>{saving ? t('Saving…') : saveLabel}</button>
      {!startOpen ? <button className="text-button" type="button" disabled={saving} onClick={() => { setDraft(null); setErrors({}); setMessage(null); }}>{t('Cancel')}</button> : null}
    </div>
  </form>;

  const detail = choice.track === 'support' ? choice.schoolStage && stageLabels[choice.schoolStage] : choice.preferredFormat && formatLabels[choice.preferredFormat];
  return <div className="learning-choice">
    <p><strong>{choice.track ? trackLabels[choice.track] : t('Not chosen yet')}</strong>{detail ? ` · ${detail}` : ''}</p>
    {choice.services.length ? <ul className="class-slot-chips" aria-label={t('Chosen services')}>{choice.services.map((service) => <li key={service.id}>{service.name}</li>)}</ul> : null}
    {incomplete(choice) ? <p className="class-notice class-notice-warning">{choice.track ? t('Choose at least one service, so the teacher can prepare the right class.') : t('Choose school support or an English course.')}</p> : null}
    {feedback}
    <button className="text-button" type="button" onClick={() => { setMessage(null); setDraft(toValue(choice)); }}>{incomplete(choice) ? t('Choose now') : t('Change')}</button>
  </div>;
}
