'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import type { ApiError, CancelTrialBookingResponse } from '@yassmine/shared';

export default function CancelTrialPage() {
  const [message, setMessage] = useState('Checking your cancellation link…');
  const [complete, setComplete] = useState(false);
  const submitted = useRef(false);

  useEffect(() => {
    if (submitted.current) return;
    submitted.current = true;
    const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
    window.history.replaceState(null, '', window.location.pathname);
    if (!token) { setMessage('This cancellation link is invalid or has already been used.'); return; }
    const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
    void fetch(`${apiBaseUrl}/v1/booking/cancel-trial`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit', body: JSON.stringify({ token }) })
      .then(async (response) => {
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'Cancellation is temporarily unavailable.');
        return payload as CancelTrialBookingResponse;
      })
      .then((result) => { setComplete(result.cancelled); setMessage(result.message); })
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Cancellation is temporarily unavailable.'));
  }, []);

  return <main className="verification-page"><header className="signup-header"><a className="brand" href="/" aria-label="YasmineAcademy home"><Image src="/images/yassmine-academy-logo.png" alt="YasmineAcademy" width={700} height={135} priority /></a></header><section className="verification-layout" aria-labelledby="cancel-title"><div className="verification-card" data-state={complete ? 'verified' : 'invalid'}><span className="verification-icon" aria-hidden="true">{complete ? '✓' : '!'}</span><p className="verification-eyebrow">Trial lesson</p><h1 id="cancel-title">{complete ? 'Your lesson is cancelled' : 'Cancellation update'}</h1><p className={`verification-message ${complete ? 'success-message' : 'form-error'}`} role="status" aria-live="polite">{message}</p><a className="verification-button" href={complete ? '/book-trial' : '/'}>{complete ? 'Choose another time' : 'Return to YasmineAcademy'}</a></div></section></main>;
}
