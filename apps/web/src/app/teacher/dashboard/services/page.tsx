'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState, type FormEvent } from 'react';
import { formatDinars, parseDinars, schoolStages, type ApiError, type SchoolStage, type ServiceCatalogueResponse, type ServiceInput, type ServiceView } from '@yassmine/shared';
import { useTeacherDashboard } from '../components/teacher-dashboard-provider';
import { formatLabels, stageLabels } from '../../../components/track-fields';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useClientList } from '../../../components/list-controls';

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
      if (!response.ok) throw new Error(errorMessage(payload, 'Services could not be loaded.'));
      setData(payload as ServiceCatalogueResponse);
      setSupport(supportText(payload as ServiceCatalogueResponse));
    }).catch((error: unknown) => setNotice({ ok: false, text: error instanceof Error ? error.message : 'Services could not be loaded.' }));
  }, [base]);

  async function send(method: 'POST' | 'PUT', path: string, body: unknown, success: string) {
    setBusy(true);
    setNotice(null);
    try {
      const response = await apiFetch(`${base}${path}`, {
        method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(errorMessage(payload, 'The change could not be saved.'));
      setData(payload as ServiceCatalogueResponse);
      setNotice({ ok: true, text: success });
      return payload as ServiceCatalogueResponse;
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : 'The change could not be saved.' });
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
    if (group === undefined || individual === undefined) return setNotice({ ok: false, text: priceHelp });
    if (group === null && individual === null) return setNotice({ ok: false, text: 'Give at least one price: group or one-to-one.' });
    const body: ServiceInput = { name: draft.name, description: draft.description, prices: { group, individual } };
    const saved = draft.id
      ? await send('PUT', `/services/${draft.id}`, body, 'Service saved.')
      : await send('POST', '/services', body, 'Service added.');
    if (saved) setDraft(null);
  }

  async function saveSupport(event: FormEvent) {
    event.preventDefault();
    if (!support) return;
    const amounts = Object.fromEntries(schoolStages.map((stage) => [stage, parseDinars(support[stage])]));
    if (Object.values(amounts).some((amount) => amount === undefined)) return setNotice({ ok: false, text: priceHelp });
    const saved = await send('PUT', '/support-prices', amounts, 'School support prices saved.');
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
  if (!data || !support) return feedback ?? <p role="status">Loading services…</p>;

  return <>
    <section className="dashboard-hero class-page-hero">
      <div><p className="home-eyebrow">Services</p><h1>What you teach, and its price.</h1><p>Prices are for one session and one student. When you change a price, the old one stays in the history.</p></div>
      {!draft ? <button className="register-button compact" type="button" onClick={() => { setNotice(null); setDraft(emptyDraft); }}>Add a service</button> : null}
    </section>
    {feedback}

    {draft ? <section className="dashboard-section class-panel" aria-labelledby="service-form-title">
      <h2 id="service-form-title">{draft.id ? 'Edit the service' : 'New service'}</h2>
      <form className="class-form" onSubmit={(event) => void saveService(event)}>
        <label>Name<input required minLength={2} maxLength={80} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
        <label>What it covers<small>One topic per line.</small><textarea rows={5} maxLength={1000} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
        <div className="class-form-row">
          <label>Small group, per session (DT)<input inputMode="decimal" placeholder="Not offered" value={draft.group} onChange={(event) => setDraft({ ...draft, group: event.target.value })} /></label>
          <label>One-to-one, per session (DT)<input inputMode="decimal" placeholder="Not offered" value={draft.individual} onChange={(event) => setDraft({ ...draft, individual: event.target.value })} /></label>
        </div>
        <p className="teacher-muted">Leave a price empty if you do not offer that format.</p>
        <div className="service-actions">
          <button className="register-button compact" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save service'}</button>
          <button className="text-button" type="button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
        </div>
      </form>
    </section> : null}

    <section className="dashboard-section" aria-labelledby="services-title">
      <p className="dashboard-card-label">English course</p>
      <h2 id="services-title">Services</h2>
      <ListToolbar list={list} placeholder="Name or topic">
        <FilterSelect label="State" value={list.filters.state} options={[['active', 'Active'], ['archived', 'Archived'], ['all', 'All']]} onChange={(value) => list.setFilter('state', value)} />
        <FilterSelect label="Format" value={list.filters.format} options={[['all', 'All formats'], ['group', formatLabels.group], ['individual', formatLabels.individual]]} onChange={(value) => list.setFilter('format', value)} />
      </ListToolbar>
      <ListSummary list={list} noun="service" />
      {pageItems.length ? <ul className="class-cards">{pageItems.map((service) => <li className={`class-card${service.archived ? ' class-card-archived' : ''}`} key={service.id}>
        {service.archived ? <div className="class-card-header"><span className="class-chip">Archived</span></div> : null}
        <h3>{service.name}</h3>
        {service.description ? <ul className="service-topics">{service.description.split('\n').filter((line) => line.trim()).map((line, index) => <li key={index}>{line}</li>)}</ul> : null}
        <div className="class-card-footer">
          <span>{formatLabels.group}<strong>{service.prices.group === null ? 'Not offered' : formatDinars(service.prices.group)}</strong></span>
          <span>{formatLabels.individual}<strong>{service.prices.individual === null ? 'Not offered' : formatDinars(service.prices.individual)}</strong></span>
        </div>
        {service.waiting.group + service.waiting.individual ? <p className="service-waiting">Waiting for a class: {[service.waiting.group ? `${service.waiting.group} in group` : '', service.waiting.individual ? `${service.waiting.individual} one-to-one` : ''].filter(Boolean).join(', ')}</p> : null}
        <div className="service-actions">
          <button className="text-button" type="button" disabled={busy} onClick={() => edit(service)} aria-label={`Edit ${service.name}`}>Edit</button>
          {service.archived
            ? <button className="link-button" type="button" disabled={busy} onClick={() => void send('POST', `/services/${service.id}/restore`, null, `${service.name} is active again.`)} aria-label={`Restore ${service.name}`}>Restore</button>
            : <button className="link-button danger" type="button" disabled={busy} onClick={() => void send('POST', `/services/${service.id}/archive`, null, `${service.name} is archived. You can restore it at any time.`)} aria-label={`Archive ${service.name}`}>Archive</button>}
        </div>
      </li>)}</ul> : <ListEmpty list={list} title="No service yet" text="Add your first English course service." />}
      <Pagination list={list} label="Service pages" />
    </section>

    <section className="dashboard-section" aria-labelledby="support-prices-title">
      <p className="dashboard-card-label">School support</p>
      <h2 id="support-prices-title">Prices by school level</h2>
      <p className="teacher-muted">School support is always in a group. The student&apos;s school level sets the price.</p>
      <form className="class-form" onSubmit={(event) => void saveSupport(event)}>
        <div className="class-form-row">
          {schoolStages.map((stage) => <label key={stage}>{stageLabels[stage]} (DT)<small>{data.supportWaiting[stage]} waiting for a class</small><input required inputMode="decimal" value={support[stage]} onChange={(event) => setSupport({ ...support, [stage]: event.target.value })} /></label>)}
        </div>
        <div className="service-actions"><button className="register-button compact" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save prices'}</button></div>
      </form>
    </section>
  </>;
}
