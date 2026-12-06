/** Calendar helpers for the teacher's IANA time zone (all stored times are UTC). */

const weekdayIndex: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function partsFor(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return { year: Number(value('year')), month: Number(value('month')), day: Number(value('day')), hour: Number(value('hour')), minute: Number(value('minute')), weekday: weekdayIndex[value('weekday')]! };
}

function offsetMilliseconds(date: Date, timeZone: string) {
  const label = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(date).find((part) => part.type === 'timeZoneName')?.value;
  const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(label ?? '');
  if (!match) return 0;
  const offset = (Number(match[2]) * 60 + Number(match[3])) * 60 * 1000;
  return match[1] === '+' ? offset : -offset;
}

/** The UTC instant of a wall-clock time in `timeZone`. */
export function zonedDate(year: number, month: number, day: number, hour: number, minute: number, timeZone: string) {
  const localTimestamp = Date.UTC(year, month - 1, day, hour, minute);
  let result = new Date(localTimestamp - offsetMilliseconds(new Date(localTimestamp), timeZone));
  result = new Date(localTimestamp - offsetMilliseconds(result, timeZone));
  return result;
}

export function addCivilDays(year: number, month: number, day: number, days: number) {
  const value = new Date(Date.UTC(year, month - 1, day + days));
  return { year: value.getUTCFullYear(), month: value.getUTCMonth() + 1, day: value.getUTCDate(), weekday: value.getUTCDay() };
}

export function timeParts(value: string) {
  const [hour, minute] = value.slice(0, 5).split(':').map(Number);
  return { hour: hour!, minute: minute! };
}
