'use client';

import { apiFetch } from '@/lib/api-fetch';

import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { DashboardFrame } from '../../components/dashboard-frame';
import type { ApiError, OnboardingStatusResponse, StudentDashboardResponse } from '@yassmine/shared';
import { LoadingState } from '../../components/page-loader';

type DashboardContextValue = {
  dashboard: StudentDashboardResponse;
  setDashboard: (update: (current: StudentDashboardResponse) => StudentDashboardResponse) => void;
  viewerTimeZone: string;
  apiBaseUrl: string;
};

const DashboardContext = createContext<DashboardContextValue | null>(null);

function fallbackName(email: string) {
  return email.split('@')[0]?.replace(/[._-]+/g, ' ') || 'Student';
}

function DashboardSidebar({ dashboard, apiBaseUrl }: Pick<DashboardContextValue, 'dashboard' | 'apiBaseUrl'>) {
  const pathname = usePathname();
  const profile = dashboard.profile;
  const displayName = profile.displayName ?? fallbackName(profile.email);
  const firstName = displayName.trim().split(/\s+/)[0] || 'Student';
  const navigation: Array<[string, string, number | undefined]> = [
    ['Overview', '/dashboard', undefined],
    ['Notifications', '/dashboard/notifications', dashboard.unreadNotificationsCount],
    ['My course', '/dashboard/course', undefined],
    ['Find a group', '/dashboard/groups', undefined],
    ['My lessons', '/dashboard/lessons', undefined],
    ['My credits', '/dashboard/credits', undefined],
    ['Payments', '/dashboard/payments', undefined],
    ['Homework', '/dashboard/homework', undefined],
    ['Vocabulary', '/dashboard/vocabulary', undefined],
    ['Lesson notes', '/dashboard/notes', undefined],
    ['My profile', '/dashboard/profile', undefined],
  ];

  async function logout() {
    try { await apiFetch(`${apiBaseUrl}/v1/auth/logout`, { method: 'POST', credentials: 'include' }); } finally { window.location.assign('/'); }
  }

  return (
    <aside className="dashboard-sidebar" aria-label="Student navigation">
      <a className="dashboard-brand" href="/" aria-label="YasmineAcademy home"><Image src="/images/yassmine-academy-logo.png" alt="YasmineAcademy" width={700} height={135} priority /></a>
      <div className="dashboard-account"><span className="dashboard-avatar" aria-hidden="true">{profile.avatarPath ? <img src={`${apiBaseUrl}${profile.avatarPath}`} alt="" /> : firstName.charAt(0).toUpperCase()}</span><div><strong>{displayName}</strong><small>{profile.email}</small></div></div>
      <nav className="dashboard-menu">
        {navigation.map(([label, href, count]) => (
          <a href={href} key={href} aria-current={pathname === href ? 'page' : undefined} className="dashboard-menu-item">
            <span>{label}</span>
            {Boolean(count && count > 0) && <span className="dashboard-badge">{count}</span>}
          </a>
        ))}
      </nav>
      <div className="dashboard-sidebar-footer"><a href="/">Back to home</a><button type="button" onClick={() => void logout()}>Sign out</button></div>
    </aside>
  );
}

export function StudentDashboardProvider({ children }: { children: ReactNode }) {
  const [dashboard, setDashboard] = useState<StudentDashboardResponse | null>(null);
  const [message, setMessage] = useState('Loading your dashboard…');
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
        if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'Your dashboard is temporarily unavailable.');
        return payload as OnboardingStatusResponse;
      })
      .then(async (status) => {
        if (!status) return null;
        if (status.nextPath !== '/dashboard') { window.location.replace(status.nextPath); return null; }
        const response = await apiFetch(`${apiBaseUrl}/v1/dashboard/student`, { credentials: 'include' });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'Your dashboard is temporarily unavailable.');
        return payload as StudentDashboardResponse;
      })
      .then((result) => { if (result) setDashboard(result); })
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Your dashboard is temporarily unavailable.'));
  }, []);

  if (!dashboard) return <main className="dashboard-page dashboard-loading"><LoadingState message={message} fullScreen /></main>;

  const updateDashboard = (update: (current: StudentDashboardResponse) => StudentDashboardResponse) => {
    setDashboard((current) => current ? update(current) : current);
  };

  return <DashboardContext.Provider value={{ dashboard, setDashboard: updateDashboard, viewerTimeZone, apiBaseUrl }}><DashboardFrame className="student-dashboard" sidebar={<DashboardSidebar dashboard={dashboard} apiBaseUrl={apiBaseUrl} />}>{children}</DashboardFrame></DashboardContext.Provider>;
}

export function useStudentDashboard() {
  const context = useContext(DashboardContext);
  if (!context) throw new Error('Student dashboard context is required.');
  return context;
}

export function formatDateTime(value: string, timeZone: string) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone,
  }).format(new Date(value));
}

export function levelLabel(level: StudentDashboardResponse['upcomingLessons'][number]['level']) {
  return level === 'unsure' ? 'To be confirmed' : level.replace('_', '-').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function lessonLabel(lesson: StudentDashboardResponse['upcomingLessons'][number]) {
  return lesson.className ?? (lesson.kind === 'trial' ? 'Trial lesson' : 'Lesson');
}
