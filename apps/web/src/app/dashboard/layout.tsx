import { StudentDashboardProvider } from './components/student-dashboard-provider';

export default function DashboardLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <StudentDashboardProvider>{children}</StudentDashboardProvider>;
}
