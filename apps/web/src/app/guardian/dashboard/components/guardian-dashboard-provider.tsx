'use client';

import { apiFetch } from '@/lib/api-fetch';

import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ApiError, GuardianDashboardResponse, GuardianStudent } from '@yassmine/shared';

type GuardianContextValue = {
  dashboard: GuardianDashboardResponse;
  apiBaseUrl: string;
  viewerTimeZone: string;
  selectedStudent: GuardianStudent | null;
  selectStudent: (studentId: string) => void;
  refreshStudents: () => void;
};
const GuardianDashboardContext = createContext<GuardianContextValue | null>(null);

const selectionKey = 'ya-guardian-selected-student';

function GuardianSidebar({ dashboard }: { dashboard: GuardianDashboardResponse }) {
  const pathname = usePathname();
  const links = [['Overview', '/guardian/dashboard'], ['Students', '/guardian/dashboard/students'], ['Find a group', '/guardian/dashboard/groups'], ['Credits', '/guardian/dashboard/credits']];
  return <aside className="teacher-sidebar" aria-label="Guardian navigation"><a className="dashboard-brand" href="/" aria-label="YasmineAcademy home"><Image src="/images/yassmine-academy-logo.png" alt="YasmineAcademy" width={700} height={135} priority /></a><div className="teacher-account"><span aria-hidden="true">{dashboard.guardianName.charAt(0).toUpperCase()}</span><div><strong>{dashboard.guardianName}</strong><small>Guardian account</small></div></div><nav className="dashboard-menu">{links.map(([label, href]) => <a href={href} key={href} aria-current={pathname === href || (href !== '/guardian/dashboard' && pathname.startsWith(`${href}/`)) ? 'page' : undefined}>{label}</a>)}</nav><div className="dashboard-sidebar-footer"><a href="/">Back to home</a></div></aside>;
}

export function GuardianDashboardProvider({ children }: { children: ReactNode }) {
  const [dashboard, setDashboard] = useState<GuardianDashboardResponse | null>(null);
  const [message, setMessage] = useState('Loading your guardian dashboard…');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? '/api';
  const viewerTimeZone = useMemo(() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } }, []);

  const load = () => void apiFetch(`${apiBaseUrl}/v1/guardian`, { credentials: 'include' })
    .then(async (response) => {
      const payload: unknown = await response.json().catch(() => null);
      if (response.status === 401) { window.location.replace('/login'); return null; }
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'Your guardian dashboard is temporarily unavailable.');
      return payload as GuardianDashboardResponse;
    })
    .then((result) => { if (result) setDashboard(result); })
    .catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Your guardian dashboard is temporarily unavailable.'));

  useEffect(load, [apiBaseUrl]);

  useEffect(() => {
    try { setSelectedId(window.localStorage.getItem(selectionKey)); } catch { /* storage unavailable */ }
  }, []);

  const selectedStudent = useMemo(() => {
    if (!dashboard) return null;
    return dashboard.students.find((student) => student.id === selectedId) ?? dashboard.students.find((student) => student.status === 'active') ?? dashboard.students[0] ?? null;
  }, [dashboard, selectedId]);

  function selectStudent(studentId: string) {
    setSelectedId(studentId);
    try { window.localStorage.setItem(selectionKey, studentId); } catch { /* storage unavailable */ }
  }

  function refreshStudents() {
    load();
  }

  if (!dashboard) return <main className="teacher-page dashboard-loading"><p className="signup-feedback form-error" role="status">{message}</p></main>;
  return <GuardianDashboardContext.Provider value={{ dashboard, apiBaseUrl, viewerTimeZone, selectedStudent, selectStudent, refreshStudents }}><main className="teacher-dashboard"><GuardianSidebar dashboard={dashboard} /><div className="dashboard-content">{children}</div></main></GuardianDashboardContext.Provider>;
}

export function useGuardianDashboard() {
  const context = useContext(GuardianDashboardContext);
  if (!context) throw new Error('Guardian dashboard context is required.');
  return context;
}

export function guardianStudentName(student: GuardianStudent) {
  return student.displayName ?? [student.firstName, student.lastName].filter(Boolean).join(' ') ?? student.email;
}

export function formatGuardianDate(value: string, timeZone: string) {
  return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(value));
}

export const ageCategoryLabel: Record<GuardianStudent['ageCategory'], string> = {
  child: 'Under 12 · managed by guardian',
  minor: 'Aged 12–17 · supervised',
  adult: 'Adult',
};
