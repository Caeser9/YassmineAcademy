'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState, type ReactNode } from 'react';
import { formatDinars, type ApiError, type CreditBalance, type CreditBalancesResponse, type CreditEntry, type CreditEntryListResponse } from '@yassmine/shared';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useServerList } from './list-controls';
import { formatLabels, stageLabels } from './track-fields';
import { dateLocale, t } from '@/lib/i18n';

export const creditLabel = (item: Pick<CreditBalance, 'service' | 'format' | 'schoolStage'>) => item.service
  ? `${item.service.name} · ${formatLabels[item.format]}` : t('School support · {v0}', { v0: item.schoolStage ? stageLabels[item.schoolStage] : '' });
export const creditKey = (item: Pick<CreditBalance, 'service' | 'format' | 'schoolStage'>) => `${item.service?.id ?? item.schoolStage}-${item.format}`;

/** "3 sessions left", "No session left" or "2 sessions to pay (60 DT)". */
export function balanceText(item: Pick<CreditBalance, 'balance' | 'priceMillimes'>) {
  const count = Math.abs(item.balance);
  const sessions = t('{count} session{v1}', { count, v1: count > 1 ? 's' : '' });
  if (item.balance > 0) return t('{sessions} left', { sessions });
  if (item.balance === 0) return t('No session left');
  return t('{sessions} to pay{v1}', { sessions, v1: item.priceMillimes ? ` (${formatDinars(count * item.priceMillimes)})` : '' });
}
export const balanceTone = (balance: number) => balance < 0 ? 'credit-owed' : balance <= 1 ? 'credit-low' : 'credit-good';

function entryTitle(entry: CreditEntry) {
  if (entry.kind === 'payment') return entry.sessions > 0 ? t('Payment confirmed') : t('Payment cancelled');
  if (entry.kind === 'session') return entry.sessions < 0 ? t('Session: {v0}', { v0: entry.className ?? t('class') }) : t('Session given back: {v0}', { v0: entry.className ?? t('class') });
  return entry.sessions > 0 ? t('Sessions added by the teacher') : t('Sessions removed by the teacher');
}

/**
 * Sessions left for each service, and the history. `path` is `/learning` or
 * `/teacher/students/:id`; `children` adds the teacher's form.
 */
export function CreditsView({ path, timeZone, children }: {
  path: string; timeZone: string; children?: (balances: CreditBalance[], onSaved: (balances: CreditBalance[]) => void) => ReactNode;
}) {
  const url = `${process.env.NEXT_PUBLIC_API_URL ?? '/api'}/v1${path}/credits`;
  const [balances, setBalances] = useState<CreditBalance[] | null>(null);
  const [failed, setFailed] = useState('');
  const { list, data, error, reload } = useServerList<CreditEntryListResponse, { kind: string }>(`${url}/entries`, { kind: 'all' }, 10);
  useEffect(() => {
    void apiFetch(url, { credentials: 'include' }).then(async (response) => {
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message);
      setBalances((payload as CreditBalancesResponse).balances);
    }).catch((caught: unknown) => setFailed((caught instanceof Error && caught.message) || t('The credits could not be loaded.')));
  }, [url]);
  const date = (value: string) => new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(value));

  return <>
    <section className="dashboard-section" id="credits" aria-labelledby="credits-title">
      <p className="dashboard-card-label">{t('Credits')}</p>
      <h2 id="credits-title">{t('Sessions left')}</h2>
      {failed ? <p className="class-notice class-notice-error" role="alert">{failed}</p> : !balances ? <p role="status">{t('Loading the credits…')}</p>
        : balances.length ? <ul className="credit-cards">{balances.map((item) => <li key={creditKey(item)}>
            <strong>{creditLabel(item)}</strong>
            {item.sessionsTotal !== undefined ? <span className="credit-balance">{item.sessionsCompleted ?? 0}/{item.sessionsTotal} {t('sessions completed')}</span> : null}
            <span className={`credit-balance ${balanceTone(item.balance)}`}>{balanceText(item)}</span>
            {item.priceMillimes ? <small>{t('{formatDinars} per session', { formatDinars: formatDinars(item.priceMillimes) })}</small> : null}
          </li>)}</ul>
        : <p className="teacher-muted">{t('Nothing yet. Choose school support or an English service first.')}</p>}
      <p className="teacher-muted">{t('One session uses one credit when it ends. An absence announced in time is free.')}</p>
      {balances && children ? children(balances, (next) => { setBalances(next); reload(); }) : null}
    </section>
    <section className="dashboard-section" aria-labelledby="credit-history-title">
      <p className="dashboard-card-label">{t('History')}</p>
      <h2 id="credit-history-title">{t('Credits added and used')}</h2>
      <ListToolbar list={list} placeholder={t('Class, service or note')}>
        <FilterSelect label={t('Show')} value={list.filters.kind} options={[['all', t('Everything')], ['added', t('Payments and corrections')], ['session', t('Sessions')]]} onChange={(value) => list.setFilter('kind', value)} />
      </ListToolbar>
      {error ? <p className="class-notice class-notice-error" role="alert">{error}</p> : null}
      <ListSummary list={list} noun="line" />
      {data?.entries.length ? <ul className={`teacher-lesson-list${list.loading ? ' is-loading' : ''}`}>{data.entries.map((entry) => <li key={entry.id}>
        <div>
          <strong>{entryTitle(entry)}</strong>
          <span>{entry.serviceName ? `${entry.serviceName} · ${formatLabels[entry.format]}` : t('School support · {v0}', { v0: entry.schoolStage ? stageLabels[entry.schoolStage] : '' })} · {entry.lessonStartsAt ? t('session of {date}', { date: date(entry.lessonStartsAt) }) : date(entry.createdAt)}</span>
          {entry.note ? <span>{entry.note}</span> : null}
        </div>
        <span className={`credit-balance ${entry.sessions > 0 ? 'credit-good' : 'credit-used'}`}>{entry.sessions > 0 ? '+' : '−'}{Math.abs(entry.sessions)}</span>
      </li>)}</ul> : data && !list.loading ? <ListEmpty list={list} title={t('Nothing yet')} text={t('Added credits and finished sessions appear here.')} /> : null}
      <Pagination list={list} label={t('Credit history pages')} />
    </section>
  </>;
}
