import type { Metadata, Viewport } from 'next';
import { LanguageProvider } from '@/lib/i18n';
import { serverLang } from '@/lib/server-lang';
import { site } from '@/lib/site';
import { FeedbackNotifications } from './components/feedback-notifications';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const fr = await serverLang() === 'fr';
  return {
    metadataBase: new URL(site.url),
    title: site.name,
    description: fr ? "Cours d'anglais et soutien scolaire en ligne" : 'Online English courses and school support',
    openGraph: { type: 'website', siteName: site.name, locale: fr ? 'fr_FR' : 'en_US' },
    twitter: { card: 'summary_large_image' },
  };
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const lang = await serverLang();
  return <html lang={lang}><body><LanguageProvider lang={lang}>{children}<FeedbackNotifications /></LanguageProvider></body></html>;
}
