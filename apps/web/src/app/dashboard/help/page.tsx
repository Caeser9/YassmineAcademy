'use client';

import { useStudentDashboard } from '../components/student-dashboard-provider';
import { lazyText, t } from '@/lib/i18n';
import { site } from '@/lib/site';

const topics = lazyText([
  { title: 'Groups and sessions', questions: [
    { question: 'How do I join a group?', answer: 'Choose a group that suits your level and your times, then click “Ask to join”. The answer of your teacher arrives in your notifications.', href: '/dashboard/groups', link: 'Find a group' },
    { question: 'No group suits me. What can I do?', answer: 'Give your free times at the bottom of the groups page. Your teacher sees them when creating a new group.', href: '/dashboard/groups', link: 'Give my free times' },
    { question: 'How do I join a session?', answer: 'Open your lessons and click “Join lesson”. The button opens five minutes before the start. The session takes place in our online classroom, in a new tab.', href: '/dashboard/lessons', link: 'My lessons' },
    { question: 'The button to join does not work.', answer: 'Check that the session starts in less than 5 minutes and that you have a session left. If your teacher has not started yet, wait on the page: the button turns green by itself.', href: '/dashboard/lessons', link: 'My lessons' },
    { question: 'I cannot come to a session.', answer: 'Announce your absence on the session, before the time shown there: the session is not counted. After that time it is counted, but telling your teacher still helps.', href: '/dashboard/lessons', link: 'My lessons' },
  ] },
  { title: 'Payments', questions: [
    { question: 'How do I pay?', answer: 'Pay with one of the methods shown, then fill in “Tell us you paid” and add a photo or a screenshot as proof if you have one.', href: '/dashboard/payments', link: 'Payments' },
    { question: 'I paid, but my sessions are not there.', answer: 'They are added once your teacher confirms that the money has arrived. You get a notification at that moment.', href: '/dashboard/payments', link: 'My payments' },
    { question: 'Where is my receipt?', answer: 'On the payments page, next to each confirmed payment, as a PDF.', href: '/dashboard/payments', link: 'My payments' },
    { question: 'How are my sessions counted?', answer: 'Each session uses one credit when it ends. A session cancelled by your teacher, or an absence announced in time, uses none.', href: '/dashboard/credits', link: 'My credits' },
  ] },
  { title: 'Course and homework', questions: [
    { question: 'Why is a unit locked?', answer: 'Units open one at a time, after each session.', href: '/dashboard/course', link: 'My course' },
    { question: 'My homework is finished. What now?', answer: 'Click “Mark as completed” and confirm. Your teacher sees that it was done on time.', href: '/dashboard/homework', link: 'Homework' },
  ] },
  { title: 'My account', questions: [
    { question: 'How do I change my services or my language?', answer: 'Both are in your profile. The FR / EN button at the top of every page also changes the language.', href: '/dashboard/profile', link: 'My profile' },
    { question: 'How do I change my password?', answer: 'Ask for a link with “Forgot your password?”. It arrives by email. For your safety, your devices are then signed out.', href: '/forgot-password', link: 'Change my password' },
  ] },
] as const);

export default function HelpPage() {
  const { startTour } = useStudentDashboard();
  return <>
    <section className="dashboard-hero" aria-labelledby="help-title">
      <p className="home-eyebrow">{t('Help')}</p>
      <h1 id="help-title">{t('How can we help you?')}</h1>
      <p>{t('The answers to the most common questions. You can also see the tour of your space again.')}</p>
      <button className="register-button compact" type="button" onClick={startTour}>{t('See the tour again')}</button>
    </section>
    {topics.map((topic) => <section className="dashboard-section" key={topic.title}>
      <h2>{topic.title}</h2>
      <div className="home-questions help-questions">{topic.questions.map((item) => <details key={item.question}>
        <summary>{item.question}</summary>
        <p>{item.answer} <a href={item.href}>{item.link} →</a></p>
      </details>)}</div>
    </section>)}
    {site.email || site.phone ? <section className="dashboard-section">
      <h2>{t('Another question?')}</h2>
      <p>{t('Write to us:')} {site.email ? <a href={`mailto:${site.email}`}>{site.email}</a> : null}{site.email && site.phone ? ' · ' : ''}{site.phone}</p>
    </section> : null}
  </>;
}
