'use client';

import { sessionMinutes, type ClassScheduleSlot, type StudentTrack } from '@yassmine/shared';
import { sessionLength, weekdays } from './class-labels';
import { dateLocale, t } from '@/lib/i18n';

export type ScheduleValue = { startsOn: string; endsOn: string; slots: ClassScheduleSlot[] };
/** Support has no end date in the form. The API extends this initial generation horizon. */
export function supportSchedule(value: ScheduleValue): ScheduleValue {
  const start = Math.max(Date.parse(`${value.startsOn}T00:00:00Z`) || 0, Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`));
  return { ...value, endsOn: new Date(start + 90 * 86_400_000).toISOString().slice(0, 10) };
}
const lengths = [30, 45, 60, 75, 90, 105, 120, 150, 180];
export type SchedulePreview = { count: number; past: number; first: string | null; last: string | null; problem: string | null };

const shortDate = new Intl.DateTimeFormat(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
function formatCivil(date: string) { return shortDate.format(new Date(`${date}T00:00:00Z`)); }

/** Current date and time on the teacher's wall clock, as sortable strings. */
function nowIn(timeZone: string) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
    const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
    return `${value('year')}-${value('month')}-${value('day')} ${value('hour')}:${value('minute')}`;
  } catch {
    return new Date().toISOString().slice(0, 16).replace('T', ' ');
  }
}

/**
 * Mirrors the server: one session per weekly time on every matching day between the first
 * and last day (inclusive); sessions whose start is already past are skipped.
 */
export function previewSchedule(value: ScheduleValue, timeZone: string, track?: StudentTrack): SchedulePreview {
  if (track === 'support' && value.startsOn) {
    const normalized = supportSchedule(value);
    const today = new Date().toISOString().slice(0, 10);
    value = { ...normalized, startsOn: normalized.startsOn < today ? today : normalized.startsOn };
  }
  const empty = (problem: string): SchedulePreview => ({ count: 0, past: 0, first: null, last: null, problem });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value.startsOn) || !/^\d{4}-\d{2}-\d{2}$/.test(value.endsOn)) return empty(t('Choose the first and the last day.'));
  if (!value.slots.length) return empty(t('Add at least one weekly time.'));
  const start = Date.parse(`${value.startsOn}T00:00:00Z`);
  const end = Date.parse(`${value.endsOn}T00:00:00Z`);
  const days = Math.round((end - start) / 86_400_000);
  if (days < 0) return empty(t('The last day is before the first day.'));
  if (days > 400) return empty(t('A class can last at most 400 days.'));
  const now = nowIn(timeZone);
  let count = 0; let past = 0; let first: string | null = null; let last: string | null = null;
  for (let offset = 0; offset <= days; offset += 1) {
    const date = new Date(start + offset * 86_400_000);
    const civil = date.toISOString().slice(0, 10);
    for (const slot of value.slots) {
      if (slot.weekday !== date.getUTCDay()) continue;
      if (`${civil} ${slot.startTime}` <= now) { past += 1; continue; }
      count += 1; first ??= civil; last = civil;
    }
  }
  if (count) return { count, past, first, last, problem: null };
  const chosenDays = [...new Set(value.slots.map((slot) => weekdays[slot.weekday]))].join(` ${t('or')} `);
  return past
    ? { count, past, first, last, problem: t('Every {chosenDays} between these dates is already past. Choose a later last day.', { chosenDays }) }
    : { count, past, first, last, problem: t('There is no {chosenDays} between {formatCivil} and {formatCivil_}. Choose a longer period or another day.', { chosenDays, formatCivil: formatCivil(value.startsOn), formatCivil_: formatCivil(value.endsOn) }) };
}

/** Dates of the term and the weekly times; one session is created for every weekly time in the term. */
export function ScheduleEditor({ idPrefix, track, value, onChange, timeZone }: { idPrefix: string; track: StudentTrack; value: ScheduleValue; onChange: (next: ScheduleValue) => void; timeZone: string }) {
  const setSlot = (index: number, patch: Partial<ClassScheduleSlot>) => onChange({ ...value, slots: value.slots.map((slot, position) => position === index ? { ...slot, ...patch } : slot) });
  const preview = previewSchedule(value, timeZone, track);
  return <div className="class-schedule-editor">
    <div className="class-form-row">
      <label>{t('First day')}<input type="date" required value={value.startsOn} onChange={(event) => { const next = { ...value, startsOn: event.target.value }; onChange(track === 'support' && next.startsOn ? supportSchedule(next) : next); }} /></label>
      {track !== 'support' ? <label>{t('Last day')}<input type="date" required min={value.startsOn || undefined} value={value.endsOn} onChange={(event) => onChange({ ...value, endsOn: event.target.value })} /></label> : null}
    </div>
    {track === 'support' ? <p className="teacher-muted">{t('School support sessions are generated automatically from the weekly times until the class is archived.')}</p> : null}
    <p className="teacher-muted">{t('Weekly times, in your time zone ({timeZone}). The usual length is {sessionLength}; you can change it.', { timeZone, sessionLength: sessionLength(sessionMinutes[track]) })}</p>
    {value.slots.map((slot, index) => <div className="class-form-row class-slot-row" key={index}>
      <label>{t('Day')}<select id={`${idPrefix}-day-${index}`} value={slot.weekday} onChange={(event) => setSlot(index, { weekday: Number(event.target.value) })}>
        {weekdays.map((name, day) => <option key={name} value={day}>{name}</option>)}
      </select></label>
      <label>{t('Start')}<input type="time" required value={slot.startTime} onChange={(event) => setSlot(index, { startTime: event.target.value })} /></label>
      <label>{t('Length')}<select value={slot.durationMinutes} onChange={(event) => setSlot(index, { durationMinutes: Number(event.target.value) })}>
        {[...new Set([...lengths, slot.durationMinutes])].sort((a, b) => a - b).map((minutes) => <option key={minutes} value={minutes}>{sessionLength(minutes)}</option>)}
      </select></label>
      {value.slots.length > 1 ? <button className="text-button" type="button" onClick={() => onChange({ ...value, slots: value.slots.filter((_, position) => position !== index) })}>{t('Remove')}</button> : <span />}
    </div>)}
    <button className="text-button" type="button" onClick={() => onChange({ ...value, slots: [...value.slots, { weekday: 1, startTime: '17:00', durationMinutes: sessionMinutes[track] }] })}>{t('+ Add a weekly time')}</button>
    {preview.count
      ? <p className="class-notice class-notice-success" role="status">
          {t('This timetable creates')} <strong>{t('{count} session{v2}', { count: preview.count, v2: preview.count > 1 ? 's' : '' })}</strong>{t(', from')} {formatCivil(preview.first!)} {t('to')} {formatCivil(preview.last!)}.
          {preview.past ? t(' {past} time{v1} already past and will be skipped.', { past: preview.past, v1: preview.past > 1 ? 's are' : ' is' }) : ''}
        </p>
      : <p className="class-notice class-notice-warning" role="status">{t('No session would be created. {problem}', { problem: preview.problem })}</p>}
  </div>;
}
