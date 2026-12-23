'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ClassCandidatesResponse } from '@yassmine/shared';
import { availabilityText } from '../../../components/availability';
import { levelLabels } from '../../../components/track-fields';
import { ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../../components/list-controls';
import { t } from '@/lib/i18n';

type Candidate = ClassCandidatesResponse['students'][number];

export const candidateDetail = (student: Candidate) => student.estimatedLevel ? levelLabels[student.estimatedLevel] : t('level test pending');

/** The students waiting for a class like the one being created. `query` is null until the class type is complete. */
export function CandidatePicker({ url, query, max, selected, onChange }: {
  url: string;
  query: string | null;
  max: number;
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const [loaded, setLoaded] = useState<{ query: string; students: Candidate[] } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (query === null) return;
    // A slow answer for a previous choice must not replace the current one.
    let current = true;
    setError('');
    void apiFetch(`${url}?${query}`, { credentials: 'include' }).then(async (response) => {
      if (!response.ok) throw new Error();
      const payload = await response.json() as ClassCandidatesResponse;
      if (current) setLoaded({ query, students: payload.students });
    }).catch(() => { if (current) setError(t('The waiting students could not be loaded. You can still create the class and add them later.')); });
    return () => { current = false; };
  }, [url, query]);

  const students = loaded && loaded.query === query ? loaded.students : null;
  const { list, pageItems } = useClientList<Candidate, Record<string, string>>(students ?? [], {
    text: (student) => `${student.name} ${student.email ?? ''} ${candidateDetail(student)}`, pageSize: 8,
  });

  if (query === null) return <p className="teacher-muted">{t('Choose the service first to see the students who want it.')}</p>;
  if (error) return <p className="class-notice class-notice-warning" role="alert">{error}</p>;
  if (!students) return <p className="teacher-muted" role="status">{t('Loading students…')}</p>;
  if (!students.length) return <p className="teacher-muted">{t('No student is waiting for this kind of class. You can create it now and add students later.')}</p>;
  return <div className="candidate-picker">
    <p className="teacher-muted">{t('{students} student{v2} waiting for this kind of class. {selected} of {max} place{v8} selected.', { students: students.length, v2: students.length > 1 ? 's are' : ' is', selected: selected.length, max, v8: max > 1 ? 's' : '' })}</p>
    {students.length > 8 ? <><ListToolbar list={list} placeholder={t('Name, email or level')} /><ListSummary list={list} noun="student" /></> : null}
    {pageItems.length ? <ul className="member-list">{pageItems.map((student) => {
      const checked = selected.includes(student.id);
      return <li key={student.id}><label className="candidate-option">
        <input type="checkbox" checked={checked} disabled={!checked && selected.length >= max} onChange={() => onChange(checked ? selected.filter((id) => id !== student.id) : [...selected, student.id])} />
        <span><strong>{student.name}</strong><small>{candidateDetail(student)} · {student.email}</small>{student.availability.length ? <small>{t('Free: {availabilityText}', { availabilityText: availabilityText(student.availability) })}</small> : null}</span>
      </label></li>;
    })}</ul> : <ListEmpty list={list} title={t('No student')} text="" />}
    <Pagination list={list} label={t('Waiting student pages')} />
  </div>;
}
