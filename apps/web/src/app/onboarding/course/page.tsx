'use client';

import Image from 'next/image';
import { LearningChoice } from '../../components/learning-choice';
import { LanguageSwitch } from '@/app/components/language-switch';
import { t } from '@/lib/i18n';

/** For students who registered before services existed: they only choose their course, not the whole profile again. */
export default function OnboardingCoursePage() {
  return <main className="onboarding-page">
    <header className="signup-header"><a className="brand" href="/" aria-label={t('Yassmine Academy home')}><Image src="/images/yassmine-academy-logo.png" alt="Yassmine Academy" width={700} height={135} priority /></a><LanguageSwitch /></header>
    <section className="onboarding-layout" aria-labelledby="course-title">
      <p className="onboarding-step">{t('One more thing')}</p>
      <h1 id="course-title">{t('Choose your services.')}</h1>
      <p className="onboarding-intro">{t('You can now tell your teacher exactly what you want to work on. You can change it later in your profile.')}</p>
      <LearningChoice path="/learning/choice" idPrefix="course" startOpen saveLabel={t('Continue')} onSaved={() => window.location.assign('/onboarding')} />
    </section>
  </main>;
}
