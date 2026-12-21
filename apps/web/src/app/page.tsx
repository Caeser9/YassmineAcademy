import type { Metadata } from 'next';
import Image from 'next/image';
import { site } from '@/lib/site';
import { PublicOffer } from './components/public-offer';
import { SiteFooter, SiteHeader } from './components/site-shell';

export const metadata: Metadata = {
  title: `Online English courses and school support | ${site.name}`,
  description: 'Live online English courses in small groups or one-to-one, and school support from primary school to the baccalaureate.',
};

const courses = [
  { title: 'English courses', text: 'Speak with confidence, prepare for an exam or improve your English for work.', facts: ['Small group of up to 4 students, or one-to-one', 'Usually 1 hour per session', 'A level test to join the right group'] },
  { title: 'School support', text: 'Regular help for students from primary school to the baccalaureate, in a group of the same school level.', facts: ['Group of up to 10 students', 'Usually 1 h 30 per session', 'Primary, middle school, secondary and baccalaureate'] },
];

const steps = [
  ['Create your account', 'Choose school support or an English course, then take a short level test.'],
  ['Find your group', 'Compare the timetable, level and price of the open groups, and ask to join. Nothing suits you? Tell us when you are free.'],
  ['Pay for your sessions', 'Choose how many sessions you want. The teacher confirms your payment and you get a receipt.'],
  ['Learn live online', 'Join your class from your account. Your course, homework, vocabulary and notes stay in one place.'],
];

const questions = [
  ['What if I miss a session?', 'Announce your absence in your account at least 12 hours before the start and the session is not counted. After that, it is.'],
  ['What if the teacher cancels?', 'The session is not counted: you keep it for another time.'],
  ['Can I register my child?', 'Yes. Create the account with your own email address and your child’s date of birth. You follow everything from that account.'],
  ['Can I take several courses?', 'Yes. You can choose several English services and join one class for each.'],
  ['How much does it cost?', 'The price depends on the service, the format or the school level. You see it as soon as you create your free account, before you commit to anything.'],
  ['What do I need?', 'A phone, tablet or computer with a microphone, a camera and an internet connection. Classes take place on Google Meet.'],
];

export default function Home() {
  return <main className="home-page">
    <SiteHeader />

    <section className="home-hero" aria-labelledby="home-title">
      <div className="home-hero-copy">
        <p className="home-eyebrow">Live online classes</p>
        <h1 id="home-title">English courses and school support, from home.</h1>
        <p className="home-lead">Learn with a teacher in a small group or one-to-one, at fixed times every week.</p>
        <div className="home-actions">
          <a className="home-primary-action" href="/signup">Create your account</a>
          <a className="home-secondary-action" href="#services">See the services</a>
        </div>
      </div>
      <div className="home-hero-art"><Image src="/images/students-composition.png" alt="Three students learning together around a laptop" width={1550} height={1360} priority /></div>
    </section>

    <section className="home-section" id="courses" aria-labelledby="courses-title">
      <div className="home-section-heading"><h2 id="courses-title">Two ways to learn.</h2></div>
      <div className="audience-grid">{courses.map((course) => <article className="audience-card" key={course.title}>
        <h3>{course.title}</h3>
        <p>{course.text}</p>
        <ul className="audience-facts">{course.facts.map((fact) => <li key={fact}>{fact}</li>)}</ul>
        <a href="/signup">Create your account <span aria-hidden="true">→</span></a>
      </article>)}</div>
    </section>

    <section className="home-section home-services" id="services" aria-labelledby="services-title">
      <div className="home-section-heading"><h2 id="services-title">English services.</h2></div>
      <PublicOffer />
    </section>

    <section className="home-process" id="how-it-works" aria-labelledby="how-it-works-title">
      <div className="home-section-heading home-section-heading-inverse"><h2 id="how-it-works-title">How it works.</h2></div>
      <ol className="process-list process-list-four">{steps.map(([title, text], index) => <li className="process-step" key={title}>
        <span className="process-number" aria-hidden="true">{index + 1}</span><h3>{title}</h3><p>{text}</p>
      </li>)}</ol>
    </section>

    <section className="home-section" aria-labelledby="questions-title">
      <div className="home-section-heading"><h2 id="questions-title">Questions families ask.</h2></div>
      <div className="home-questions">{questions.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div>
    </section>

    <section className="home-final-cta" aria-labelledby="final-cta-title">
      <h2 id="final-cta-title">Ready to start?</h2>
      <a className="home-primary-action" href="/signup">Create your account</a>
    </section>

    <SiteFooter />
  </main>;
}
