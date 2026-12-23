'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import { formatDinars, type TeacherCreditRow, type TeacherCreditsResponse } from '@yassmine/shared';
import { balanceText, balanceTone, creditKey, creditLabel } from '../../../components/credits-view';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../../components/list-controls';
import { useTeacherDashboard } from '../components/teacher-dashboard-provider';
import { t } from '@/lib/i18n';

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
    <section className="dashboard-hero"><p className="home-eyebrow">{t('Credits')}</p><h1>{t('Sessions left for each student.')}</h1><p>{t('One session uses one credit when it ends. Open a student to record a payment.')}</p></section>
    <section className="dashboard-section" aria-label={t('Student credits')}>
      {failed ? <p className="class-notice class-notice-error" role="alert">{t('The credits could not be loaded. Refresh the page.')}</p> : !rows ? <p role="status">{t('Loading the credits…')}</p> : <>
        {owed.length ? <p className="class-notice class-notice-warning">{t('{count} session(s) to pay, about {formatDinars} at the current prices.', { count: owed.reduce((sum, row) => sum - row.balance, 0), formatDinars: formatDinars(amount) })}</p> : null}
        <ListToolbar list={list} placeholder={t('Student or service')}>
          <FilterSelect label={t('Balance')} value={list.filters.state} options={[['all', t('All')], ['owed', t('To pay')], ['low', t('0 or 1 left')], ['good', t('2 or more left')]]} onChange={(value) => list.setFilter('state', value)} />
          {kinds.size > 1 ? <FilterSelect label={t('For')} value={list.filters.kind} options={[['all', t('Everything')], ...kinds]} onChange={(value) => list.setFilter('kind', value)} /> : null}
        </ListToolbar>
        <ListSummary list={list} noun="balance" />
        {pageItems.length ? <ul className="teacher-lesson-list">{pageItems.map((row) => <li key={`${row.student.id}-${creditKey(row)}`}>
          <div><strong><a href={`/teacher/dashboard/students/${row.student.id}#credits`}>{row.student.name}</a></strong><span>{creditLabel(row)}{row.inClass ? '' : t(' · not in a class now')}</span></div>
          <span className={`credit-balance ${balanceTone(row.balance)}`}>{balanceText(row)}</span>
          <a className="text-button" href={`/teacher/dashboard/students/${row.student.id}#credits`} aria-label={t('Record a payment for {name}', { name: row.student.name })}>{t('Record a payment')}</a>
        </li>)}</ul> : <ListEmpty list={list} title={t('No balance yet')} text={t('Students appear here once they are in a class.')} />}
        <Pagination list={list} label={t('Credit pages')} />
      </>}
    </section>
  </>;
}
