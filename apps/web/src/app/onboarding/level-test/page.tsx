'use client';

import { apiFetch } from '@/lib/api-fetch';

import Image from 'next/image';
import { FormEvent, useEffect, useState } from 'react';
import { learningFocusAreas, levelAssessmentSchema, type ApiError, type LevelAssessmentResponse, type LevelTestQuestion, type LevelTestResponse, type OnboardingStatusResponse } from '@yassmine/shared';
import { focusLabels, levelLabels } from '../../components/track-fields';
import { LoadingState } from '../../components/page-loader';
import { OnboardingProgress } from '@/app/components/onboarding-progress';
import { LanguageSwitch } from '@/app/components/language-switch';
import { t } from '@/lib/i18n';


export default function LevelTestPage() {
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
  const [questions, setQuestions] = useState<LevelTestQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [focusAreas, setFocusAreas] = useState<(typeof learningFocusAreas)[number][]>([]);
  const [additionalNeeds, setAdditionalNeeds] = useState('');
  const [message, setMessage] = useState(t('Loading your level test…'));
  const [result, setResult] = useState<LevelAssessmentResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    void apiFetch(`${apiBaseUrl}/v1/onboarding/status`, { credentials: 'include' })
      .then(async (response) => {
        if (response.status === 401) { window.location.replace('/login'); return null; }
        if (!response.ok) throw new Error(t('The level test is unavailable.'));
        const status = await response.json() as OnboardingStatusResponse;
        if (status.nextPath !== '/onboarding/level-test') { window.location.replace(status.nextPath); return null; }
        return apiFetch(`${apiBaseUrl}/v1/onboarding/level-test`, { credentials: 'include' });
      })
      .then(async (response) => { if (!response) return null; const payload: unknown = await response.json().catch(() => null); if (response.status === 401) { window.location.replace('/login'); return null; } if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('The level test is unavailable.')); return payload as LevelTestResponse; })
      .then((data) => { if (data) { setQuestions(data.questions); setMessage(''); } })
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : t('The level test is unavailable.')));
  }, []);

  function toggleFocus(area: (typeof learningFocusAreas)[number]) { setFocusAreas((current) => current.includes(area) ? current.filter((item) => item !== area) : current.length < 4 ? [...current, area] : current); }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (submitting) return; setMessage('');
    const parsed = levelAssessmentSchema.safeParse({ answers: questions.map((question) => ({ questionId: question.id, answer: answers[question.id] ?? -1 })), focusAreas, additionalNeeds });
    if (!parsed.success) { setMessage(t('Answer all 10 questions and choose one to four learning priorities.')); return; }
    setSubmitting(true);
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/onboarding/level-test`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(parsed.data) });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? t('Your level test could not be saved.'));
      setResult(payload as LevelAssessmentResponse);
    } catch (error) { setMessage(error instanceof Error ? error.message : t('Your level test could not be saved.')); } finally { setSubmitting(false); }
  }

  if (result) return <main className="onboarding-page"><header className="signup-header"><a className="brand" href="/" aria-label={t('Yassmine Academy home')}><Image src="/images/logo-yassmine-academy.png" alt="Yassmine Academy" width={700} height={135} priority /></a><LanguageSwitch /></header><section className="onboarding-layout onboarding-result"><OnboardingProgress step={3} /><p className="onboarding-step">{t('Onboarding complete')}</p><h1>{t('Your starting level is {level}.', { level: levelLabels[result.estimatedLevel] })}</h1><p>{t('{message} Your teacher will use this alongside your goals and priorities to prepare your learning plan.', { message: result.message })}</p><a className="verification-button" href="/dashboard">{t('Go to my dashboard')}</a></section></main>;

  return <main className="onboarding-page"><header className="signup-header"><a className="brand" href="/" aria-label={t('Yassmine Academy home')}><Image src="/images/logo-yassmine-academy.png" alt="Yassmine Academy" width={700} height={135} priority /></a><LanguageSwitch /></header><section className="onboarding-layout" aria-labelledby="test-title"><OnboardingProgress step={2} /><h1 id="test-title">{t('Find your starting level.')}</h1><p className="onboarding-intro">{t('This short test is not an exam. It gives your teacher a useful first indication before your lessons begin.')}</p><p className="field-hint">{t('10 questions, about 5 minutes. Not sure of an answer? Choose the one that seems best to you.')}</p>{message && !questions.length ? <LoadingState message={message} /> : <form className="assessment-form" onSubmit={submit} noValidate>{questions.map((question, index) => <fieldset className="assessment-question" key={question.id}><legend><span>{index + 1}</span>{question.prompt}</legend>{question.choices.map((choice, choiceIndex) => <label key={choice}><input type="radio" name={question.id} checked={answers[question.id] === choiceIndex} onChange={() => setAnswers((current) => ({ ...current, [question.id]: choiceIndex }))} />{choice}</label>)}</fieldset>)}<fieldset className="assessment-focus"><legend>{t('What would you most like to work on?')} <small>{t('Choose up to 4.')}</small></legend>{learningFocusAreas.map((area) => <label key={area}><input type="checkbox" checked={focusAreas.includes(area)} onChange={() => toggleFocus(area)} disabled={!focusAreas.includes(area) && focusAreas.length >= 4} />{focusLabels[area]}</label>)}</fieldset><div className="form-field"><label htmlFor="additional-needs">{t('Anything else your teacher should know?')} <small>{t('(optional)')}</small></label><textarea id="additional-needs" rows={4} maxLength={500} value={additionalNeeds} onChange={(event) => setAdditionalNeeds(event.target.value)} /></div>{message && <p className="signup-feedback form-error" role="alert">{message}</p>}<button className="register-button" type="submit" disabled={submitting}>{submitting ? t('Saving…') : t('Finish level test')}</button></form>}</section></main>;
}
