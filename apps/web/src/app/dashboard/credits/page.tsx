'use client';

import { CreditsView } from '../../components/credits-view';
import { useStudentDashboard } from '../components/student-dashboard-provider';
import { t } from '@/lib/i18n';

export default function StudentCreditsPage() {
  const { viewerTimeZone } = useStudentDashboard();
  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">{t('My credits')}</p><h1>{t('Your sessions.')}</h1><p>{t('See how many sessions you have left and how they were used. To add some, go to')} <a href="/dashboard/payments">{t('Payments')}</a>.</p></section>
    <CreditsView path="/learning" timeZone={viewerTimeZone} />
  </>;
}
