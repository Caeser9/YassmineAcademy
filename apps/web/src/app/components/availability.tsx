'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { AvailabilitySlot } from '@yassmine/shared';
import { lazyText, t } from '@/lib/i18n';

export const weekdays = lazyText(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);
/** The week as families read it here: Monday first. */
const weekOrder = [1, 2, 3, 4, 5, 6, 0];

export function availabilityText(slots: AvailabilitySlot[]) {
  return [...slots].sort((a, b) => weekOrder.indexOf(a.weekday) - weekOrder.indexOf(b.weekday) || a.startsAt.localeCompare(b.startsAt))
    .map((slot) => `${weekdays[slot.weekday]!.slice(0, 3)} ${slot.startsAt}–${slot.endsAt}`).join(', ');
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** True when every weekly session of a class falls inside one of the student's free times. */
export function fitsAvailability(slots: { weekday: number; startTime: string; durationMinutes: number }[], free: AvailabilitySlot[]) {
  return slots.length > 0 && slots.every((slot) => free.some((item) => item.weekday === slot.weekday
    && minutes(item.startsAt) <= minutes(slot.startTime) && minutes(item.endsAt) >= minutes(slot.startTime) + slot.durationMinutes));
}

/** Weekly free times, one or more per day. `onSave` returns true once the server has kept them. */
export function AvailabilityEditor({ value, timeZone, busy, onSave }: { value: AvailabilitySlot[]; timeZone: string; busy: boolean; onSave: (slots: AvailabilitySlot[]) => Promise<boolean> }) {
  const [slots, setSlots] = useState(value);
  const [error, setError] = useState('');
  useEffect(() => setSlots(value), [value]);
  const change = (index: number, patch: Partial<AvailabilitySlot>) => { setError(''); setSlots((current) => current.map((slot, position) => position === index ? { ...slot, ...patch } : slot)); };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (slots.some((slot) => slot.startsAt >= slot.endsAt)) { setError(t('Each end time must be after its start time.')); return; }
    const ordered = [...slots].sort((a, b) => a.weekday - b.weekday || a.startsAt.localeCompare(b.startsAt));
    if (ordered.some((slot, index) => index > 0 && ordered[index - 1]!.weekday === slot.weekday && ordered[index - 1]!.endsAt > slot.startsAt)) { setError(t('Two times overlap on the same day.')); return; }
    setError('');
    await onSave(slots);
  }

  return <form className="class-form" onSubmit={(event) => void save(event)}>
    <p className="teacher-muted">{t('Times are in the academy’s time zone ({timeZone}), like the class timetables.', { timeZone })}</p>
    {slots.map((slot, index) => <div className="class-form-row" key={index}>
      <label>{t('Day')}<select value={slot.weekday} onChange={(event) => change(index, { weekday: Number(event.target.value) })}>{weekOrder.map((day) => <option key={day} value={day}>{weekdays[day]}</option>)}</select></label>
      <label>{t('From')}<input type="time" required value={slot.startsAt} onChange={(event) => change(index, { startsAt: event.target.value })} /></label>
      <label>{t('To')}<input type="time" required value={slot.endsAt} onChange={(event) => change(index, { endsAt: event.target.value })} /></label>
      <button className="text-button" type="button" onClick={() => { setError(''); setSlots((current) => current.filter((_, position) => position !== index)); }}>{t('Remove')}</button>
    </div>)}
    {slots.length < 14 ? <button className="text-button" type="button" onClick={() => setSlots((current) => [...current, { weekday: weekOrder[current.length % 7]!, startsAt: '17:00', endsAt: '20:00' }])}>{t('+ Add a free time')}</button> : null}
    {error ? <p className="field-error" role="alert">{error}</p> : null}
    <div><button className="register-button compact" type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save my times')}</button></div>
  </form>;
}
