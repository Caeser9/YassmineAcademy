'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState, type FormEvent } from 'react';
import { formatDinars, parseDinars, type PaymentMethod, type PaymentMethodsResponse, type PaymentView, type TeacherPaymentListResponse } from '@yassmine/shared';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useServerList } from '../../../components/list-controls';
import { useTeacherDashboard } from '../components/teacher-dashboard-provider';
import { apiBase, methodLabels, PaymentSummary, paymentStatusLabels, sendPayment } from '../../../components/payments';
import { lazyText, t } from '@/lib/i18n';

const placeholders: Record<PaymentMethod['kind'], string> = lazyText({
  cash: 'e.g. Give it to the teacher at the academy', postal_order: 'Full name, city and ID asked by the post office', bank_transfer: 'Account holder, bank and RIB',
  d17: 'Phone number and name', flouci: 'Phone number and name', wafa_cash: 'Full name, city and details for Wafa Cash',
});

/** The ways families can pay: what is written here is shown to every student. */
function MethodSettings() {
  const [methods, setMethods] = useState<PaymentMethod[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    void apiFetch(`${apiBase}/teacher/payment-methods`, { credentials: 'include' })
      .then(async (response) => { if (!response.ok) throw new Error(); setMethods((await response.json() as PaymentMethodsResponse).methods); })
      .catch(() => setNotice({ ok: false, text: t('The payment methods could not be loaded.') }));
  }, []);
  const change = (kind: PaymentMethod['kind'], patch: Partial<PaymentMethod>) => { setNotice(null); setMethods((current) => current?.map((item) => item.kind === kind ? { ...item, ...patch } : item) ?? null); };

  async function save(event: FormEvent) {
    event.preventDefault();
    const missing = methods?.find((item) => item.enabled && item.kind !== 'cash' && !item.details.trim());
    if (missing) { setNotice({ ok: false, text: t('Write the details for {v0}, or turn it off.', { v0: methodLabels[missing.kind] }) }); return; }
    setBusy(true);
    try {
      setMethods((await sendPayment('PUT', '/teacher/payment-methods', { methods }) as PaymentMethodsResponse).methods);
      setNotice({ ok: true, text: t('Payment methods saved. Students see them now.') });
    } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : t('The payment methods could not be saved.') }); }
    finally { setBusy(false); }
  }

  return <section className="dashboard-section" aria-labelledby="methods-title">
    <p className="dashboard-card-label">{t('Settings')}</p>
    <h2 id="methods-title">{t('How families can pay')}</h2>
    <p className="teacher-muted">{t('Every signed-in student sees the details of the methods you turn on. Never write a password or a card code here.')}</p>
    {methods ? <form className="class-form" onSubmit={(event) => void save(event)}>
      {methods.map((item) => <div key={item.kind} className="payment-method">
        <label className="candidate-option"><input type="checkbox" checked={item.enabled} onChange={(event) => change(item.kind, { enabled: event.target.checked })} /><span><strong>{methodLabels[item.kind]}</strong></span></label>
        {item.enabled ? <label>{t('Details')}{item.kind === 'cash' ? t(' (optional)') : ''}<textarea rows={2} maxLength={1000} value={item.details} placeholder={placeholders[item.kind]} onChange={(event) => change(item.kind, { details: event.target.value })} /></label> : null}
      </div>)}
      <div><button className="register-button compact" type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save the methods')}</button></div>
    </form> : null}
    {notice ? <p className={`class-notice ${notice.ok ? 'class-notice-success' : 'class-notice-error'}`} role={notice.ok ? 'status' : 'alert'}>{notice.text}</p> : null}
  </section>;
}

/** Answer to a declaration, or cancellation of a confirmed payment. */
function RemovePayment({ payment, onDone }: { payment: PaymentView; onDone: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function remove() {
    if (!window.confirm(t('Remove this payment from your list? Its history will be kept.'))) return;
    setBusy(true);
    try {
      await sendPayment('DELETE', `/teacher/payments/${payment.id}`);
      onDone(t('Payment removed from your list.'));
    } catch (caught) { setError(caught instanceof Error ? caught.message : t('The answer could not be saved.')); setBusy(false); }
  }
  return <><button className="link-button danger" type="button" disabled={busy} onClick={() => void remove()}>{t('Remove payment')}</button>{error ? <p role="alert" className="field-error">{error}</p> : null}</>;
}

function PaymentActions({ payment, onDone }: { payment: PaymentView; onDone: (text: string) => void }) {
  const [mode, setMode] = useState<'confirm' | 'decline' | 'cancel' | null>(null);
  const [sessions, setSessions] = useState(String(payment.sessions));
  const [amount, setAmount] = useState(String(payment.amountMillimes / 1000));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send(event: FormEvent) {
    event.preventDefault();
    const amountMillimes = parseDinars(amount);
    if (mode === 'confirm' && !amountMillimes) { setError(t('Enter a valid amount, for example 120 or 32.500.')); return; }
    setBusy(true);
    setError('');
    try {
      await sendPayment('POST', `/teacher/payments/${payment.id}/${mode}`, mode === 'confirm' ? { sessions: Number(sessions), amountMillimes } : { reason });
      onDone(mode === 'confirm' ? t('Payment confirmed: {sessions} session(s) added for {name}.', { sessions, name: payment.student.name }) : mode === 'decline' ? t('{name} was told that the payment is not confirmed.', { name: payment.student.name }) : t('Payment cancelled and its sessions removed for {name}.', { name: payment.student.name }));
    } catch (caught) { setError(caught instanceof Error ? caught.message : t('The answer could not be saved.')); setBusy(false); }
  }

  if (!mode) return payment.status === 'pending'
    ? <div className="payment-actions"><button className="register-button compact" type="button" onClick={() => setMode('confirm')} aria-label={t('Confirm the payment of {name}', { name: payment.student.name })}>{t('Confirm')}</button><button className="payment-decline-button" type="button" onClick={() => setMode('decline')} aria-label={t('Decline the payment of {name}', { name: payment.student.name })}>{t('Decline')}</button></div>
    : payment.status === 'confirmed' ? <button className="link-button danger" type="button" onClick={() => setMode('cancel')} aria-label={t('Cancel the payment of {name}', { name: payment.student.name })}>{t('Cancel this payment')}</button> : null;
  return <form className="class-form payment-answer" onSubmit={(event) => void send(event)}>
    {mode === 'confirm' ? <>
      <p className="teacher-muted">{t('Check that you really received the money. Correct the numbers if needed.')}</p>
      <div className="class-form-row">
        <label>{t('Sessions')}<input type="number" required min={1} max={100} value={sessions} onChange={(event) => setSessions(event.target.value)} /></label>
        <label>{t('Amount received (DT)')}<input required inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
      </div>
    </> : <label>{t('Reason')}<small>{t('The family sees it.')}</small><input required minLength={2} maxLength={300} value={reason} placeholder={mode === 'decline' ? t('e.g. The transfer has not arrived') : t('e.g. Money given back')} onChange={(event) => setReason(event.target.value)} /></label>}
    {error ? <p className="field-error" role="alert">{error}</p> : null}
    <div className="service-actions">
      <button className={mode === 'confirm' ? 'register-button compact' : 'payment-decline-button'} type="submit" disabled={busy}>{busy ? t('Saving…') : mode === 'confirm' ? t('Money received') : mode === 'decline' ? t('Decline') : t('Cancel the payment')}</button>
      <button className="text-button" type="button" disabled={busy} onClick={() => { setMode(null); setError(''); }}>{t('Back')}</button>
    </div>
  </form>;
}

export default function TeacherPaymentsPage() {
  const { list, data, error, reload } = useServerList<TeacherPaymentListResponse, { status: string; method: string }>(`${apiBase}/teacher/payments`, { status: 'all', method: 'all' }, 10);
  const [notice, setNotice] = useState('');
  const { setPendingPayments } = useTeacherDashboard();
  // Keep the menu badge in step with the answers given here.
  useEffect(() => { if (data) setPendingPayments(data.pending); }, [data, setPendingPayments]);
  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">{t('Payments')}</p><h1>{t('Payments received.')}</h1><p>{t('Families declare what they paid. Confirm it once you have the money: the sessions and the receipt follow automatically.')}</p></section>
    {data ? <section className="dashboard-summary" aria-label={t('Payment summary')}>
      <article><span className="dashboard-stat-number">{data.pending}</span><span>{t('To confirm')}</span></article>
      <article><span className="dashboard-stat-number">{formatDinars(data.monthMillimes)}</span><span>{t('Confirmed this month')}</span></article>
    </section> : null}
    <section className="dashboard-section" aria-labelledby="payments-title">
      <p className="dashboard-card-label">{t('All payments')}</p>
      <h2 id="payments-title">{t('Declared and confirmed')}</h2>
      <p className="teacher-muted">{t('Received cash directly? Record it from the student’s page, in the Credits section.')}</p>
      <ListToolbar list={list} placeholder={t('Student, service, reference or receipt')}>
        <FilterSelect label={t('Status')} value={list.filters.status} options={[['all', t('All')], ...Object.entries(paymentStatusLabels).map(([value, label]) => [value, value === 'pending' ? t('To confirm') : label] as const)]} onChange={(value) => list.setFilter('status', value)} />
        <FilterSelect label={t('Method')} value={list.filters.method} options={[['all', t('All methods')], ...Object.entries(methodLabels)]} onChange={(value) => list.setFilter('method', value)} />
      </ListToolbar>
      {notice ? <p className="class-notice class-notice-success" role="status">{notice}</p> : null}
      {error ? <p className="class-notice class-notice-error" role="alert">{error}</p> : null}
      <ListSummary list={list} noun="payment" />
      {data?.payments.length ? <ul className={`teacher-lesson-list payment-list${list.loading ? ' is-loading' : ''}`}>{data.payments.map((payment) => <li key={payment.id}>
        <PaymentSummary payment={payment} path={`/teacher/payments/${payment.id}`} showStudent />
        <PaymentActions key={payment.status} payment={payment} onDone={(text) => { setNotice(text); reload(); }} />
        {payment.status !== 'confirmed' && payment.status !== 'pending' ? <RemovePayment payment={payment} onDone={(text) => { setNotice(text); reload(); }} /> : null}
      </li>)}</ul> : data && !list.loading ? <ListEmpty list={list} title={t('No payment yet')} text={t('Payments declared by families appear here.')} /> : null}
      <Pagination list={list} label={t('Payment pages')} />
    </section>
    <MethodSettings />
  </>;
}
