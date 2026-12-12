import type { ApiError, ClassScheduleSlot, ClassSummary } from '@yassmine/shared';
import { formatLabels, stageLabels, trackLabels } from '../../../components/track-fields';

export const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function classKind(summary: Pick<ClassSummary, 'track' | 'format' | 'schoolStage' | 'service'>) {
  return summary.track === 'support'
    ? `${trackLabels.support} · ${summary.schoolStage ? stageLabels[summary.schoolStage] : ''}`
    : `${summary.service?.name ?? `${trackLabels.training} (no service)`} · ${formatLabels[summary.format]}`;
}

export function sessionLength(minutes: number) {
  const hours = Math.floor(minutes / 60);
  return [hours ? `${hours} h` : '', minutes % 60 ? `${minutes % 60} min` : ''].filter(Boolean).join(' ');
}

export function slotLabel(slot: ClassScheduleSlot) {
  return `${weekdays[slot.weekday]} ${slot.startTime} · ${slot.durationMinutes} min`;
}

/** Turns an API error (with field messages or schedule conflicts) into one readable message. */
export function errorText(payload: unknown, fallback: string, timeZone: string) {
  const error = (payload as ApiError | null)?.error;
  if (!error) return fallback;
  const fields = error.fields ? Object.values(error.fields).flat().filter(Boolean) : [];
  const conflicts = error.conflicts?.slice(0, 5).map((conflict) => new Intl.DateTimeFormat(undefined, {
    weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone,
  }).format(new Date(conflict.startsAt))) ?? [];
  return [error.message, ...fields, conflicts.length ? `First conflicts: ${conflicts.join(', ')}${(error.conflicts?.length ?? 0) > 5 ? '…' : ''}` : '']
    .filter(Boolean).join(' ');
}
