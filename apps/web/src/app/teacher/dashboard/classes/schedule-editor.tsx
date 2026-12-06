'use client';

import type { ClassScheduleSlot } from '@yassmine/shared';
import { weekdays } from './class-labels';

export type ScheduleValue = { startsOn: string; endsOn: string; slots: ClassScheduleSlot[] };

/** Dates of the term and the weekly times; one session is created for every weekly time in the term. */
export function ScheduleEditor({ idPrefix, value, onChange, timeZone }: { idPrefix: string; value: ScheduleValue; onChange: (next: ScheduleValue) => void; timeZone: string }) {
  const setSlot = (index: number, patch: Partial<ClassScheduleSlot>) => onChange({ ...value, slots: value.slots.map((slot, position) => position === index ? { ...slot, ...patch } : slot) });
  return <div className="class-schedule-editor">
    <div className="class-form-row">
      <label>First day<input type="date" required value={value.startsOn} onChange={(event) => onChange({ ...value, startsOn: event.target.value })} /></label>
      <label>Last day<input type="date" required value={value.endsOn} onChange={(event) => onChange({ ...value, endsOn: event.target.value })} /></label>
    </div>
    <p className="teacher-muted">Weekly times, in your time zone ({timeZone}).</p>
    {value.slots.map((slot, index) => <div className="class-form-row class-slot-row" key={index}>
      <label>Day<select id={`${idPrefix}-day-${index}`} value={slot.weekday} onChange={(event) => setSlot(index, { weekday: Number(event.target.value) })}>
        {weekdays.map((name, day) => <option key={name} value={day}>{name}</option>)}
      </select></label>
      <label>Start<input type="time" required value={slot.startTime} onChange={(event) => setSlot(index, { startTime: event.target.value })} /></label>
      <label>Length<select value={slot.durationMinutes} onChange={(event) => setSlot(index, { durationMinutes: Number(event.target.value) })}>
        {[30, 45, 60, 75, 90, 120].map((minutes) => <option key={minutes} value={minutes}>{minutes} min</option>)}
      </select></label>
      {value.slots.length > 1 ? <button className="text-button" type="button" onClick={() => onChange({ ...value, slots: value.slots.filter((_, position) => position !== index) })}>Remove</button> : <span />}
    </div>)}
    <button className="text-button" type="button" onClick={() => onChange({ ...value, slots: [...value.slots, { weekday: 1, startTime: '17:00', durationMinutes: 60 }] })}>+ Add a weekly time</button>
  </div>;
}
