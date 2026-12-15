'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import { formatDinars, type ClassFormat, type LearningOptionsResponse, type OpenGroup, type SchoolStage, type StudentTrack } from '@yassmine/shared';

export type TrackValue = { track?: StudentTrack; schoolStage?: SchoolStage | null; preferredFormat?: ClassFormat | null; serviceIds?: string[] };
export type TrackErrors = Partial<Record<'track' | 'schoolStage' | 'preferredFormat' | 'serviceIds', string>>;

export const trackLabels: Record<StudentTrack, string> = { support: 'School support', training: 'English course' };
export const stageLabels: Record<SchoolStage, string> = { primary: 'Primary school', middle: 'Middle school', secondary: 'Secondary school', baccalaureate: 'Baccalaureate' };
export const levelLabels: Record<NonNullable<OpenGroup['level']>, string> = { beginner: 'Beginner', elementary: 'Elementary', intermediate: 'Intermediate', upper_intermediate: 'Upper-intermediate', advanced: 'Advanced' };
export const formatLabels: Record<ClassFormat, string> = { group: 'Small group', individual: 'One-to-one' };

/** Lets a student (or a parent for a child) choose school support, or an English course with its format and services. */
export function TrackFields({ idPrefix, value, onChange, errors }: {
  idPrefix: string;
  value: TrackValue;
  onChange: (next: TrackValue) => void;
  errors?: TrackErrors;
}) {
  const [options, setOptions] = useState<LearningOptionsResponse | null>(null);
  const [loadError, setLoadError] = useState(false);
  useEffect(() => {
    void apiFetch(`${process.env.NEXT_PUBLIC_API_URL ?? '/api'}/v1/learning/options`, { credentials: 'include' })
      .then(async (response) => { if (!response.ok) throw new Error(); setOptions(await response.json() as LearningOptionsResponse); })
      .catch(() => setLoadError(true));
  }, []);

  const format = value.preferredFormat;
  const chosen = value.serviceIds ?? [];
  const offered = format ? options?.services.filter((service) => service.prices[format] !== null) ?? [] : [];

  const choose = (track: StudentTrack) => onChange(track === 'support'
    ? { track, schoolStage: value.schoolStage ?? null, preferredFormat: null, serviceIds: [] }
    : { track, schoolStage: null, preferredFormat: value.preferredFormat ?? null, serviceIds: chosen });
  // A service that is not offered in the new format is dropped, so it can never be sent unseen.
  const chooseFormat = (next: ClassFormat) => onChange({
    ...value, preferredFormat: next,
    serviceIds: chosen.filter((id) => options?.services.some((service) => service.id === id && service.prices[next] !== null)),
  });
  const toggle = (id: string) => onChange({ ...value, serviceIds: chosen.includes(id) ? chosen.filter((item) => item !== id) : [...chosen, id] });

  return <fieldset className="form-field track-fields">
    <legend>What are you joining?</legend>
    <div className="track-options">
      <label className={`track-option${value.track === 'support' ? ' track-option-selected' : ''}`}>
        <input type="radio" name={`${idPrefix}-track`} checked={value.track === 'support'} onChange={() => choose('support')} />
        <span><strong>School support</strong><small>From primary school to the baccalaureate. Lessons in groups of up to 10.</small></span>
      </label>
      <label className={`track-option${value.track === 'training' ? ' track-option-selected' : ''}`}>
        <input type="radio" name={`${idPrefix}-track`} checked={value.track === 'training'} onChange={() => choose('training')} />
        <span><strong>English course</strong><small>Improve your English in a small group (up to 4) or one-to-one.</small></span>
      </label>
    </div>
    {errors?.track && <p className="field-error">{errors.track}</p>}

    {value.track === 'support' ? <div className="form-field">
      <label htmlFor={`${idPrefix}-stage`}>School level</label>
      <select id={`${idPrefix}-stage`} value={value.schoolStage ?? ''} onChange={(event) => onChange({ ...value, schoolStage: (event.target.value || null) as SchoolStage | null })} aria-invalid={Boolean(errors?.schoolStage)}>
        <option value="">Choose…</option>
        {(Object.keys(stageLabels) as SchoolStage[]).map((stage) => {
          const price = options?.supportPrices[stage];
          return <option key={stage} value={stage}>{stageLabels[stage]}{price ? ` · ${formatDinars(price)} per session` : ''}</option>;
        })}
      </select>
      {errors?.schoolStage && <p className="field-error">{errors.schoolStage}</p>}
    </div> : null}

    {value.track === 'training' ? <>
      <div className="form-field">
        <span className="track-format-label">How would you like to learn?</span>
        <div className="track-options">
          {(Object.keys(formatLabels) as ClassFormat[]).map((item) => <label key={item} className={`track-option${format === item ? ' track-option-selected' : ''}`}>
            <input type="radio" name={`${idPrefix}-format`} checked={format === item} onChange={() => chooseFormat(item)} />
            <span><strong>{formatLabels[item]}</strong><small>{item === 'group' ? 'Up to 4 learners with the same goals.' : 'Lessons just for you.'}</small></span>
          </label>)}
        </div>
        {errors?.preferredFormat && <p className="field-error">{errors.preferredFormat}</p>}
      </div>
      {format ? <div className="form-field" role="group" aria-labelledby={`${idPrefix}-services`}>
        <span className="track-format-label" id={`${idPrefix}-services`}>Which services do you want? <small>You can choose more than one.</small></span>
        {loadError ? <p className="field-error" role="alert">The services could not be loaded. Refresh the page and try again.</p>
          : !options ? <p role="status">Loading services…</p>
          : offered.length ? <div className="track-options">{offered.map((service) => <label key={service.id} className={`track-option${chosen.includes(service.id) ? ' track-option-selected' : ''}`}>
              <input type="checkbox" checked={chosen.includes(service.id)} onChange={() => toggle(service.id)} />
              <span>
                <strong>{service.name}</strong>
                <span className="track-option-price">{formatDinars(service.prices[format]!)} per session</span>
                {service.description ? <small>{service.description.split('\n').filter((line) => line.trim()).join(' · ')}</small> : null}
              </span>
            </label>)}</div>
          : <p>No service is offered in this format at the moment. Choose the other format.</p>}
        {errors?.serviceIds && <p className="field-error">{errors.serviceIds}</p>}
      </div> : null}
    </> : null}
  </fieldset>;
}
