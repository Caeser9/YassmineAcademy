import Image from 'next/image';
import type { ReactNode } from 'react';
import { site } from '@/lib/site';
import { AuthNavigation } from './auth-navigation';

export function SiteHeader() {
  return <header className="home-header">
    <a className="home-brand" href="/" aria-label={`${site.name} home`}><Image src="/images/yassmine-academy-logo.png" alt={site.name} width={700} height={135} priority /></a>
    <nav className="home-nav" aria-label="Main navigation">
      <a href="/#courses">Courses</a>
      <a href="/#services">Services</a>
      <a href="/#how-it-works">How it works</a>
      <AuthNavigation />
    </nav>
  </header>;
}

export function SiteFooter() {
  return <footer className="home-footer">
    <span>© {site.name}</span>
    <nav className="footer-links" aria-label="Footer">
      {site.email ? <a href={`mailto:${site.email}`}>{site.email}</a> : null}
      {site.phone ? <a href={`tel:${site.phone.replace(/[^\d+]/g, '')}`}>{site.phone}</a> : null}
      <a href="/terms">Terms of use</a>
      <a href="/privacy">Privacy</a>
      <a href="/login">Sign in</a>
    </nav>
  </footer>;
}

/** A value from `site`, or a visible mark while it is missing. */
export function Fill({ value, what }: { value: string; what: string }) {
  return value ? <>{value}</> : <mark className="legal-missing">[{what} : à compléter]</mark>;
}

/** Layout of the legal pages. They are in French: the families must be able to understand them. */
export function LegalPage({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return <main className="home-page">
    <SiteHeader />
    <article className="legal-page" lang="fr">
      <h1>{title}</h1>
      <p className="legal-date">Dernière mise à jour : {site.legalUpdated}</p>
      {site.legalDraft ? <p className="class-notice class-notice-warning">Version de travail : ce texte doit encore être complété et relu par un professionnel du droit.</p> : null}
      <p>{intro}</p>
      {children}
    </article>
    <SiteFooter />
  </main>;
}
