import type { Metadata, Viewport } from 'next';
import { LanguageProvider } from '@/lib/i18n';
import { serverLang } from '@/lib/server-lang';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Yassmine Academy', description: await serverLang() === 'fr' ? "Cours d'anglais et soutien scolaire en ligne" : 'Online English courses and school support' };
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const lang = await serverLang();
  return <html lang={lang}><body><LanguageProvider lang={lang}>{children}</LanguageProvider></body></html>;
}
