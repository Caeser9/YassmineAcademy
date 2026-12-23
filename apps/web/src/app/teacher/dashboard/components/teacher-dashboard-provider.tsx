'use client';

import { apiFetch } from '@/lib/api-fetch';

import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DashboardFrame } from '../../../components/dashboard-frame';
import type { ApiError, NotificationsResponse, TeacherDashboardResponse } from '@yassmine/shared';
import { LoadingState } from '../../../components/page-loader';
import { dateLocale, t } from '@/lib/i18n';

type TeacherContextValue = { dashboard: TeacherDashboardResponse; apiBaseUrl: string; viewerTimeZone: string; unreadNotifications: number; setUnreadNotifications: (count: number) => void; setPendingPayments: (count: number) => void };
const TeacherDashboardContext = createContext<TeacherContextValue | null>(null);

function TeacherSidebar({ dashboard, unread }: { dashboard: TeacherDashboardResponse; unread: number }) {
  const pathname = usePathname();
  const links = [[t('Overview'), '/teacher/dashboard'], [t('Notifications'), '/teacher/dashboard/notifications'], [t('Classes'), '/teacher/dashboard/classes'], [t('Services'), '/teacher/dashboard/services'], [t('Students'), '/teacher/dashboard/students'], [t('Credits'), '/teacher/dashboard/credits'], [t('Payments'), '/teacher/dashboard/payments'], [t('Lessons'), '/teacher/dashboard/lessons'], [t('Availability'), '/teacher/dashboard/availability']];
  return <aside className="teacher-sidebar" aria-label={t('Teacher navigation')}><a className="dashboard-brand" href="/" aria-label={t('Yassmine Academy home')}><Image src="/images/logo-yassmine-academy.png" alt="Yassmine Academy" width={700} height={135} priority /></a><div className="teacher-account"><span aria-hidden="true">{dashboard.teacherName.charAt(0).toUpperCase()}</span><div><strong>{dashboard.teacherName}</strong><small>{t('Teacher account')}</small></div></div><nav className="dashboard-menu">{links.map(([label, href]) => <a href={href} key={href} aria-current={pathname === href || (href !== '/teacher/dashboard' && pathname.startsWith(`${href}/`)) ? 'page' : undefined}>{label}{href.endsWith('/classes') && dashboard.pendingRequests ? <span className="dashboard-badge" aria-label={t('{pendingRequests} requests to answer', { pendingRequests: dashboard.pendingRequests })}>{dashboard.pendingRequests}</span> : null}{href.endsWith('/payments') && dashboard.pendingPayments ? <span className="dashboard-badge" aria-label={t('{pendingPayments} payments to confirm', { pendingPayments: dashboard.pendingPayments })}>{dashboard.pendingPayments}</span> : null}{href.endsWith('/notifications') && unread ? <span className="dashboard-badge" aria-label={t('{unread} unread', { unread })}>{unread}</span> : null}</a>)}</nav><div className="dashboard-sidebar-footer"><a href="/">{t('Back to home')}</a></div></aside>;
}

export function TeacherDashboardProvider({ children }: { children: ReactNode }) {
  const [dashboard, setDashboard] = useState<TeacherDashboardResponse | null>(null);
  const [message, setMessage] = useState(t('Loading your teacher dashboard…'));
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const setPendingPayments = useCallback((count: number) => setDashboard((current) => current && current.pendingPayments !== count ? { ...current, pendingPayments: count } : current), []);
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? '/api';
  const viewerTimeZone = useMemo(() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } }, []);
  useEffect(() => {
    void apiFetch(`${apiBaseUrl}/v1/teacher/dashboard`, { credentials: 'include' })
      .then(async (response) => {
        const payload: unknown = await response.json().catch(() => null);
        if (response.status === 401) { window.location.replace('/login'); return null; }
        if (response.status === 403 && (payload as ApiError | null)?.error?.code === 'MFA_ENROLLMENT_REQUIRED') { window.location.replace('/teacher/security'); return null; }
        if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('Your teacher dashboard is temporarily unavailable.'));
        return payload as TeacherDashboardResponse;
      })
      .then((result) => { if (result) { setDashboard(result); setUnreadNotifications(result.unreadNotifications); } })
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : t('Your teacher dashboard is temporarily unavailable.')));
  }, [apiBaseUrl]);
  // New requests appear in the menu without reloading the page.
  const ready = Boolean(dashboard);
  useEffect(() => {
    if (!ready) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      void apiFetch(`${apiBaseUrl}/v1/notifications?state=unread&pageSize=5`, { credentials: 'include' })
        .then(async (response) => { if (response.ok) setUnreadNotifications((await response.json() as NotificationsResponse).unreadCount); })
        .catch(() => undefined);
    }, 60_000);
    return () => clearInterval(timer);
  }, [apiBaseUrl, ready]);
  if (!dashboard) return <main className="teacher-page dashboard-loading"><LoadingState message={message} fullScreen /></main>;
  return <TeacherDashboardContext.Provider value={{ dashboard, apiBaseUrl, viewerTimeZone, unreadNotifications, setUnreadNotifications, setPendingPayments }}><DashboardFrame className="teacher-dashboard" sidebar={<TeacherSidebar dashboard={dashboard} unread={unreadNotifications} />}>{children}</DashboardFrame></TeacherDashboardContext.Provider>;
}

export function useTeacherDashboard() {
  const context = useContext(TeacherDashboardContext);
  if (!context) throw new Error('Teacher dashboard context is required.');
  return context;
}

export function formatTeacherDate(value: string, timeZone: string) {
  return new Intl.DateTimeFormat(dateLocale(), { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(value));
}

export function studentName(student: { displayName: string | null; firstName: string | null; lastName: string | null; email: string }) {
  return student.displayName ?? ([student.firstName, student.lastName].filter(Boolean).join(' ') || student.email);
}
