'use client';

import { apiFetch } from '@/lib/api-fetch';

import Image from 'next/image';
import { FormEvent, useEffect, useState } from 'react';
import { learningFocusAreas, levelAssessmentSchema, type ApiError, type LevelAssessmentResponse, type LevelTestQuestion, type LevelTestResponse } from '@yassmine/shared';
import { LoadingState } from '../../components/page-loader';

const focusLabels: Record<(typeof learningFocusAreas)[number], string> = { speaking: 'Speaking with confidence', listening: 'Understanding conversations', reading: 'Reading and comprehension', writing: 'Writing clearly', grammar: 'Grammar and accuracy', vocabulary: 'Useful vocabulary' };

export default function LevelTestPage() {
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
  const [questions, setQuestions] = useState<LevelTestQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [focusAreas, setFocusAreas] = useState<(typeof learningFocusAreas)[number][]>([]);
  const [additionalNeeds, setAdditionalNeeds] = useState('');
  const [message, setMessage] = useState('Loading your level test…');
  const [result, setResult] = useState<LevelAssessmentResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    void apiFetch(`${apiBaseUrl}/v1/onboarding/level-test`, { credentials: 'include' })
      .then(async (response) => { const payload: unknown = await response.json().catch(() => null); if (response.status === 401) { window.location.replace('/login'); return null; } if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'The level test is unavailable.'); return payload as LevelTestResponse; })
      .then((data) => { if (data) { setQuestions(data.questions); setMessage(''); } })
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'The level test is unavailable.'));
  }, []);

  function toggleFocus(area: (typeof learningFocusAreas)[number]) { setFocusAreas((current) => current.includes(area) ? current.filter((item) => item !== area) : current.length < 4 ? [...current, area] : current); }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (submitting) return; setMessage('');
    const parsed = levelAssessmentSchema.safeParse({ answers: questions.map((question) => ({ questionId: question.id, answer: answers[question.id] ?? -1 })), focusAreas, additionalNeeds });
    if (!parsed.success) { setMessage('Answer all 10 questions and choose one to four learning priorities.'); return; }
    setSubmitting(true);
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/onboarding/level-test`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(parsed.data) });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload as ApiError | null)?.error?.message ?? 'Your level test could not be saved.');
      setResult(payload as LevelAssessmentResponse);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Your level test could not be saved.'); } finally { setSubmitting(false); }
  }

  if (result) return <main className="onboarding-page"><header className="signup-header"><a className="brand" href="/" aria-label="YasmineAcademy home"><Image src="/images/yassmine-academy-logo.png" alt="YasmineAcademy" width={700} height={135} priority /></a></header><section className="onboarding-layout onboarding-result"><p className="onboarding-step">Onboarding complete</p><h1>Your starting level is {result.estimatedLevel.replace('_', '-')}.</h1><p>{result.message} Your teacher will use this alongside your goals and priorities to prepare your learning plan.</p><a className="verification-button" href="/dashboard">Go to my dashboard</a></section></main>;

  return <main className="onboarding-page"><header className="signup-header"><a className="brand" href="/" aria-label="YasmineAcademy home"><Image src="/images/yassmine-academy-logo.png" alt="YasmineAcademy" width={700} height={135} priority /></a></header><section className="onboarding-layout" aria-labelledby="test-title"><p className="onboarding-step">Step 2 of 2</p><h1 id="test-title">Find your starting level.</h1><p className="onboarding-intro">This short test is not an exam. It gives your teacher a useful first indication before your lessons begin.</p>{message && !questions.length ? <LoadingState message={message} /> : <form className="assessment-form" onSubmit={submit} noValidate>{questions.map((question, index) => <fieldset className="assessment-question" key={question.id}><legend><span>{index + 1}</span>{question.prompt}</legend>{question.choices.map((choice, choiceIndex) => <label key={choice}><input type="radio" name={question.id} checked={answers[question.id] === choiceIndex} onChange={() => setAnswers((current) => ({ ...current, [question.id]: choiceIndex }))} />{choice}</label>)}</fieldset>)}<fieldset className="assessment-focus"><legend>What would you most like to work on? <small>Choose up to 4.</small></legend>{learningFocusAreas.map((area) => <label key={area}><input type="checkbox" checked={focusAreas.includes(area)} onChange={() => toggleFocus(area)} disabled={!focusAreas.includes(area) && focusAreas.length >= 4} />{focusLabels[area]}</label>)}</fieldset><div className="form-field"><label htmlFor="additional-needs">Anything else your teacher should know? <small>(optional)</small></label><textarea id="additional-needs" rows={4} maxLength={500} value={additionalNeeds} onChange={(event) => setAdditionalNeeds(event.target.value)} /></div>{message && <p className="signup-feedback form-error" role="alert">{message}</p>}<button className="register-button" type="submit" disabled={submitting}>{submitting ? 'Saving…' : 'Finish level test'}</button></form>}</section></main>;
}
