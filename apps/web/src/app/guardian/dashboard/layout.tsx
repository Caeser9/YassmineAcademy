import { GuardianDashboardProvider } from './components/guardian-dashboard-provider';

export default function GuardianDashboardLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <GuardianDashboardProvider>{children}</GuardianDashboardProvider>;
}
