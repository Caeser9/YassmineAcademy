'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import type { ApiError, VerifyEmailResponse } from '@yassmine/shared';

type VerificationState = 'checking' | 'verified' | 'invalid' | 'unavailable';

export default function VerifyEmailPage() {
  const [state, setState] = useState<VerificationState>('checking');
  const [message, setMessage] = useState('Verifying your email address…');
  const submitted = useRef(false);

  useEffect(() => {
    if (submitted.current) return;
    submitted.current = true;

    const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
    window.history.replaceState(null, '', window.location.pathname);

    if (!token) {
      setState('invalid');
      setMessage('This verification link is invalid or has expired.');
      return;
    }

    const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
    void fetch(`${apiBaseUrl}/v1/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify({ token }),
    })
      .then(async (response) => {
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          const apiError = payload as ApiError | null;
          throw new Error(apiError?.error?.message ?? 'Verification is temporarily unavailable.');
        }
        return payload as VerifyEmailResponse;
      })
      .then((result) => {
        setState(result.verified ? 'verified' : 'invalid');
        setMessage(result.message);
      })
      .catch((error: unknown) => {
        setState('unavailable');
        setMessage(error instanceof Error ? error.message : 'Verification is temporarily unavailable.');
      });
  }, []);

  const isVerified = state === 'verified';
  const isChecking = state === 'checking';
  const title = isChecking
    ? 'Verifying your email'
    : isVerified
      ? 'Your email is verified'
      : state === 'unavailable'
        ? 'Verification is unavailable'
        : 'This link cannot be used';
  const description = isChecking
    ? 'Please wait while we securely confirm your email address.'
    : isVerified
      ? 'Your Yassmine Academy account is ready to use.'
      : state === 'unavailable'
        ? 'Please try again in a moment. Your account remains protected.'
        : 'The verification link may have expired or already been used.';

  return (
    <main className="verification-page">
      <header className="signup-header">
        <a className="brand" href="/" aria-label="YasmineAcademy home">
          <Image src="/images/yassmine-academy-logo.png" alt="YasmineAcademy" width={700} height={135} priority />
        </a>
      </header>
      <section className="verification-layout" aria-labelledby="verify-email-title">
        <div className="verification-card" data-state={state}>
          <span className="verification-icon" aria-hidden="true">{isChecking ? '' : isVerified ? '✓' : '!'}</span>
          <p className="verification-eyebrow">Yassmine Academy</p>
          <h1 id="verify-email-title">{title}</h1>
          <p className="verification-description">{description}</p>
          <p className={`verification-message ${isVerified ? 'success-message' : isChecking ? '' : 'form-error'}`} role="status" aria-live="polite">
            {message}
          </p>
          {!isChecking && (
            <a className="verification-button" href={isVerified ? '/' : '/signup'}>
              {isVerified ? 'Continue to Yassmine Academy' : 'Return to registration'}
            </a>
          )}
        </div>
      </section>
    </main>
  );
}
