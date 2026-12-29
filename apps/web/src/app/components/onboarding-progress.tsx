'use client';

import { t } from '@/lib/i18n';

/** Where a new student is between the sign-up and their space. */
export function OnboardingProgress({ step, showLevelTest = true }: Readonly<{ step: 1 | 2 | 3; showLevelTest?: boolean }>) {
  const steps = showLevelTest ? [t('Profile and services'), t('Level test'), t('Your space')] : [t('Profile and services'), t('Your space')];
  return <ol className="onboarding-progress" aria-label={t('Your first steps')}>
    {steps.map((label, index) => {
      const state = index + 1 < step ? 'done' : index + 1 === step ? 'current' : 'next';
      return <li key={label} data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
        <span className="onboarding-progress-number" aria-hidden="true">{state === 'done' ? '✓' : index + 1}</span>
        <span>{label}{state === 'done' ? <span className="visually-hidden"> ({t('done')})</span> : null}</span>
      </li>;
    })}
  </ol>;
}
