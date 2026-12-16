'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { WaitingStudent, WaitingStudentsResponse } from '@yassmine/shared';
import { availabilityText } from '../../../components/availability';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../../components/list-controls';
import { formatLabels, levelLabels, stageLabels } from '../../../components/track-fields';

/** From two students, a group earns more than a one-to-one lesson: it is worth opening. */
const READY_FOR_GROUP = 2;

const kindKey = (item: WaitingStudent) => item.service ? `${item.service.id}-${item.format}` : item.schoolStage ?? '';
const kindLabel = (item: WaitingStudent) => item.service ? `${item.service.name} · ${formatLabels[item.format]}` : `School support · ${item.schoolStage ? stageLabels[item.schoolStage] : ''}`;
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

  if (failed) return <p className="class-notice class-notice-warning" role="alert">The students waiting for a class could not be loaded. Refresh the page.</p>;
  if (!students?.length) return null;
  return <section className="dashboard-section" aria-labelledby="waiting-title">
    <p className="dashboard-card-label">Waiting for a class</p>
    <h2 id="waiting-title">Students without a class</h2>
    <ListToolbar list={list} placeholder="Name, service or level">
      <FilterSelect label="Waiting for" value={list.filters.kind} options={[['all', 'Everything'], ...[...kinds].map(([key, kind]) => [key, `${kind.label} (${kind.count})`] as const)]} onChange={(value) => list.setFilter('kind', value)} />
    </ListToolbar>
    <ListSummary list={list} noun="request" />
    {chosen ? <p className="class-notice">{chosen.count} student{chosen.count > 1 ? 's' : ''} waiting for {chosen.label}{chosen.ready ? ': ready to open a class.' : `: a group is worth opening from ${READY_FOR_GROUP} students.`} <a href={chosen.link}>Create the class</a></p> : null}
    {pageItems.length ? <ul className="teacher-lesson-list">{pageItems.map((item) => <li key={`${item.id}-${kindKey(item)}`}>
      <div>
        <strong><a href={`/teacher/dashboard/students/${item.id}`}>{item.name}</a></strong>
        <span>{kindLabel(item)} · {item.estimatedLevel ? levelLabels[item.estimatedLevel] : 'level test pending'} · since {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(item.since))}</span>
        {item.availability.length ? <span>Free: {availabilityText(item.availability)}</span> : null}
      </div>
      <div className="service-actions">
        <a className="text-button" href={`/teacher/dashboard/students/${item.id}`} aria-label={`View the profile of ${item.name}`}>View profile</a>
        {kinds.get(kindKey(item))?.ready ? <a className="text-button" href={createLink(item)} aria-label={`Create a class for ${kindLabel(item)}`}>Create a class</a> : null}
      </div>
    </li>)}</ul> : <ListEmpty list={list} title="No student" text="" />}
    <Pagination list={list} label="Waiting student pages" />
  </section>;
}
