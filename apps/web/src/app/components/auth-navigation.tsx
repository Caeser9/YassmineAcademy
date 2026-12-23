'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { SessionResponse } from '@yassmine/shared';
import { t } from '@/lib/i18n';

export function AuthNavigation() {
  const [user, setUser] = useState<SessionResponse['user']>();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
    void apiFetch(`${apiBaseUrl}/v1/auth/session`, { credentials: 'include' })
      .then(async (response) => response.ok ? await response.json() as SessionResponse : { authenticated: false })
      .then((session) => setUser(session.authenticated ? session.user : undefined))
      .catch(() => setUser(undefined))
      .finally(() => setReady(true));
  }, []);

  async function logout() {
    const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
    try {
      await apiFetch(`${apiBaseUrl}/v1/auth/logout`, { method: 'POST', credentials: 'include' });
    } finally {
      setUser(undefined);
    }
  }

  if (!ready) return <span className="home-nav-status" aria-live="polite">{t('Loading account…')}</span>;
  if (!user) {
    return <>
      <a href="/login">{t('Sign in')}</a>
      <a className="home-nav-cta" href="/signup">{t('Create an account')}</a>
    </>;
  }
  return <>
    <span className="home-nav-status" title={user.email}>{t('Signed in')}</span>
    <a className="home-nav-cta" href={user.role === 'teacher' ? '/teacher/dashboard' : '/onboarding'}>{t('Dashboard')}</a>
    <button className="home-nav-cta home-logout" type="button" onClick={() => void logout()}>{t('Sign out')}</button>
  </>;
}
