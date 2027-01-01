'use client';

import { apiFetch } from '@/lib/api-fetch';

import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { DashboardFrame } from '../../components/dashboard-frame';
import type { ApiError, OnboardingStatusResponse, StudentDashboardResponse } from '@yassmine/shared';
import { levelLabels } from '../../components/track-fields';
import { LoadingState } from '../../components/page-loader';
import { StudentTour } from './student-tour';
import { AccountSwitcher } from './account-switcher';
import { dateLocale, t } from '@/lib/i18n';

type DashboardContextValue = {
  dashboard: StudentDashboardResponse;
  setDashboard: (update: (current: StudentDashboardResponse) => StudentDashboardResponse) => void;
  viewerTimeZone: string;
  apiBaseUrl: string;
  startTour: () => void;
};

const DashboardContext = createContext<DashboardContextValue | null>(null);

function fallbackName(email: string) {
  return email.split('@')[0]?.replace(/[._-]+/g, ' ') || t('Student');
}

function DashboardSidebar({ dashboard, apiBaseUrl, startTour }: Pick<DashboardContextValue, 'dashboard' | 'apiBaseUrl' | 'startTour'>) {
  const accountDialog = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();
  const profile = dashboard.profile;
  const displayName = profile.displayName ?? fallbackName(profile.email);
  const firstName = displayName.trim().split(/\s+/)[0] || t('Student');
  const navigation: Array<[string, string, number | undefined]> = [
    [t('Overview'), '/dashboard', undefined],
    [t('Notifications'), '/dashboard/notifications', dashboard.unreadNotificationsCount],
    [t('My course'), '/dashboard/course', undefined],
    [t('Find a group'), '/dashboard/groups', undefined],
    [t('My lessons'), '/dashboard/lessons', undefined],
    [t('My credits'), '/dashboard/credits', undefined],
    [t('Payments'), '/dashboard/payments', undefined],
    [t('Homework'), '/dashboard/homework', undefined],
    [t('Vocabulary'), '/dashboard/vocabulary', undefined],
    [t('Lesson notes'), '/dashboard/notes', undefined],
    [t('My profile'), '/dashboard/profile', undefined],
    [t('Help'), '/dashboard/help', undefined],
  ];

  async function logout() {
    try { await apiFetch(`${apiBaseUrl}/v1/auth/logout`, { method: 'POST', credentials: 'include' }); } finally { window.location.assign('/'); }
  }

  return (
    <aside className="dashboard-sidebar" aria-label={t('Student navigation')}>
      <a className="dashboard-brand" href="/" aria-label={t('Yassmine Academy home')}><Image src="/images/logo-yassmine-academy.png" alt="Yassmine Academy" width={700} height={135} priority /></a>
      <button type="button" className="dashboard-account-trigger" aria-haspopup="dialog" onClick={() => accountDialog.current?.showModal()}>
          <span className="dashboard-avatar" aria-hidden="true">{profile.avatarPath ? <img src={`${apiBaseUrl}${profile.avatarPath}`} alt="" /> : firstName.charAt(0).toUpperCase()}</span>
          <span className="dashboard-account-text"><strong>{displayName}</strong><small>{profile.email}</small></span>
          <svg className="dashboard-account-more" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h15l-3-3m3 3-3 3" /><path d="M20 16H5l3 3m-3-3 3-3" /></svg>
      </button>
      <dialog ref={accountDialog} className="dashboard-account-dialog" aria-labelledby="account-dialog-title" onClick={(event) => { if (event.target === event.currentTarget) accountDialog.current?.close(); }}>
        <div className="account-dialog-content">
          <div className="account-dialog-heading">
            <h2 id="account-dialog-title">{t('Account settings')}</h2>
            <button type="button" className="account-dialog-close" aria-label={t('Close')} onClick={() => accountDialog.current?.close()}>
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
          </div>
          <div className="account-dialog-profile">
            <span className="dashboard-avatar" aria-hidden="true">{profile.avatarPath ? <img src={`${apiBaseUrl}${profile.avatarPath}`} alt="" /> : firstName.charAt(0).toUpperCase()}</span>
            <span className="dashboard-account-text"><strong>{displayName}</strong><small>{profile.email}</small></span>
          </div>
          <AccountSwitcher apiBaseUrl={apiBaseUrl} />
        </div>
      </dialog>
      <nav className="dashboard-menu">
        {navigation.map(([label, href, count]) => (
          <a href={href} key={href} aria-current={pathname === href ? 'page' : undefined} className="dashboard-menu-item">
            <span>{label}</span>
            {Boolean(count && count > 0) && <span className="dashboard-badge">{count}</span>}
          </a>
        ))}
      </nav>
      <div className="dashboard-sidebar-footer"><button type="button" onClick={startTour}>{t('See the tour again')}</button><a href="/">{t('Back to home')}</a><button type="button" onClick={() => void logout()}>{t('Sign out')}</button></div>
    </aside>
  );
}

export function StudentDashboardProvider({ children }: { children: ReactNode }) {
  const [dashboard, setDashboard] = useState<StudentDashboardResponse | null>(null);
  const [message, setMessage] = useState(t('Loading your dashboard…'));
  const [touring, setTouring] = useState(false);
  const pathname = usePathname();
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
  const viewerTimeZone = (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
  })();

  useEffect(() => {
    void apiFetch(`${apiBaseUrl}/v1/onboarding/status`, { credentials: 'include' })
      .then(async (response) => {
        const payload: unknown = await response.json().catch(() => null);
        if (response.status === 401) {
          window.location.replace('/login');
          return null;
        }
        if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('Your dashboard is temporarily unavailable.'));
        return payload as OnboardingStatusResponse;
      })
      .then(async (status) => {
        if (!status) return null;
        if (status.nextPath !== '/dashboard') { window.location.replace(status.nextPath); return null; }
        const response = await apiFetch(`${apiBaseUrl}/v1/dashboard/student`, { credentials: 'include' });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('Your dashboard is temporarily unavailable.'));
        return payload as StudentDashboardResponse;
      })
      .then((result) => {
        if (!result) return;
        setDashboard(result);
        // The first visit starts with the tour, on the first page only.
        if (!result.tourSeen && pathname === '/dashboard') setTouring(true);
      })
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : t('Your dashboard is temporarily unavailable.')));
  }, []);

  if (!dashboard) return <main className="dashboard-page dashboard-loading"><LoadingState message={message} fullScreen /></main>;

  const updateDashboard = (update: (current: StudentDashboardResponse) => StudentDashboardResponse) => {
    setDashboard((current) => current ? update(current) : current);
  };

  const startTour = () => setTouring(true);
  const closeTour = () => {
    setTouring(false);
    if (dashboard.tourSeen) return;
    updateDashboard((current) => ({ ...current, tourSeen: true }));
    // Without an answer from the server, the tour is simply offered again next time.
    void apiFetch(`${apiBaseUrl}/v1/dashboard/student/tour`, { method: 'POST', credentials: 'include' }).catch(() => undefined);
  };

  return <DashboardContext.Provider value={{ dashboard, setDashboard: updateDashboard, viewerTimeZone, apiBaseUrl, startTour }}>
    <DashboardFrame className="student-dashboard" keepOpen={touring} sidebar={<DashboardSidebar dashboard={dashboard} apiBaseUrl={apiBaseUrl} startTour={startTour} />}>{children}</DashboardFrame>
    {touring ? <StudentTour onClose={closeTour} /> : null}
  </DashboardContext.Provider>;
}

export function useStudentDashboard() {
  const context = useContext(DashboardContext);
  if (!context) throw new Error('Student dashboard context is required.');
  return context;
}

export function formatDateTime(value: string, timeZone: string) {
  return new Intl.DateTimeFormat(dateLocale(), {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone,
  }).format(new Date(value));
}

export function levelLabel(level: StudentDashboardResponse['upcomingLessons'][number]['level']) {
  return level === 'unsure' ? t('To be confirmed') : levelLabels[level];
}

export function lessonLabel(lesson: StudentDashboardResponse['upcomingLessons'][number]) {
  return lesson.className ?? (lesson.kind === 'trial' ? t('Trial lesson') : t('Lesson'));
}
