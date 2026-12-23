'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState, type FormEvent } from 'react';
import { formatDinars, parseDinars, schoolStages, type ApiError, type SchoolStage, type ServiceCatalogueResponse, type ServiceInput, type ServiceView } from '@yassmine/shared';
import { useTeacherDashboard } from '../components/teacher-dashboard-provider';
import { formatLabels, stageLabels } from '../../../components/track-fields';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../../components/list-controls';
import { t } from '@/lib/i18n';

type Draft = { id: string | null; name: string; description: string; group: string; individual: string };
const emptyDraft: Draft = { id: null, name: '', description: '', group: '', individual: '' };
const amountText = (millimes: number | null) => millimes === null ? '' : String(millimes / 1000);
const priceHelp = 'Enter prices in dinars, for example 30 or 32.5.';

function errorMessage(payload: unknown, fallback: string) {
  const error = (payload as ApiError | null)?.error;
  return Object.values(error?.fields ?? {}).flat()[0] ?? error?.message ?? fallback;
}

function supportText(result: ServiceCatalogueResponse) {
  return Object.fromEntries(schoolStages.map((stage) => [stage, amountText(result.supportPrices[stage])])) as Record<SchoolStage, string>;
}

export default function ServicesPage() {
  const { apiBaseUrl } = useTeacherDashboard();
  const base = `${apiBaseUrl}/v1/teacher`;
  const [data, setData] = useState<ServiceCatalogueResponse | null>(null);
  const [support, setSupport] = useState<Record<SchoolStage, string> | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void apiFetch(`${base}/services`, { credentials: 'include' }).then(async (response) => {
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(errorMessage(payload, t('Services could not be loaded.')));
      setData(payload as ServiceCatalogueResponse);
      setSupport(supportText(payload as ServiceCatalogueResponse));
    }).catch((error: unknown) => setNotice({ ok: false, text: error instanceof Error ? error.message : t('Services could not be loaded.') }));
  }, [base]);

  async function send(method: 'POST' | 'PUT', path: string, body: unknown, success: string) {
    setBusy(true);
    setNotice(null);
    try {
      const response = await apiFetch(`${base}${path}`, {
        method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(errorMessage(payload, t('The change could not be saved.')));
      setData(payload as ServiceCatalogueResponse);
      setNotice({ ok: true, text: success });
      return payload as ServiceCatalogueResponse;
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : t('The change could not be saved.') });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function saveService(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const group = draft.group.trim() ? parseDinars(draft.group) : null;
    const individual = draft.individual.trim() ? parseDinars(draft.individual) : null;
    if (group === undefined || individual === undefined) return setNotice({ ok: false, text: t(priceHelp) });
    if (group === null && individual === null) return setNotice({ ok: false, text: t('Give at least one price: group or one-to-one.') });
    const body: ServiceInput = { name: draft.name, description: draft.description, prices: { group, individual } };
    const saved = draft.id
      ? await send('PUT', `/services/${draft.id}`, body, t('Service saved.'))
      : await send('POST', '/services', body, t('Service added.'));
    if (saved) setDraft(null);
  }

  async function saveSupport(event: FormEvent) {
    event.preventDefault();
    if (!support) return;
    const amounts = Object.fromEntries(schoolStages.map((stage) => [stage, parseDinars(support[stage])]));
    if (Object.values(amounts).some((amount) => amount === undefined)) return setNotice({ ok: false, text: t(priceHelp) });
    const saved = await send('PUT', '/support-prices', amounts, t('School support prices saved.'));
    if (saved) setSupport(supportText(saved));
  }

  function edit(service: ServiceView) {
    setNotice(null);
    setDraft({ id: service.id, name: service.name, description: service.description, group: amountText(service.prices.group), individual: amountText(service.prices.individual) });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const { list, pageItems } = useClientList<ServiceView, { state: string; format: string }>(data?.services ?? [], {
    text: (service) => `${service.name} ${service.description}`,
    filters: {
      state: (service, value) => value === 'all' || service.archived === (value === 'archived'),
      format: (service, value) => value === 'all' || service.prices[value as 'group' | 'individual'] !== null,
    },
    initialFilters: { state: 'active', format: 'all' },
    pageSize: 9,
  });

  // Sticky (globals.css), so it stays visible from the support form at the bottom of the page.
  const feedback = notice ? <p className={`class-notice service-notice ${notice.ok ? 'class-notice-success' : 'class-notice-error'}`} role={notice.ok ? 'status' : 'alert'}>{notice.text}</p> : null;
  if (!data || !support) return feedback ?? <p role="status">{t('Loading services…')}</p>;

  return <>
    <section className="dashboard-hero class-page-hero">
      <div><p className="home-eyebrow">{t('Services')}</p><h1>{t('What you teach, and its price.')}</h1><p>{t('Prices are for one session and one student. When you change a price, the old one stays in the history.')}</p></div>
      {!draft ? <button className="register-button compact" type="button" onClick={() => { setNotice(null); setDraft(emptyDraft); }}>{t('Add a service')}</button> : null}
    </section>
    {feedback}

    {draft ? <section className="dashboard-section class-panel" aria-labelledby="service-form-title">
      <h2 id="service-form-title">{draft.id ? t('Edit the service') : t('New service')}</h2>
      <form className="class-form" onSubmit={(event) => void saveService(event)}>
        <label>{t('Name')}<input required minLength={2} maxLength={80} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
        <label>{t('What it covers')}<small>{t('One topic per line.')}</small><textarea rows={5} maxLength={1000} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
        <div className="class-form-row">
          <label>{t('Small group, per session (DT)')}<input inputMode="decimal" placeholder={t('Not offered')} value={draft.group} onChange={(event) => setDraft({ ...draft, group: event.target.value })} /></label>
          <label>{t('One-to-one, per session (DT)')}<input inputMode="decimal" placeholder={t('Not offered')} value={draft.individual} onChange={(event) => setDraft({ ...draft, individual: event.target.value })} /></label>
        </div>
        <p className="teacher-muted">{t('Leave a price empty if you do not offer that format.')}</p>
        <div className="service-actions">
          <button className="register-button compact" type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save service')}</button>
          <button className="text-button" type="button" disabled={busy} onClick={() => setDraft(null)}>{t('Cancel')}</button>
        </div>
      </form>
    </section> : null}

    <section className="dashboard-section" aria-labelledby="services-title">
      <p className="dashboard-card-label">{t('English course')}</p>
      <h2 id="services-title">{t('Services')}</h2>
      <ListToolbar list={list} placeholder={t('Name or topic')}>
        <FilterSelect label={t('State')} value={list.filters.state} options={[['active', t('Active')], ['archived', t('Archived')], ['all', t('All')]]} onChange={(value) => list.setFilter('state', value)} />
        <FilterSelect label={t('Format')} value={list.filters.format} options={[['all', t('All formats')], ['group', formatLabels.group], ['individual', formatLabels.individual]]} onChange={(value) => list.setFilter('format', value)} />
      </ListToolbar>
      <ListSummary list={list} noun="service" />
      {pageItems.length ? <ul className="class-cards">{pageItems.map((service) => <li className={`class-card${service.archived ? ' class-card-archived' : ''}`} key={service.id}>
        {service.archived ? <div className="class-card-header"><span className="class-chip">{t('Archived')}</span></div> : null}
        <h3>{service.name}</h3>
        {service.description ? <ul className="service-topics">{service.description.split('\n').filter((line) => line.trim()).map((line, index) => <li key={index}>{line}</li>)}</ul> : null}
        <div className="class-card-footer">
          <span>{formatLabels.group}<strong>{service.prices.group === null ? t('Not offered') : formatDinars(service.prices.group)}</strong></span>
          <span>{formatLabels.individual}<strong>{service.prices.individual === null ? t('Not offered') : formatDinars(service.prices.individual)}</strong></span>
        </div>
        {service.waiting.group + service.waiting.individual ? <p className="service-waiting">{t('Waiting for a class: {v1}', { v1: [service.waiting.group ? t('{group} in group', { group: service.waiting.group }) : '', service.waiting.individual ? t('{individual} one-to-one', { individual: service.waiting.individual }) : ''].filter(Boolean).join(', ') })}</p> : null}
        <div className="service-actions">
          <button className="text-button" type="button" disabled={busy} onClick={() => edit(service)} aria-label={t('Edit {name}', { name: service.name })}>{t('Edit')}</button>
          {service.archived
            ? <button className="link-button" type="button" disabled={busy} onClick={() => void send('POST', `/services/${service.id}/restore`, null, t('{name} is active again.', { name: service.name }))} aria-label={t('Restore {name}', { name: service.name })}>{t('Restore')}</button>
            : <button className="link-button danger" type="button" disabled={busy} onClick={() => void send('POST', `/services/${service.id}/archive`, null, t('{name} is archived. You can restore it at any time.', { name: service.name }))} aria-label={t('Archive {name}', { name: service.name })}>{t('Archive')}</button>}
        </div>
      </li>)}</ul> : <ListEmpty list={list} title={t('No service yet')} text={t('Add your first English course service.')} />}
      <Pagination list={list} label={t('Service pages')} />
    </section>

    <section className="dashboard-section" aria-labelledby="support-prices-title">
      <p className="dashboard-card-label">{t('School support')}</p>
      <h2 id="support-prices-title">{t('Prices by school level')}</h2>
      <p className="teacher-muted">{t('School support is always in a group. The student’s school level sets the price.')}</p>
      <form className="class-form" onSubmit={(event) => void saveSupport(event)}>
        <div className="class-form-row">
          {schoolStages.map((stage) => <label key={stage}>{stageLabels[stage]} {t('(DT)')}<small>{t('{v0} waiting for a class', { v0: data.supportWaiting[stage] })}</small><input required inputMode="decimal" value={support[stage]} onChange={(event) => setSupport({ ...support, [stage]: event.target.value })} /></label>)}
        </div>
        <div className="service-actions"><button className="register-button compact" type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save prices')}</button></div>
      </form>
    </section>
  </>;
}
