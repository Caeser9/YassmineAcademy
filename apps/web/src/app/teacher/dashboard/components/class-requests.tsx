'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, ClassRequestsResponse, ClassRequestView } from '@yassmine/shared';
import { availabilityText } from '../../../components/availability';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../../components/list-controls';
import { levelLabels } from '../../../components/track-fields';
import { formatTeacherDate } from './teacher-dashboard-provider';

/** Students asking to join a group. Without a request, nothing is shown unless `showEmpty` is set. */
export function ClassRequests({ apiBaseUrl, timeZone, showEmpty = false, onAccepted }: { apiBaseUrl: string; timeZone: string; showEmpty?: boolean; onAccepted?: () => void }) {
  const url = `${apiBaseUrl}/v1/teacher/class-requests`;
  const [requests, setRequests] = useState<ClassRequestView[] | null>(null);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void apiFetch(url, { credentials: 'include' }).then(async (response) => {
      if (!response.ok) throw new Error();
      setRequests((await response.json() as ClassRequestsResponse).requests);
    }).catch(() => setNotice({ ok: false, text: 'The requests to join your groups could not be loaded.' }));
  }, [url]);

  async function answer(request: ClassRequestView, decision: 'accept' | 'decline') {
    if (decision === 'decline' && !window.confirm(`Decline ${request.student.name} for ${request.class.name}? They will be told and cannot ask again for this group.`)) return;
    setBusy(request.id);
    setNotice(null);
    try {
      const response = await apiFetch(`${url}/${request.id}/${decision}`, { method: 'POST', credentials: 'include' });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'The answer could not be saved.');
      setRequests((payload as ClassRequestsResponse).requests);
      setNotice({ ok: true, text: decision === 'accept' ? `${request.student.name} joined ${request.class.name} and was told.` : `${request.student.name} was told that this group is not possible.` });
      if (decision === 'accept') onAccepted?.();
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : 'The answer could not be saved.' });
    } finally {
      setBusy('');
    }
  }

  const classes = [...new Map((requests ?? []).map((request) => [request.class.id, request.class.name])).entries()];
  const { list, pageItems } = useClientList<ClassRequestView, { classId: string }>(requests ?? [], {
    text: (request) => `${request.student.name} ${request.student.email ?? ''} ${request.class.name} ${request.class.serviceName ?? ''}`,
    filters: { classId: (request, value) => request.class.id === value },
    initialFilters: { classId: 'all' },
    pageSize: 5,
  });

  if (!notice && !requests?.length && !(showEmpty && requests)) return null;
  return <section className="dashboard-section class-panel" aria-labelledby="class-requests-title">
    <p className="dashboard-card-label">To answer</p>
    <h2 id="class-requests-title">Requests to join a group</h2>
    {notice ? <p className={`class-notice ${notice.ok ? 'class-notice-success' : 'class-notice-error'}`} role={notice.ok ? 'status' : 'alert'}>{notice.text}</p> : null}
    {(requests?.length ?? 0) > 3 ? <><ListToolbar list={list} placeholder="Student or group">
      {classes.length > 1 ? <FilterSelect label="Group" value={list.filters.classId} options={[['all', 'All groups'], ...classes]} onChange={(value) => list.setFilter('classId', value)} /> : null}
    </ListToolbar><ListSummary list={list} noun="request" /></> : null}
    {pageItems.length ? <ul className="member-list">{pageItems.map((request) => <li key={request.id} className="request-row">
      <div>
        <strong><a href={`/teacher/dashboard/students/${request.student.id}`}>{request.student.name}</a> → <a href={`/teacher/dashboard/classes/${request.class.id}`}>{request.class.name}</a></strong>
        <span>Level: {request.student.estimatedLevel ? levelLabels[request.student.estimatedLevel] : 'test pending'} (group: {request.class.level ? levelLabels[request.class.level] : 'all levels'}) · {request.class.placesLeft ? `${request.class.placesLeft} place${request.class.placesLeft > 1 ? 's' : ''} left` : 'group full'} · {formatTeacherDate(request.createdAt, timeZone)}</span>
        {request.student.learningGoal ? <span>Goal: {request.student.learningGoal}</span> : null}
        {request.student.availability.length ? <span>Free: {availabilityText(request.student.availability)}</span> : null}
        {request.message ? <span>“{request.message}”</span> : null}
      </div>
      <div className="service-actions">
        <button className="register-button compact" type="button" disabled={Boolean(busy) || !request.class.placesLeft} onClick={() => void answer(request, 'accept')} aria-label={`Accept ${request.student.name}`}>Accept</button>
        <a className="text-button" href={`/teacher/dashboard/students/${request.student.id}`} aria-label={`View the profile of ${request.student.name}`}>View profile</a>
        <button className="link-button danger" type="button" disabled={Boolean(busy)} onClick={() => void answer(request, 'decline')} aria-label={`Decline ${request.student.name}`}>Decline</button>
      </div>
    </li>)}</ul> : requests?.length ? <ListEmpty list={list} title="No request" text="" />
      : requests && showEmpty ? <p className="teacher-muted">No request to answer. Students can ask to join the groups marked “Open to requests”.</p> : null}
    <Pagination list={list} label="Request pages" />
  </section>;
}
