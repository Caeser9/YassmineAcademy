import { TeacherDashboardProvider } from './components/teacher-dashboard-provider';

export default function TeacherDashboardLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <TeacherDashboardProvider>{children}</TeacherDashboardProvider>;
}
