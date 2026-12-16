'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import { formatDinars, PAYMENT_PROOF_MAX_BYTES, type ApiError, type PaymentMethodKind, type PaymentStatus, type PaymentView } from '@yassmine/shared';
import { formatLabels, stageLabels } from './track-fields';

export const methodLabels: Record<PaymentMethodKind, string> = { cash: 'Cash', postal_order: 'Postal order (mandat)', bank_transfer: 'Bank transfer', d17: 'D17', flouci: 'Flouci' };
export const paymentStatusLabels: Record<PaymentStatus, string> = { pending: 'Waiting for the teacher', confirmed: 'Confirmed', declined: 'Not confirmed', withdrawn: 'Withdrawn', cancelled: 'Cancelled' };
const tones: Record<PaymentStatus, string> = { pending: 'credit-low', confirmed: 'credit-good', declined: 'credit-owed', withdrawn: 'credit-used', cancelled: 'credit-used' };

export const paymentSubject = (payment: Pick<PaymentView, 'serviceName' | 'schoolStage' | 'format'>) => payment.serviceName
  ? `${payment.serviceName} · ${formatLabels[payment.format]}` : `School support · ${payment.schoolStage ? stageLabels[payment.schoolStage] : ''}`;
export const sessionCount = (count: number) => `${count} session${count > 1 ? 's' : ''}`;
export const paymentDate = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
/** Today in the browser's time zone, as YYYY-MM-DD. */
export const today = () => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export const apiBase = `${process.env.NEXT_PUBLIC_API_URL ?? '/api'}/v1`;

/** Sends a payment action and throws the server's message when it is refused. */
export async function sendPayment(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<unknown> {
  const response = await apiFetch(`${apiBase}${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (payload as ApiError | null)?.error;
    throw new Error(Object.values(error?.fields ?? {})[0]?.[0] ?? error?.message ?? 'The payment could not be saved.');
  }
  return payload;
}

export const proofTypes = 'image/jpeg,image/png,image/webp,application/pdf';
/** Why a chosen file cannot be sent, or null. The API checks the content again. */
export function proofProblem(file: File) {
  return !proofTypes.split(',').includes(file.type) || file.size > PAYMENT_PROOF_MAX_BYTES ? 'Choose a JPEG, PNG or WebP image, or a PDF, smaller than 5 MB.' : null;
}

export async function uploadProof(paymentId: string, file: File) {
  const form = new FormData();
  form.append('file', file);
  const response = await apiFetch(`${apiBase}/learning/payments/${paymentId}/proof`, { method: 'POST', credentials: 'include', body: form });
  if (!response.ok) throw new Error((await response.json().catch(() => null) as ApiError | null)?.error?.message ?? 'The file could not be sent.');
}

/** Shows the proof in the page: an image directly, a PDF as a link to open. */
function ProofViewer({ path, label }: { path: string; label: string }) {
  const [file, setFile] = useState<{ url: string; pdf: boolean } | null>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);
  async function open() {
    setState('busy');
    try {
      const response = await apiFetch(`${apiBase}${path}`, { credentials: 'include' });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      setFile({ url: URL.createObjectURL(blob), pdf: blob.type === 'application/pdf' });
      setState('idle');
    } catch { setState('failed'); }
  }
  if (!file) return <button className="text-button" type="button" disabled={state === 'busy'} onClick={() => void open()} aria-label={`View the ${label}`}>{state === 'busy' ? 'Opening…' : state === 'failed' ? 'Try the proof again' : 'View the proof'}</button>;
  return <div className="payment-proof">
    {file.pdf ? <a className="text-button" href={file.url} target="_blank" rel="noopener noreferrer">Open the PDF</a>
      : <a href={file.url} target="_blank" rel="noopener noreferrer" aria-label={`Open the ${label} in full size`}><img src={file.url} alt={label} /></a>}
    <button className="link-button" type="button" onClick={() => setFile(null)}>Hide the proof</button>
  </div>;
}

/** Fetched with the session, not a plain link: an expired access token is renewed first. */
function ReceiptButton({ path, number }: { path: string; number: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  async function download() {
    setState('busy');
    try {
      const response = await apiFetch(`${apiBase}${path}`, { credentials: 'include' });
      if (!response.ok) throw new Error();
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `recu-${number}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setState('idle');
    } catch { setState('failed'); }
  }
  return <button className="text-button" type="button" disabled={state === 'busy'} onClick={() => void download()} aria-label={`Download receipt ${number}`}>{state === 'busy' ? 'Preparing…' : state === 'failed' ? 'Try the receipt again' : 'Receipt (PDF)'}</button>;
}

/** What was paid, how and when, with its state and receipt. */
export function PaymentSummary({ payment, path, showStudent }: { payment: PaymentView; path: string; showStudent?: boolean }) {
  return <>
    <div>
      <strong>{showStudent ? <><a href={`/teacher/dashboard/students/${payment.student.id}#credits`}>{payment.student.name}</a> · </> : null}{formatDinars(payment.amountMillimes)} for {sessionCount(payment.sessions)}</strong>
      <span>{paymentSubject(payment)}</span>
      <span>{methodLabels[payment.method]}{payment.reference ? `, reference ${payment.reference}` : ''} · paid on {paymentDate(payment.paidOn)}</span>
      <span className={`credit-balance ${tones[payment.status]}`}>{showStudent && payment.status === 'pending' ? 'To confirm' : paymentStatusLabels[payment.status]}{payment.receipt ? ` · ${payment.receipt}` : ''}</span>
      {payment.reason ? <span>Reason: {payment.reason}</span> : null}
    </div>
    {showStudent && payment.status === 'pending' && !payment.hasProof ? <span className="teacher-muted">No proof joined</span> : null}
    {payment.hasProof ? <ProofViewer key={payment.status} path={`${path}/proof`} label={`proof of payment of ${payment.student.name}`} /> : null}
    {payment.receipt ? <ReceiptButton path={`${path}/receipt`} number={payment.receipt} /> : null}
  </>;
}
