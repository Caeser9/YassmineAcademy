'use client';

import { apiFetch } from '@/lib/api-fetch';

import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ApiError, TeacherDashboardResponse } from '@yassmine/shared';

type TeacherContextValue = { dashboard: TeacherDashboardResponse; apiBaseUrl: string; viewerTimeZone: string };
const TeacherDashboardContext = createContext<TeacherContextValue | null>(null);

function TeacherSidebar({ dashboard }: { dashboard: TeacherDashboardResponse }) {
  const pathname = usePathname();
  const links = [['Overview', '/teacher/dashboard'], ['Classes', '/teacher/dashboard/classes'], ['Services', '/teacher/dashboard/services'], ['Students', '/teacher/dashboard/students'], ['Lessons', '/teacher/dashboard/lessons'], ['Availability', '/teacher/dashboard/availability']];
  return <aside className="teacher-sidebar" aria-label="Teacher navigation"><a className="dashboard-brand" href="/" aria-label="YasmineAcademy home"><Image src="/images/yassmine-academy-logo.png" alt="YasmineAcademy" width={700} height={135} priority /></a><div className="teacher-account"><span aria-hidden="true">{dashboard.teacherName.charAt(0).toUpperCase()}</span><div><strong>{dashboard.teacherName}</strong><small>Teacher account</small></div></div><nav className="dashboard-menu">{links.map(([label, href]) => <a href={href} key={href} aria-current={pathname === href || (href !== '/teacher/dashboard' && pathname.startsWith(`${href}/`)) ? 'page' : undefined}>{label}</a>)}</nav><div className="dashboard-sidebar-footer"><a href="/">Back to home</a></div></aside>;
}

export function TeacherDashboardProvider({ children }: { children: ReactNode }) {
  const [dashboard, setDashboard] = useState<TeacherDashboardResponse | null>(null);
  const [message, setMessage] = useState('Loading your teacher dashboard…');
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? '/api';
  const viewerTimeZone = useMemo(() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } }, []);
  useEffect(() => {
    void apiFetch(`${apiBaseUrl}/v1/teacher/dashboard`, { credentials: 'include' })
      .then(async (response) => {
        const payload: unknown = await response.json().catch(() => null);
        if (response.status === 401) { window.location.replace('/login'); return null; }
        if (response.status === 403 && (payload as ApiError | null)?.error?.code === 'MFA_ENROLLMENT_REQUIRED') { window.location.replace('/teacher/security'); return null; }
        if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'Your teacher dashboard is temporarily unavailable.');
        return payload as TeacherDashboardResponse;
      })
      .then((result) => { if (result) setDashboard(result); })
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Your teacher dashboard is temporarily unavailable.'));
  }, [apiBaseUrl]);
  if (!dashboard) return <main className="teacher-page dashboard-loading"><p className="signup-feedback form-error" role="status">{message}</p></main>;
  return <TeacherDashboardContext.Provider value={{ dashboard, apiBaseUrl, viewerTimeZone }}><main className="teacher-dashboard"><TeacherSidebar dashboard={dashboard} /><div className="dashboard-content">{children}</div></main></TeacherDashboardContext.Provider>;
}

export function useTeacherDashboard() {
  const context = useContext(TeacherDashboardContext);
  if (!context) throw new Error('Teacher dashboard context is required.');
  return context;
}

export function formatTeacherDate(value: string, timeZone: string) {
  return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(value));
}

export function studentName(student: { displayName: string | null; firstName: string | null; lastName: string | null; email: string }) {
  return student.displayName ?? ([student.firstName, student.lastName].filter(Boolean).join(' ') || student.email);
}
