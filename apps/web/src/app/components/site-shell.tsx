'use client';

import Image from 'next/image';
import type { ReactNode } from 'react';
import { site } from '@/lib/site';
import { AuthNavigation } from './auth-navigation';
import { LanguageSwitch } from './language-switch';
import { t } from '@/lib/i18n';

export function SiteHeader() {
  return <header className="home-header">
    <a className="home-brand" href="/" aria-label={t('{name} home', { name: site.name })}><Image src="/images/logo-yassmine-academy.png" alt={site.name} width={700} height={135} priority /></a>
    <nav className="home-nav" aria-label={t('Main navigation')}>
      <a href="/#courses">{t('Courses')}</a>
      <a href="/#services">{t('Services')}</a>
      <a href="/#how-it-works">{t('How it works')}</a>
      <AuthNavigation />
      <LanguageSwitch />
    </nav>
  </header>;
}

export function SiteFooter() {
  return <footer className="home-footer">
    <span>© {site.name}</span>
    <nav className="footer-links" aria-label={t('Footer')}>
      {site.email ? <a href={`mailto:${site.email}`}>{site.email}</a> : null}
      {site.phone ? <a href={`tel:${site.phone.replace(/[^\d+]/g, '')}`}>{site.phone}</a> : null}
      <a href="/terms">{t('Terms of use')}</a>
      <a href="/privacy">{t('Privacy')}</a>
      <a href="/login">{t('Sign in')}</a>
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
