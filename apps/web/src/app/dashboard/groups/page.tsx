'use client';

import { OpenGroups } from '../../components/open-groups';
import { t } from '@/lib/i18n';

export default function StudentGroupsPage() {
  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">{t('Find a group')}</p><h1>{t('Choose the group that suits you.')}</h1><p>{t('Check the level, the timetable and the price before you ask to join.')}</p></section>
    <OpenGroups />
  </>;
}
