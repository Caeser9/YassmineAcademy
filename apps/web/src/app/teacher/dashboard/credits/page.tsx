'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import { formatDinars, type TeacherCreditRow, type TeacherCreditsResponse } from '@yassmine/shared';
import { balanceText, balanceTone, creditKey, creditLabel } from '../../../components/credits-view';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../../components/list-controls';
import { useTeacherDashboard } from '../components/teacher-dashboard-provider';

export default function TeacherCreditsPage() {
  const { apiBaseUrl } = useTeacherDashboard();
  const [rows, setRows] = useState<TeacherCreditRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void apiFetch(`${apiBaseUrl}/v1/teacher/credits`, { credentials: 'include' })
      .then(async (response) => { if (!response.ok) throw new Error(); setRows((await response.json() as TeacherCreditsResponse).rows); })
      .catch(() => setFailed(true));
  }, [apiBaseUrl]);

  const kinds = new Map((rows ?? []).map((row) => [creditKey(row), creditLabel(row)]));
  const { list, pageItems } = useClientList<TeacherCreditRow, { state: string; kind: string }>(rows ?? [], {
    text: (row) => `${row.student.name} ${row.student.email ?? ''} ${creditLabel(row)}`,
    filters: {
      state: (row, value) => value === 'owed' ? row.balance < 0 : value === 'low' ? row.balance === 0 || row.balance === 1 : row.balance > 1,
      kind: (row, value) => creditKey(row) === value,
    },
    initialFilters: { state: 'all', kind: 'all' },
    pageSize: 15,
  });
  const owed = (rows ?? []).filter((row) => row.balance < 0);
  const amount = owed.reduce((sum, row) => sum - row.balance * (row.priceMillimes ?? 0), 0);

  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">Credits</p><h1>Sessions left for each student.</h1><p>One session uses one credit when it ends. Open a student to add the sessions they paid.</p></section>
    <section className="dashboard-section" aria-label="Student credits">
      {failed ? <p className="class-notice class-notice-error" role="alert">The credits could not be loaded. Refresh the page.</p> : !rows ? <p role="status">Loading the credits…</p> : <>
        {owed.length ? <p className="class-notice class-notice-warning">{owed.reduce((sum, row) => sum - row.balance, 0)} session(s) to pay, about {formatDinars(amount)} at the current prices.</p> : null}
        <ListToolbar list={list} placeholder="Student or service">
          <FilterSelect label="Balance" value={list.filters.state} options={[['all', 'All'], ['owed', 'To pay'], ['low', '0 or 1 left'], ['good', '2 or more left']]} onChange={(value) => list.setFilter('state', value)} />
          {kinds.size > 1 ? <FilterSelect label="For" value={list.filters.kind} options={[['all', 'Everything'], ...kinds]} onChange={(value) => list.setFilter('kind', value)} /> : null}
        </ListToolbar>
        <ListSummary list={list} noun="balance" />
        {pageItems.length ? <ul className="teacher-lesson-list">{pageItems.map((row) => <li key={`${row.student.id}-${creditKey(row)}`}>
          <div><strong><a href={`/teacher/dashboard/students/${row.student.id}#credits`}>{row.student.name}</a></strong><span>{creditLabel(row)}{row.inClass ? '' : ' · not in a class now'}</span></div>
          <span className={`credit-balance ${balanceTone(row.balance)}`}>{balanceText(row)}</span>
          <a className="text-button" href={`/teacher/dashboard/students/${row.student.id}#credits`} aria-label={`Add sessions for ${row.student.name}`}>Add sessions</a>
        </li>)}</ul> : <ListEmpty list={list} title="No balance yet" text="Students appear here once they are in a class." />}
        <Pagination list={list} label="Credit pages" />
      </>}
    </section>
  </>;
}
