'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, ClassRequestsResponse, ClassRequestView } from '@yassmine/shared';
import { availabilityText } from '../../../components/availability';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../../components/list-controls';
import { levelLabels } from '../../../components/track-fields';
import { formatTeacherDate } from './teacher-dashboard-provider';
import { t } from '@/lib/i18n';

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
    }).catch(() => setNotice({ ok: false, text: t('The requests to join your groups could not be loaded.') }));
  }, [url]);

  async function answer(request: ClassRequestView, decision: 'accept' | 'decline') {
    if (decision === 'decline' && !window.confirm(t('Decline {name} for {name_}? They will be told and cannot ask again for this group.', { name: request.student.name, name_: request.class.name }))) return;
    setBusy(request.id);
    setNotice(null);
    try {
      const response = await apiFetch(`${url}/${request.id}/${decision}`, { method: 'POST', credentials: 'include' });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('The answer could not be saved.'));
      setRequests((payload as ClassRequestsResponse).requests);
      setNotice({ ok: true, text: decision === 'accept' ? t('{name} joined {name_} and was told.', { name: request.student.name, name_: request.class.name }) : t('{name} was told that this group is not possible.', { name: request.student.name }) });
      if (decision === 'accept') onAccepted?.();
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : t('The answer could not be saved.') });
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
    <p className="dashboard-card-label">{t('To answer')}</p>
    <h2 id="class-requests-title">{t('Requests to join a group')}</h2>
    {notice ? <p className={`class-notice ${notice.ok ? 'class-notice-success' : 'class-notice-error'}`} role={notice.ok ? 'status' : 'alert'}>{notice.text}</p> : null}
    {(requests?.length ?? 0) > 3 ? <><ListToolbar list={list} placeholder={t('Student or group')}>
      {classes.length > 1 ? <FilterSelect label={t('Group')} value={list.filters.classId} options={[['all', t('All groups')], ...classes]} onChange={(value) => list.setFilter('classId', value)} /> : null}
    </ListToolbar><ListSummary list={list} noun="request" /></> : null}
    {pageItems.length ? <ul className="member-list">{pageItems.map((request) => <li key={request.id} className="request-row">
      <div>
        <strong><a href={`/teacher/dashboard/students/${request.student.id}`}>{request.student.name}</a> → <a href={`/teacher/dashboard/classes/${request.class.id}`}>{request.class.name}</a></strong>
        <span>{t('Level: {v1} (group: {v3}) · {v5} · {formatTeacherDate}', { v1: request.student.estimatedLevel ? levelLabels[request.student.estimatedLevel] : t('test pending'), v3: request.class.level ? levelLabels[request.class.level] : t('all levels'), v5: request.class.placesLeft ? t('{placesLeft} place{v1} left', { placesLeft: request.class.placesLeft, v1: request.class.placesLeft > 1 ? 's' : '' }) : t('group full'), formatTeacherDate: formatTeacherDate(request.createdAt, timeZone) })}</span>
        {request.student.learningGoal ? <span>{t('Goal: {learningGoal}', { learningGoal: request.student.learningGoal })}</span> : null}
        {request.student.availability.length ? <span>{t('Free: {availabilityText}', { availabilityText: availabilityText(request.student.availability) })}</span> : null}
        {request.message ? <span>“{request.message}”</span> : null}
      </div>
      <div className="service-actions">
        <button className="register-button compact" type="button" disabled={Boolean(busy) || !request.class.placesLeft} onClick={() => void answer(request, 'accept')} aria-label={t('Accept {name}', { name: request.student.name })}>{t('Accept')}</button>
        <a className="text-button" href={`/teacher/dashboard/students/${request.student.id}`} aria-label={t('View the profile of {name}', { name: request.student.name })}>{t('View profile')}</a>
        <button className="link-button danger" type="button" disabled={Boolean(busy)} onClick={() => void answer(request, 'decline')} aria-label={t('Decline {name}', { name: request.student.name })}>{t('Decline')}</button>
      </div>
    </li>)}</ul> : requests?.length ? <ListEmpty list={list} title={t('No request')} text="" />
      : requests && showEmpty ? <p className="teacher-muted">{t('No request to answer. Students can ask to join the groups marked “Open to requests”.')}</p> : null}
    <Pagination list={list} label={t('Request pages')} />
  </section>;
}
