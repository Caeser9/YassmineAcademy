'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { paymentMethodKinds, parseDinars, type CreditBalance, type CreditBalancesResponse, type PaymentMethodKind } from '@yassmine/shared';
import { creditKey, creditLabel } from '../../../components/credits-view';
import { apiBase, methodLabels, sendPayment, today } from '../../../components/payments';
import { t } from '@/lib/i18n';

/** Records money the teacher already received: confirmed at once, with its receipt and sessions. */
export function RecordPayment({ studentId, balances, onSaved }: { studentId: string; balances: CreditBalance[]; onSaved: (balances: CreditBalance[]) => void }) {
  const [key, setKey] = useState('');
  const [count, setCount] = useState('');
  // Null until the teacher types an amount: it follows the price.
  const [amount, setAmount] = useState<string | null>(null);
  const [method, setMethod] = useState<PaymentMethodKind>('cash');
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const requestId = useRef<string | null>(null);
  useEffect(() => setPaidOn(today()), []);
  const target = balances.find((item) => creditKey(item) === key) ?? (balances.length === 1 ? balances[0] : undefined);
  const sessions = Number(count) || 0;
  const amountText = amount ?? (target?.priceMillimes && sessions ? String(sessions * target.priceMillimes / 1000) : '');
  const edited = () => { requestId.current = null; setNotice(null); };

  async function save(event: FormEvent) {
    event.preventDefault();
    const amountMillimes = parseDinars(amountText);
    if (!target || sessions < 1) return;
    if (!amountMillimes) { setNotice({ ok: false, text: t('Enter a valid amount, for example 120 or 32.500.') }); return; }
    requestId.current ??= crypto.randomUUID();
    setBusy(true);
    setNotice(null);
    try {
      await sendPayment('POST', `/teacher/students/${studentId}/payments`, {
        serviceId: target.service?.id ?? null, schoolStage: target.service ? null : target.schoolStage, format: target.format, sessions, amountMillimes, method, reference, paidOn, requestId: requestId.current,
      });
      requestId.current = null;
      setCount('');
      setAmount(null);
      setReference('');
      setNotice({ ok: true, text: t('Payment recorded and sessions added. The family was told. Its receipt is on the Payments page.') });
      const response = await apiFetch(`${apiBase}/teacher/students/${studentId}/credits`, { credentials: 'include' });
      if (response.ok) onSaved((await response.json() as CreditBalancesResponse).balances);
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : t('The payment could not be saved.') });
    } finally {
      setBusy(false);
    }
  }

  if (!balances.length) return null;
  return <form className="class-form credit-form" onSubmit={(event) => void save(event)}>
    <h3>{t('Record a payment you received')}</h3>
    <div className="class-form-row">
      <label>{t('For')}<select required value={target ? creditKey(target) : ''} onChange={(event) => { edited(); setKey(event.target.value); }}>
        <option value="">{t('Choose…')}</option>
        {balances.map((item) => <option key={creditKey(item)} value={creditKey(item)}>{creditLabel(item)}</option>)}
      </select></label>
      <label>{t('Sessions')}<input type="number" required min={1} max={100} value={count} onChange={(event) => { edited(); setCount(event.target.value); }} /></label>
      <label>{t('Amount received (DT)')}<input required inputMode="decimal" value={amountText} onChange={(event) => { edited(); setAmount(event.target.value); }} /></label>
    </div>
    <div className="class-form-row">
      <label>{t('Paid with')}<select value={method} onChange={(event) => { edited(); setMethod(event.target.value as PaymentMethodKind); }}>{paymentMethodKinds.map((kind) => <option key={kind} value={kind}>{methodLabels[kind]}</option>)}</select></label>
      <label>{t('Paid on')}<input type="date" required max={today()} value={paidOn} onChange={(event) => { edited(); setPaidOn(event.target.value); }} /></label>
      <label>{t('Reference (optional)')}<input maxLength={120} value={reference} onChange={(event) => { edited(); setReference(event.target.value); }} /></label>
    </div>
    {notice ? <p className={`class-notice ${notice.ok ? 'class-notice-success' : 'class-notice-error'}`} role={notice.ok ? 'status' : 'alert'}>{notice.text}</p> : null}
    <div><button className="register-button compact" type="submit" disabled={busy || !target || sessions < 1}>{busy ? t('Saving…') : t('Record the payment')}</button></div>
  </form>;
}
