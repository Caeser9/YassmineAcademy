'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { WaitingStudent, WaitingStudentsResponse } from '@yassmine/shared';
import { availabilityText } from '../../../components/availability';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../../components/list-controls';
import { formatLabels, levelLabels, stageLabels } from '../../../components/track-fields';
import { dateLocale, t } from '@/lib/i18n';

/** From two students, a group earns more than a one-to-one lesson: it is worth opening. */
const READY_FOR_GROUP = 2;

const kindKey = (item: WaitingStudent) => item.service ? `${item.service.id}-${item.format}` : item.schoolStage ?? '';
const kindLabel = (item: WaitingStudent) => item.service ? `${item.service.name} · ${formatLabels[item.format]}` : t('School support · {v0}', { v0: item.schoolStage ? stageLabels[item.schoolStage] : '' });
const createLink = (item: WaitingStudent) => `/teacher/dashboard/classes?${item.service
  ? new URLSearchParams({ track: 'training', format: item.format, service: item.service.id })
  : new URLSearchParams({ track: 'support', stage: item.schoolStage ?? '' })}`;

/** Who waits for a class, newest first, with their profile and a link to create the right class. Change `reloadKey` to load again. */
export function WaitingStudents({ apiBaseUrl, reloadKey = 0 }: { apiBaseUrl: string; reloadKey?: number }) {
  const [students, setStudents] = useState<WaitingStudent[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void apiFetch(`${apiBaseUrl}/v1/teacher/waiting-students`, { credentials: 'include' })
      .then(async (response) => { if (!response.ok) throw new Error(); setStudents((await response.json() as WaitingStudentsResponse).students); })
      .catch(() => setFailed(true));
  }, [apiBaseUrl, reloadKey]);

  const kinds = new Map<string, { label: string; count: number; ready: boolean; link: string }>();
  for (const item of students ?? []) {
    const count = (kinds.get(kindKey(item))?.count ?? 0) + 1;
    kinds.set(kindKey(item), { label: kindLabel(item), count, ready: item.format === 'individual' || count >= READY_FOR_GROUP, link: createLink(item) });
  }
  const { list, pageItems } = useClientList<WaitingStudent, { kind: string }>(students ?? [], {
    text: (item) => `${item.name} ${item.email ?? ''} ${kindLabel(item)} ${item.estimatedLevel ? levelLabels[item.estimatedLevel] : ''}`,
    filters: { kind: (item, value) => kindKey(item) === value },
    initialFilters: { kind: 'all' },
    pageSize: 6,
  });
  const chosen = kinds.get(list.filters.kind);

  if (failed) return <p className="class-notice class-notice-warning" role="alert">{t('The students waiting for a class could not be loaded. Refresh the page.')}</p>;
  if (!students?.length) return null;
  return <section className="dashboard-section" aria-labelledby="waiting-title">
    <p className="dashboard-card-label">{t('Waiting for a class')}</p>
    <h2 id="waiting-title">{t('Students without a class')}</h2>
    <ListToolbar list={list} placeholder={t('Name, service or level')}>
      <FilterSelect label={t('Waiting for')} value={list.filters.kind} options={[['all', t('Everything')], ...[...kinds].map(([key, kind]) => [key, `${kind.label} (${kind.count})`] as const)]} onChange={(value) => list.setFilter('kind', value)} />
    </ListToolbar>
    <ListSummary list={list} noun="request" />
    {chosen ? <p className="class-notice">{t('{count} student{plural} waiting for {label}', { count: chosen.count, plural: chosen.count > 1 ? 's' : '', label: chosen.label })}{chosen.ready ? t(': ready to open a class.') : t(': a group is worth opening from {READY_FOR_GROUP} students.', { READY_FOR_GROUP })} <a href={chosen.link}>{t('Create the class')}</a></p> : null}
    {pageItems.length ? <ul className="teacher-lesson-list">{pageItems.map((item) => <li key={`${item.id}-${kindKey(item)}`}>
      <div>
        <strong><a href={`/teacher/dashboard/students/${item.id}`}>{item.name}</a></strong>
        <span>{t('{kindLabel} · {v2} · since {v4}', { kindLabel: kindLabel(item), v2: item.estimatedLevel ? levelLabels[item.estimatedLevel] : t('level test pending'), v4: new Intl.DateTimeFormat(dateLocale(), { dateStyle: 'medium' }).format(new Date(item.since)) })}</span>
        {item.availability.length ? <span>{t('Free: {availabilityText}', { availabilityText: availabilityText(item.availability) })}</span> : null}
      </div>
      <div className="service-actions">
        <a className="text-button" href={`/teacher/dashboard/students/${item.id}`} aria-label={t('View the profile of {name}', { name: item.name })}>{t('View profile')}</a>
        {kinds.get(kindKey(item))?.ready ? <a className="text-button" href={createLink(item)} aria-label={t('Create a class for {kindLabel}', { kindLabel: kindLabel(item) })}>{t('Create a class')}</a> : null}
      </div>
    </li>)}</ul> : <ListEmpty list={list} title={t('No student')} text="" />}
    <Pagination list={list} label={t('Waiting student pages')} />
  </section>;
}
