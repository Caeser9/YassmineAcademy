'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { lessonJoinWindow, LESSON_JOIN_LEAD_MINUTES } from '@yassmine/shared';

function clock(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(date);
}
function day(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone }).format(date);
}
function sameDay(a: Date, b: Date, timeZone: string) {
  const key = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  return key(a) === key(b);
}
function countdown(ms: number) {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * "Join lesson" button that becomes clickable 5 minutes before the start and closes at the end.
 * Students get the meeting link from the API only once the window is open, so `onWindowOpen`
 * lets the page reload the lesson at that moment. The teacher passes `onStart` instead of a link:
 * starting notifies the students, then opens the meeting.
 */
export function JoinLessonButton({ startsAt, endsAt, status = 'scheduled', url, timeZone, onWindowOpen, onStart, starting, startBlocked, compact, missingLinkHint, waitsForTeacher, paymentRequired }: {
  startsAt: string;
  endsAt: string;
  status?: string;
  url: string | null | undefined;
  timeZone: string;
  onWindowOpen?: () => void;
  onStart?: () => void;
  starting?: boolean;
  /** No meeting link exists and none can be created: `missingLinkHint` says what to do. */
  startBlocked?: boolean;
  compact?: boolean;
  missingLinkHint?: ReactNode;
  /** The meeting is created when the teacher starts the lesson (manual mode). */
  waitsForTeacher?: boolean;
  /** The student has no credit left: the API sends no link until the session is paid or allowed. */
  paymentRequired?: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  const window = lessonJoinWindow(startsAt, endsAt, now);
  const notified = useRef(false);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const interval = setInterval(tick, 15_000);
    // Re-render exactly when the window opens and when the lesson ends.
    const timers = [window.opensAt.getTime(), window.closesAt.getTime()]
      .map((at) => at - Date.now())
      .filter((delay) => delay > 0 && delay < 2 ** 31 - 1)
      .map((delay) => setTimeout(tick, delay + 250));
    return () => { clearInterval(interval); timers.forEach(clearTimeout); };
  }, [startsAt, endsAt]);

  // Once the window opens, reload until the meeting link exists (it is created at that moment).
  useEffect(() => {
    if (!window.open || url || !onWindowOpen) { notified.current = false; return; }
    if (!notified.current) { notified.current = true; onWindowOpen(); }
    const poll = setInterval(onWindowOpen, 10_000);
    return () => clearInterval(poll);
  }, [window.open, url, onWindowOpen]);

  const className = `join-lesson${compact ? ' join-lesson-compact' : ''}`;
  if (status === 'cancelled') return <div className={className}><span className="join-lesson-state">This lesson was cancelled.</span></div>;
  if (window.ended || status === 'completed' || status === 'no_show') return <div className={className}><span className="join-lesson-state">This lesson has ended.</span></div>;

  if (paymentRequired) return <div className={className}>
    <button className="join-lesson-button" type="button" disabled>Join lesson</button>
    <span className="join-lesson-state" role="status">You have no session left for this class. <a href="/dashboard/payments">Pay to join</a>, or ask your teacher to let you in. This page updates by itself.</span>
  </div>;

  if (!window.open) {
    const opens = window.opensAt;
    const when = sameDay(opens, new Date(now), timeZone) ? `at ${clock(opens, timeZone)}` : `on ${day(opens, timeZone)} at ${clock(opens, timeZone)}`;
    return <div className={className}>
      <button className="join-lesson-button" type="button" disabled aria-disabled="true">Join lesson</button>
      <span className="join-lesson-state">Opens {LESSON_JOIN_LEAD_MINUTES} minutes before the start, {when}{opens.getTime() - now < 6 * 3_600_000 ? ` · in ${countdown(opens.getTime() - now)}` : ''}.</span>
    </div>;
  }

  if (onStart) {
    return <div className={className}>
      <button className={`join-lesson-button${startBlocked ? '' : ' join-lesson-live'}`} type="button" disabled={starting || startBlocked} onClick={onStart}>
        {startBlocked ? null : <span className="join-lesson-pulse" aria-hidden="true" />}{starting ? 'Opening…' : 'Start lesson'}
      </button>
      <span className="join-lesson-state">{url ? 'Opens the meeting and notifies your students.' : missingLinkHint ?? 'Creates the Google Meet, opens it and notifies your students.'}</span>
    </div>;
  }

  return <div className={className}>
    {url
      ? <a className="join-lesson-button join-lesson-live" href={url} target="_blank" rel="noopener noreferrer"><span className="join-lesson-pulse" aria-hidden="true" />Join lesson</a>
      : <button className="join-lesson-button" type="button" disabled><span className="join-lesson-spinner" aria-hidden="true" />{waitsForTeacher ? 'Waiting for your teacher…' : 'Preparing the meeting…'}</button>}
    <span className="join-lesson-state" role="status">{url ? `Open until ${clock(window.closesAt, timeZone)}.` : missingLinkHint ?? (waitsForTeacher
      ? 'Your teacher has not started the lesson yet. The button turns green as soon as she starts it.'
      : 'The Google Meet link is being created. The button turns green as soon as it is ready.')}</span>
  </div>;
}
