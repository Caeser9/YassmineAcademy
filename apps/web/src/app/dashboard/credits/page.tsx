'use client';

import { CreditsView } from '../../components/credits-view';
import { useStudentDashboard } from '../components/student-dashboard-provider';

export default function StudentCreditsPage() {
  const { viewerTimeZone } = useStudentDashboard();
  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">My credits</p><h1>Your sessions.</h1><p>See how many sessions you have left and how they were used. To add some, go to <a href="/dashboard/payments">Payments</a>.</p></section>
    <CreditsView path="/learning" timeZone={viewerTimeZone} />
  </>;
}
