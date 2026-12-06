'use client';

import type { ClassFormat, SchoolStage, StudentTrack } from '@yassmine/shared';

export type TrackValue = { track?: StudentTrack; schoolStage?: SchoolStage | null; preferredFormat?: ClassFormat | null };

export const trackLabels: Record<StudentTrack, string> = { support: 'School support', training: 'English course' };
export const stageLabels: Record<SchoolStage, string> = { primary: 'Primary school', middle: 'Middle school', secondary: 'Secondary school' };
export const formatLabels: Record<ClassFormat, string> = { group: 'Small group', individual: 'One-to-one' };

/** Lets a student (or a parent for a child) choose between school support and an English course. */
export function TrackFields({ idPrefix, value, onChange, errors }: {
  idPrefix: string;
  value: TrackValue;
  onChange: (next: TrackValue) => void;
  errors?: Partial<Record<'track' | 'schoolStage' | 'preferredFormat', string>>;
}) {
  const choose = (track: StudentTrack) => onChange(track === 'support'
    ? { track, schoolStage: value.schoolStage ?? null, preferredFormat: null }
    : { track, schoolStage: null, preferredFormat: value.preferredFormat ?? null });
  return <fieldset className="form-field track-fields">
    <legend>What are you joining?</legend>
    <div className="track-options">
      <label className={`track-option${value.track === 'support' ? ' track-option-selected' : ''}`}>
        <input type="radio" name={`${idPrefix}-track`} checked={value.track === 'support'} onChange={() => choose('support')} />
        <span><strong>School support</strong><small>For primary, middle and secondary school pupils. Lessons in groups of up to 10.</small></span>
      </label>
      <label className={`track-option${value.track === 'training' ? ' track-option-selected' : ''}`}>
        <input type="radio" name={`${idPrefix}-track`} checked={value.track === 'training'} onChange={() => choose('training')} />
        <span><strong>English course</strong><small>Improve your English in a small group (up to 4) or one-to-one.</small></span>
      </label>
    </div>
    {errors?.track && <p className="field-error">{errors.track}</p>}
    {value.track === 'support' ? <div className="form-field">
      <label htmlFor={`${idPrefix}-stage`}>School stage</label>
      <select id={`${idPrefix}-stage`} value={value.schoolStage ?? ''} onChange={(event) => onChange({ ...value, schoolStage: (event.target.value || null) as SchoolStage | null })} aria-invalid={Boolean(errors?.schoolStage)}>
        <option value="">Choose…</option>
        {(Object.keys(stageLabels) as SchoolStage[]).map((stage) => <option key={stage} value={stage}>{stageLabels[stage]}</option>)}
      </select>
      {errors?.schoolStage && <p className="field-error">{errors.schoolStage}</p>}
    </div> : null}
    {value.track === 'training' ? <div className="form-field">
      <span className="track-format-label">How would you like to learn?</span>
      <div className="track-options">
        {(Object.keys(formatLabels) as ClassFormat[]).map((format) => <label key={format} className={`track-option${value.preferredFormat === format ? ' track-option-selected' : ''}`}>
          <input type="radio" name={`${idPrefix}-format`} checked={value.preferredFormat === format} onChange={() => onChange({ ...value, preferredFormat: format })} />
          <span><strong>{formatLabels[format]}</strong><small>{format === 'group' ? 'Up to 4 learners with the same goals.' : 'Lessons just for you.'}</small></span>
        </label>)}
      </div>
      {errors?.preferredFormat && <p className="field-error">{errors.preferredFormat}</p>}
    </div> : null}
  </fieldset>;
}
