'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect } from 'react';
import type { ApiError, OnboardingStatusResponse } from '@yassmine/shared';
import { PageLoader } from '../components/page-loader';
import { t } from '@/lib/i18n';

export default function OnboardingPage() {
  useEffect(() => {
    const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
    void apiFetch(`${apiBaseUrl}/v1/onboarding/status`, { credentials: 'include' })
      .then(async (response) => {
        const payload: unknown = await response.json().catch(() => null);
        if (response.status === 401) { window.location.replace('/login'); return null; }
        if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('Onboarding is temporarily unavailable.'));
        return payload as OnboardingStatusResponse;
      })
      .then((status) => { if (status) window.location.replace(status.nextPath); })
      .catch(() => window.location.replace('/login'));
  }, []);
  return <main className="onboarding-page onboarding-loading"><PageLoader label={t('Preparing your learning space…')} fullScreen /></main>;
}
