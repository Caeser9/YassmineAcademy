import Image from 'next/image';
import { AuthNavigation } from './components/auth-navigation';

const audience = [
  ['Teenagers', 'Build confidence for school, exams and everyday conversations.'],
  ['Adults', 'Learn practical English for work, travel and your next opportunity.'],
];

const steps = [
  ['1', 'Choose a time', 'See available lessons in your own time zone.'],
  ['2', 'Choose your path', 'School support in a small group, or an English course in a group or one-to-one.'],
  ['3', 'Keep progressing', 'Find your notes, homework and vocabulary in one place.'],
];

export default function Home() {
  return (
    <main className="home-page">
      <header className="home-header">
        <a className="home-brand" href="/" aria-label="YasmineAcademy home">
          <Image src="/images/yassmine-academy-logo.png" alt="YasmineAcademy" width={700} height={135} priority />
        </a>
        <nav className="home-nav" aria-label="Main navigation">
          <a href="#lessons">Lessons</a>
          <a href="#how-it-works">How it works</a>
          <AuthNavigation />
        </nav>
      </header>

      <section className="home-hero" aria-labelledby="home-title">
        <div className="home-hero-copy">
          <p className="home-eyebrow">Private English lessons online</p>
          <h1 id="home-title">English that moves with your life.</h1>
          <p className="home-lead">Personal lessons for teenagers and adults, shaped around your goals, your pace and your schedule.</p>
          <div className="home-actions">
            <a className="home-primary-action" href="/signup">Create your account</a>
            <a className="home-secondary-action" href="#lessons">Explore lessons</a>
          </div>
        </div>
        <div className="home-hero-art" aria-label="Students learning together">
          <Image src="/images/students-composition.png" alt="Three students studying English together around a laptop" width={1550} height={1360} priority />
        </div>
      </section>

      <section className="home-section" id="lessons" aria-labelledby="lessons-title">
        <div className="home-section-heading">
          <p className="home-eyebrow">Lessons made for you</p>
          <h2 id="lessons-title">Learn English with a clear direction.</h2>
          <p>Every lesson is one-to-one. We focus on the English you need and keep your progress visible from week to week.</p>
        </div>
        <div className="audience-grid">
          {audience.map(([title, description]) => (
            <article className="audience-card" key={title}>
              <p className="audience-number" aria-hidden="true">{title === 'Teenagers' ? '01' : '02'}</p>
              <h3>{title}</h3>
              <p>{description}</p>
              <a href="/signup">Start learning <span aria-hidden="true">→</span></a>
            </article>
          ))}
        </div>
      </section>

      <section className="home-process" id="how-it-works" aria-labelledby="how-it-works-title">
        <div className="home-section-heading home-section-heading-inverse">
          <p className="home-eyebrow">Simple from the start</p>
          <h2 id="how-it-works-title">A lesson plan that fits your week.</h2>
        </div>
        <ol className="process-list">
          {steps.map(([number, title, description]) => (
            <li className="process-step" key={number}>
              <span className="process-number">{number}</span>
              <h3>{title}</h3>
              <p>{description}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="home-final-cta" aria-labelledby="final-cta-title">
        <p className="home-eyebrow">Ready when you are</p>
        <h2 id="final-cta-title">Make your next English lesson count.</h2>
        <a className="home-primary-action" href="/signup">Create your account</a>
      </section>

      <footer className="home-footer">
        <span>© YasmineAcademy</span>
        <a href="/login">Sign in</a>
      </footer>
    </main>
  );
}
