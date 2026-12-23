'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ApiError, ListPage } from '@yassmine/shared';
import { lazyText, t } from '@/lib/i18n';

/*
 * Search, filters and pagination shared by every list of the platform.
 * - useServerList: the API filters and pages (lists that grow without limit: sessions, students, notifications).
 * - useClientList: the whole list is already loaded and filtered in the browser (short lists).
 * Both return the same state, rendered with ListToolbar, ListSummary and Pagination.
 */

type Filters = Record<string, string>;

export type ListState<F extends Filters> = {
  search: string;
  setSearch: (value: string) => void;
  filters: F;
  setFilter: <K extends keyof F>(key: K, value: F[K]) => void;
  page: number;
  setPage: (page: number) => void;
  /** Search or a filter differs from the defaults. */
  active: boolean;
  reset: () => void;
  total: number;
  pageSize: number;
  pages: number;
  loading: boolean;
};

function useListState<F extends Filters>(initialFilters: F) {
  const [search, setSearchValue] = useState('');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<F>(initialFilters);
  const [page, setPage] = useState(1);

  // Search after a short pause in typing.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery((current) => {
        const next = search.trim();
        if (next !== current) setPage(1);
        return next;
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const setFilter = useCallback(<K extends keyof F>(key: K, value: F[K]) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  }, []);
  const reset = useCallback(() => { setSearchValue(''); setQuery(''); setFilters(initialFilters); setPage(1); }, [initialFilters]);
  const active = Boolean(query || search.trim()) || Object.keys(initialFilters).some((key) => filters[key] !== initialFilters[key]);
  return { search, setSearch: setSearchValue, query, filters, setFilter, page, setPage, reset, active };
}

/**
 * A list filtered and paged by the API. `path` gets `q`, the filters (empty values are left out),
 * `page` and `pageSize` as query parameters; `toParams` can turn UI filters (a period) into API ones.
 * Change `reloadKey` to load the list again.
 */
export function useServerList<R extends ListPage, F extends Filters>(path: string | null, initialFilters: F, pageSize: number, options: { reloadKey?: number; toParams?: (filters: F) => Record<string, string | undefined> } = {}) {
  const state = useListState(initialFilters);
  const toParams = useRef(options.toParams);
  toParams.current = options.toParams;
  const [tick, setTick] = useState(0);
  const reloadKey = `${options.reloadKey ?? 0}-${tick}`;
  const reload = useCallback(() => setTick((current) => current + 1), []);
  const [data, setData] = useState<R | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const { query, filters, page } = state;

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    if (query) params.set('q', query);
    for (const [key, value] of Object.entries(toParams.current ? toParams.current(filters) : filters)) if (value) params.set(key, value);
    setLoading(true);
    void apiFetch(`${path}${path.includes('?') ? '&' : '?'}${params.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('The list could not be loaded.'));
        setData(payload as R);
        setError('');
      })
      .catch((caught: unknown) => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : t('The list could not be loaded.')); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [path, query, filters, page, pageSize, reloadKey]);

  // A page that no longer exists (items removed meanwhile): go back to the last one.
  useEffect(() => {
    if (data && data.total > 0 && page > Math.ceil(data.total / data.pageSize)) state.setPage(Math.ceil(data.total / data.pageSize));
  }, [data, page, state.setPage]);

  const total = data?.total ?? 0;
  const list: ListState<F> = { ...state, total, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)), loading };
  return { list, data, setData, error, reload };
}

/**
 * A list already loaded in full, filtered and paged in the browser. `text` gives the searchable
 * text of an item; each filter keeps an item for a value ('' or 'all' keeps everything).
 */
export function useClientList<T, F extends Filters>(items: T[], options: {
  text: (item: T) => string;
  filters?: { [K in keyof F]: (item: T, value: F[K]) => boolean };
  initialFilters?: F;
  pageSize: number;
}) {
  const state = useListState(options.initialFilters ?? ({} as F));
  const { text, filters: tests, pageSize } = options;
  const { query, filters, page } = state;
  const matches = useMemo(() => {
    const needle = normalize(query);
    return items.filter((item) => {
      if (needle && !normalize(text(item)).includes(needle)) return false;
      if (!tests) return true;
      return (Object.keys(tests) as (keyof F)[]).every((key) => {
        const value = filters[key];
        return !value || value === 'all' || tests[key](item, value);
      });
    });
  }, [items, query, filters, text, tests]);
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const current = Math.min(page, pages);
  const pageItems = matches.slice((current - 1) * pageSize, current * pageSize);
  const list: ListState<F> = { ...state, page: current, total: matches.length, pageSize, pages, loading: false };
  return { list, pageItems, matches };
}

/** Lower case without accents, so "eleve" finds "Élève". */
function normalize(value: string) {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

export function ListToolbar<F extends Filters>({ list, placeholder, label = t('Search'), children, searchable = true }: {
  list: ListState<F>;
  placeholder: string;
  label?: string;
  children?: ReactNode;
  searchable?: boolean;
}) {
  return <form className="lesson-filters" role="search" onSubmit={(event) => event.preventDefault()}>
    {searchable ? <label className="lesson-filter-search">
      <span>{label}</span>
      <input type="search" placeholder={placeholder} value={list.search} maxLength={80} onChange={(event) => list.setSearch(event.target.value)} />
    </label> : null}
    {children}
    {list.active ? <button className="link-button" type="button" onClick={list.reset}>{t('Clear filters')}</button> : null}
  </form>;
}

export function FilterSelect<V extends string>({ label, value, options, onChange }: {
  label: string;
  value: V;
  options: readonly (readonly [V, string])[];
  onChange: (value: V) => void;
}) {
  return <label>
    <span>{label}</span>
    <select value={value} onChange={(event) => onChange(event.target.value as V)}>
      {options.map(([optionValue, optionLabel]) => <option key={optionValue} value={optionValue}>{optionLabel}</option>)}
    </select>
  </label>;
}

/** "11–20 of 43 sessions", announced to screen readers when it changes. */
export function ListSummary<F extends Filters>({ list, noun, plural = `${noun}s` }: { list: ListState<F>; noun: string; plural?: string }) {
  const first = list.total ? (list.page - 1) * list.pageSize + 1 : 0;
  const last = Math.min(list.total, list.page * list.pageSize);
  return <p className="lesson-results-count" role="status" aria-live="polite">
    {list.total ? t('{first}–{last} of {total} {v3}', { first, last, total: list.total, v3: t(list.total > 1 ? plural : noun) }) : list.loading ? t('Loading…') : ''}
  </p>;
}

export function Pagination<F extends Filters>({ list, label }: { list: ListState<F>; label: string }) {
  if (list.pages <= 1) return null;
  return <nav className="lesson-pagination" aria-label={label}>
    <button className="text-button" type="button" disabled={list.page <= 1 || list.loading} onClick={() => list.setPage(list.page - 1)}>{t('← Previous')}</button>
    <span>{t('Page {page} of {pages}', { page: list.page, pages: list.pages })}</span>
    <button className="text-button" type="button" disabled={list.page >= list.pages || list.loading} onClick={() => list.setPage(list.page + 1)}>{t('Next →')}</button>
  </nav>;
}

/** Empty state that tells apart "nothing yet" from "nothing matches". */
export function ListEmpty<F extends Filters>({ list, title, text }: { list: ListState<F>; title: string; text: ReactNode }) {
  return <article className="dashboard-empty">
    {list.active
      ? <><h3>{t('Nothing matches')}</h3><p>{t('Try another search or')} <button className="link-button" type="button" onClick={list.reset}>{t('clear the filters')}</button>.</p></>
      : <><h3>{title}</h3><p>{text}</p></>}
  </article>;
}

/** Period boundaries in the viewer's own time zone (the browser's), for date filters. */
export type Period = 'all' | 'today' | 'week' | 'month';
export const upcomingPeriods = lazyText([['all', 'Any time'], ['today', 'Today'], ['week', 'Next 7 days'], ['month', 'Next 30 days']] as const);
export const pastPeriods = lazyText([['all', 'Any time'], ['today', 'Today'], ['week', 'Last 7 days'], ['month', 'Last 30 days']] as const);
export function periodRange(period: string, direction: 'upcoming' | 'past'): { from?: string; to?: string } {
  if (period !== 'today' && period !== 'week' && period !== 'month') return {};
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = period === 'today' ? 1 : period === 'week' ? 7 : 30;
  if (direction === 'upcoming' || period === 'today') {
    const end = new Date(startOfToday);
    end.setDate(end.getDate() + days);
    return { from: startOfToday.toISOString(), to: end.toISOString() };
  }
  const start = new Date(startOfToday);
  start.setDate(start.getDate() - days + 1);
  const end = new Date(startOfToday);
  end.setDate(end.getDate() + 1);
  return { from: start.toISOString(), to: end.toISOString() };
}
