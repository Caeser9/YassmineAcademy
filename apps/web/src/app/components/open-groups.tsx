'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import { formatDinars, type ApiError, type AvailabilitySlot, type OpenGroup, type OpenGroupsResponse } from '@yassmine/shared';
import { AvailabilityEditor, availabilityText, fitsAvailability, weekdays } from './availability';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from './list-controls';
import { levelLabels, stageLabels, trackLabels } from './track-fields';

const civilDate = (value: string) => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
const length = (minutes: number) => [Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)} h` : '', minutes % 60 ? `${minutes % 60} min` : ''].filter(Boolean).join(' ');
const subject = (group: OpenGroup) => group.track === 'support' ? trackLabels.support : group.serviceName ?? trackLabels.training;

function GroupCard({ group, data, canAct, busy, onAsk, onWithdraw }: {
  group: OpenGroup; data: OpenGroupsResponse; canAct: boolean; busy: boolean; onAsk: (message: string) => Promise<boolean>; onWithdraw: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState('');
  const perWeek = group.slots.length;
  return <li className="class-card group-card">
    <div className="class-card-header">
      <span className={`class-chip class-chip-${group.track}`}>{subject(group)}</span>
      {group.level && group.level === data.estimatedLevel ? <span className="class-chip group-chip-good">Your level</span> : null}
      {data.availability.length && fitsAvailability(group.slots, data.availability) ? <span className="class-chip group-chip-good">Fits your times</span> : null}
    </div>
    <h3>{group.name}</h3>
    <dl className="group-details">
      <div><dt>Level</dt><dd>{group.track === 'support' ? group.schoolStage && stageLabels[group.schoolStage] : group.level ? levelLabels[group.level] : 'All levels'}</dd></div>
      <div><dt>Timetable</dt><dd>{group.slots.map((slot) => <span key={`${slot.weekday}-${slot.startTime}`}>{weekdays[slot.weekday]} at {slot.startTime} ({length(slot.durationMinutes)})</span>)}</dd></div>
      <div><dt>Rhythm</dt><dd>{perWeek} session{perWeek > 1 ? 's' : ''} per week, {group.sessionsLeft} left until {civilDate(group.endsOn)}</dd></div>
      <div><dt>First session</dt><dd>{new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: data.timeZone }).format(new Date(group.nextSessionAt))}</dd></div>
      <div><dt>Price</dt><dd>{group.priceMillimes === null ? 'Ask the teacher' : <><strong>{formatDinars(group.priceMillimes)} per session</strong><span>about {formatDinars(group.priceMillimes * perWeek * 4)} for 4 weeks</span></>}</dd></div>
      <div><dt>Places</dt><dd>{group.placesLeft ? `${group.placesLeft} of ${group.capacity} left` : 'Full'}</dd></div>
    </dl>
    {group.request === 'pending' ? <div className="group-request">
        <p className="class-notice">Request sent. The teacher will answer soon.</p>
        {canAct ? <button className="link-button danger" type="button" disabled={busy} onClick={onWithdraw}>Withdraw the request</button> : null}
      </div>
      : group.request === 'declined' ? <p className="class-notice class-notice-warning">The teacher could not accept this request. Try another group, or share the times below.</p>
      : !canAct ? null
      : asking ? <form className="class-form" onSubmit={(event) => { event.preventDefault(); void onAsk(message).then((sent) => { if (sent) setAsking(false); }); }}>
          <label>Message for the teacher<small>Optional.</small><textarea rows={2} maxLength={300} value={message} onChange={(event) => setMessage(event.target.value)} /></label>
          <div className="service-actions"><button className="register-button compact" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send the request'}</button><button className="text-button" type="button" disabled={busy} onClick={() => setAsking(false)}>Cancel</button></div>
        </form>
      : <button className="register-button compact" type="button" disabled={busy} onClick={() => setAsking(true)} aria-label={`Ask to join ${group.name}`}>Ask to join</button>}
  </li>;
}

/**
 * The groups a student can join, with everything needed to decide, and their free times.
 * `path` is `/learning` for the student, `/guardian/students/:id` for a guardian.
 */
export function OpenGroups({ path, canAct }: { path: string; canAct: boolean }) {
  const url = `${process.env.NEXT_PUBLIC_API_URL ?? '/api'}/v1${path}`;
  const [data, setData] = useState<OpenGroupsResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void apiFetch(`${url}/groups`, { credentials: 'include' }).then(async (response) => {
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message);
      setData(payload as OpenGroupsResponse);
    }).catch((error: unknown) => setNotice({ ok: false, text: (error instanceof Error && error.message) || 'The groups could not be loaded.' }));
  }, [url]);

  async function send(method: 'POST' | 'DELETE' | 'PUT', route: string, body: unknown, success: string) {
    setBusy(true);
    setNotice(null);
    try {
      const response = await apiFetch(`${url}${route}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'The change could not be saved.');
      setData(payload as OpenGroupsResponse);
      setNotice({ ok: true, text: success });
      return true;
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : 'The change could not be saved.' });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const free: AvailabilitySlot[] = data?.availability ?? [];
  const { list, pageItems } = useClientList<OpenGroup, { subject: string; show: string }>(data?.groups ?? [], {
    text: (group) => `${group.name} ${subject(group)} ${group.level ? levelLabels[group.level] : 'all levels'} ${group.slots.map((slot) => `${weekdays[slot.weekday]} ${slot.startTime}`).join(' ')}`,
    filters: {
      subject: (group, value) => subject(group) === value,
      show: (group, value) => value === 'requested' ? group.request === 'pending'
        : value === 'level' ? group.level === null || group.level === data?.estimatedLevel
        : fitsAvailability(group.slots, free),
    },
    initialFilters: { subject: 'all', show: 'all' },
    pageSize: 6,
  });

  const feedback = notice ? <p className={`class-notice service-notice ${notice.ok ? 'class-notice-success' : 'class-notice-error'}`} role={notice.ok ? 'status' : 'alert'}>{notice.text}</p> : null;
  if (!data) return feedback ?? <p role="status">Loading the groups…</p>;
  const oneToOne = data.track === 'training' && data.preferredFormat === 'individual';
  const subjects = [...new Set(data.groups.map(subject))];

  return <>
    {feedback}
    <section className="dashboard-section" aria-labelledby="open-groups-title">
      <p className="dashboard-card-label">Open groups</p>
      <h2 id="open-groups-title">Groups you can join</h2>
      {oneToOne ? <p className="class-notice">One-to-one lessons were chosen, so there is no group to join. Share the free times below: the teacher will propose a timetable.</p> : <>
        <p className="teacher-muted">Session times are shown in the academy&apos;s time zone ({data.timeZone}). Nothing is booked until the teacher accepts the request.</p>
        {data.groups.length > 1 ? <ListToolbar list={list} placeholder="Name, level or day">
          {subjects.length > 1 ? <FilterSelect label="Service" value={list.filters.subject} options={[['all', 'All services'], ...subjects.map((item) => [item, item] as const)]} onChange={(value) => list.setFilter('subject', value)} /> : null}
          <FilterSelect label="Show" value={list.filters.show} options={[['all', 'All groups'], ...(data.track === 'training' && data.estimatedLevel ? [['level', 'My level']] as const : []), ...(free.length ? [['times', 'That fit my times']] as const : []), ['requested', 'Requested']]} onChange={(value) => list.setFilter('show', value)} />
        </ListToolbar> : null}
        {data.groups.length > 1 ? <ListSummary list={list} noun="group" /> : null}
        {pageItems.length ? <ul className="class-cards">{pageItems.map((group) => <GroupCard key={group.id} group={group} data={data} canAct={canAct} busy={busy}
            onAsk={(message) => send('POST', `/groups/${group.id}/request`, { message }, `Request sent for ${group.name}. The answer will appear in the notifications.`)}
            onWithdraw={() => void send('DELETE', `/groups/${group.id}/request`, undefined, 'Request withdrawn.')} />)}</ul>
          : <ListEmpty list={list} title="No open group at the moment" text="Share the free times below: the teacher will see them when creating a new group." />}
        <Pagination list={list} label="Group pages" />
      </>}
    </section>

    <section className="dashboard-section" aria-labelledby="free-times-title">
      <p className="dashboard-card-label">Availability</p>
      <h2 id="free-times-title">When are you free?</h2>
      {canAct ? <AvailabilityEditor value={free} timeZone={data.timeZone} busy={busy} onSave={(slots) => send('PUT', '/availability', { slots }, 'Free times saved. The teacher can see them now.')} />
        : <p>{free.length ? availabilityText(free) : 'Not filled in yet. The student can add them from their own account.'}</p>}
    </section>
  </>;
}
