'use client';

import Image from 'next/image';
import { LearningChoice } from '../../components/learning-choice';

/** For students who registered before services existed: they only choose their course, not the whole profile again. */
export default function OnboardingCoursePage() {
  return <main className="onboarding-page">
    <header className="signup-header"><a className="brand" href="/" aria-label="YasmineAcademy home"><Image src="/images/yassmine-academy-logo.png" alt="YasmineAcademy" width={700} height={135} priority /></a></header>
    <section className="onboarding-layout" aria-labelledby="course-title">
      <p className="onboarding-step">One more thing</p>
      <h1 id="course-title">Choose your services.</h1>
      <p className="onboarding-intro">You can now tell your teacher exactly what you want to work on. You can change it later in your profile.</p>
      <LearningChoice path="/learning/choice" idPrefix="course" startOpen saveLabel="Continue" onSaved={() => window.location.assign('/onboarding')} />
    </section>
  </main>;
}
