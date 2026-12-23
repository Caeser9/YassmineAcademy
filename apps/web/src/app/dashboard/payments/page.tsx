'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { formatDinars, type CreditBalance, type CreditBalancesResponse, type PaymentDeclareResponse, type PaymentListResponse, type PaymentMethod, type PaymentMethodsResponse, type PaymentView } from '@yassmine/shared';
import { balanceText, balanceTone, creditKey, creditLabel } from '../../components/credits-view';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useServerList } from '../../components/list-controls';
import { apiBase, methodLabels, PaymentSummary, paymentStatusLabels, proofProblem, proofTypes, sendPayment, sessionCount, today, uploadProof } from '../../components/payments';
import { ProofPicker } from '../../components/proof-picker';
import { t } from '@/lib/i18n';

export default function StudentPaymentsPage() {
  const [balances, setBalances] = useState<CreditBalance[] | null>(null);
  const [methods, setMethods] = useState<PaymentMethod[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [key, setKey] = useState('');
  const [count, setCount] = useState('4');
  const [methodKind, setMethodKind] = useState('');
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState('');
  const [proof, setProof] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  // The same id is sent again after a network error, so a payment is never declared twice.
  const requestId = useRef<string | null>(null);
  const { list, data, error, reload } = useServerList<PaymentListResponse, { status: string }>(`${apiBase}/learning/payments`, { status: 'all' }, 10);

  useEffect(() => {
    setPaidOn(today());
    const get = async <T,>(path: string) => {
      const response = await apiFetch(`${apiBase}${path}`, { credentials: 'include' });
      if (!response.ok) throw new Error();
      return await response.json() as T;
    };
    void Promise.all([get<CreditBalancesResponse>('/learning/credits'), get<PaymentMethodsResponse>('/learning/payment-methods')])
      .then(([credits, available]) => { setBalances(credits.balances.filter((item) => item.priceMillimes)); setMethods(available.methods); })
      .catch(() => setFailed(true));
  }, []);

  const target = balances?.find((item) => creditKey(item) === key) ?? (balances?.length === 1 ? balances[0] : undefined);
  const method = methods?.find((item) => item.kind === methodKind) ?? (methods?.length === 1 ? methods[0] : undefined);
  const sessions = Number(count) || 0;
  const edited = () => { requestId.current = null; setNotice(null); };

  /** `work` can return a warning to show instead of the success message. */
  async function act(work: () => Promise<unknown>, success: string) {
    setBusy(true);
    setNotice(null);
    try { const warning = await work(); setNotice(typeof warning === 'string' ? { ok: false, text: warning } : { ok: true, text: success }); reload(); return true; }
    catch (caught) { setNotice({ ok: false, text: caught instanceof Error ? caught.message : t('The payment could not be saved.') }); return false; }
    finally { setBusy(false); }
  }

  async function declare(event: FormEvent) {
    event.preventDefault();
    if (!target || !method || sessions < 1) return;
    requestId.current ??= crypto.randomUUID();
    const sent = await act(async () => {
      const { id } = await sendPayment('POST', '/learning/payments', {
      serviceId: target.service?.id ?? null, schoolStage: target.service ? null : target.schoolStage, format: target.format, sessions, method: method.kind, reference, paidOn, requestId: requestId.current,
      }) as PaymentDeclareResponse;
      if (!proof) return undefined;
      // The payment is already declared: a file that fails can still be added from the list.
      try { await uploadProof(id, proof); return undefined; }
      catch (caught) { return t('Payment sent, but not the proof. {v0} Add it from the list below.', { v0: caught instanceof Error ? caught.message : '' }); }
    }, t('Payment sent. Your sessions are added once your teacher confirms it.'));
    if (sent) { requestId.current = null; setReference(''); setProof(null); }
  }

  /** False when the file cannot be sent; the reason is shown. */
  function chooseProof(file: File | undefined, use: (file: File) => void) {
    if (!file) return false;
    const problem = proofProblem(file);
    if (problem) { setNotice({ ok: false, text: problem }); return false; }
    setNotice(null); use(file); return true;
  }

  function withdraw(payment: PaymentView) {
    if (!window.confirm(t('Withdraw this payment declaration?'))) return;
    void act(() => sendPayment('DELETE', `/learning/payments/${payment.id}`), t('Declaration withdrawn.'));
  }

  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">{t('Payments')}</p><h1>{t('Pay for your sessions.')}</h1><p>{t('Pay with the method you prefer, then tell us here. Your teacher confirms it and your sessions are added.')}</p></section>
    {failed ? <p className="class-notice class-notice-error" role="alert">{t('The payment page could not be loaded. Refresh the page.')}</p> : !balances || !methods ? <p role="status">{t('Loading…')}</p> : <>
      <section className="dashboard-section" aria-labelledby="how-title">
        <p className="dashboard-card-label">{t('Step 1')}</p>
        <h2 id="how-title">{t('How to pay')}</h2>
        {methods.length ? <ul className="credit-cards">{methods.map((item) => <li key={item.kind}><strong>{methodLabels[item.kind]}</strong><span className="notification-lines">{item.details || t('Give it directly to your teacher.')}</span></li>)}</ul>
          : <p className="class-notice class-notice-warning">{t('No payment method is available yet. Please contact your teacher.')}</p>}
      </section>
      {methods.length ? <section className="dashboard-section" aria-labelledby="declare-title">
        <p className="dashboard-card-label">{t('Step 2')}</p>
        <h2 id="declare-title">{t('Tell us you paid')}</h2>
        {!balances.length ? <p className="teacher-muted">{t('Choose school support or an English service in')} <a href="/dashboard/profile">{t('your profile')}</a> {t('first.')}</p> : <form className="class-form" onSubmit={(event) => void declare(event)}>
          <label>{t('For')}<select required value={target ? creditKey(target) : ''} onChange={(event) => { edited(); setKey(event.target.value); }}>
            <option value="">{t('Choose…')}</option>
            {balances.map((item) => <option key={creditKey(item)} value={creditKey(item)}>{t('{creditLabel} · {formatDinars} per session', { creditLabel: creditLabel(item), formatDinars: formatDinars(item.priceMillimes!) })}</option>)}
          </select></label>
          {target ? <p className={`credit-balance ${balanceTone(target.balance)}`}>{balanceText(target)}</p> : null}
          <div className="class-form-row">
            <label>{t('Sessions')}<input type="number" required min={1} max={100} value={count} onChange={(event) => { edited(); setCount(event.target.value); }} /></label>
            <label>{t('Paid with')}<select required value={method?.kind ?? ''} onChange={(event) => { edited(); setMethodKind(event.target.value); }}>
              <option value="">{t('Choose…')}</option>{methods.map((item) => <option key={item.kind} value={item.kind}>{methodLabels[item.kind]}</option>)}
            </select></label>
            <label>{t('Paid on')}<input type="date" required max={today()} value={paidOn} onChange={(event) => { edited(); setPaidOn(event.target.value); }} /></label>
          </div>
          <div className="service-actions" role="group" aria-label={t('Usual numbers of sessions')}>{[1, 4, 8, 12].map((value) => <button key={value} className="text-button" type="button" aria-pressed={sessions === value} onClick={() => { edited(); setCount(String(value)); }}>{sessionCount(value)}</button>)}</div>
          {method && method.kind !== 'cash' ? <label>{t('Transaction or order number (optional)')}<small>{t('It helps your teacher find the payment.')}</small><input maxLength={120} value={reference} onChange={(event) => { edited(); setReference(event.target.value); }} /></label> : null}
          <ProofPicker file={proof} disabled={busy} onChoose={(file) => chooseProof(file, setProof)} onRemove={() => setProof(null)} />
          {target && sessions > 0 ? <p className="payment-total">{t('Total:')} <strong>{formatDinars(sessions * target.priceMillimes!)}</strong></p> : null}
          <div><button className="register-button compact" type="submit" disabled={busy || !target || !method || sessions < 1}>{busy ? t('Sending…') : t('I have paid')}</button></div>
        </form>}
        {notice ? <p className={`class-notice ${notice.ok ? 'class-notice-success' : 'class-notice-error'}`} role={notice.ok ? 'status' : 'alert'}>{notice.text}</p> : null}
      </section> : null}
    </>}
    <section className="dashboard-section" aria-labelledby="my-payments-title">
      <p className="dashboard-card-label">{t('History')}</p>
      <h2 id="my-payments-title">{t('My payments')}</h2>
      <ListToolbar list={list} placeholder={t('Service, reference or receipt')}>
        <FilterSelect label={t('Status')} value={list.filters.status} options={[['all', t('All')], ...Object.entries(paymentStatusLabels)]} onChange={(value) => list.setFilter('status', value)} />
      </ListToolbar>
      {error ? <p className="class-notice class-notice-error" role="alert">{error}</p> : null}
      <ListSummary list={list} noun="payment" />
      {data?.payments.length ? <ul className={`teacher-lesson-list${list.loading ? ' is-loading' : ''}`}>{data.payments.map((payment) => <li key={payment.id}>
        <PaymentSummary payment={payment} path={`/learning/payments/${payment.id}`} />
        {payment.status === 'pending' ? <label className="file-upload-button">{payment.hasProof ? t('Replace the proof') : t('Add a proof')}
          <input className="visually-hidden file-upload-input" type="file" accept={proofTypes} disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; chooseProof(file, (chosen) => void act(() => uploadProof(payment.id, chosen), t('Proof sent to your teacher.'))); }} />
        </label> : null}
        {payment.status === 'pending' ? <button className="link-button danger" type="button" disabled={busy} onClick={() => withdraw(payment)}>{t('Withdraw')}</button> : null}
      </li>)}</ul> : data && !list.loading ? <ListEmpty list={list} title={t('No payment yet')} text={t('Your payments and receipts appear here.')} /> : null}
      <Pagination list={list} label={t('Payment pages')} />
    </section>
  </>;
}
