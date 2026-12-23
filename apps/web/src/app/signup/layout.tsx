import type { Metadata } from 'next';
import { serverLang } from '@/lib/server-lang';
import { site } from '@/lib/site';

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...(await serverLang() === 'fr' ? {
      title: `Créer un compte | ${site.name}`,
      description: `Inscrivez-vous à ${site.name} pour suivre des cours d'anglais ou du soutien scolaire en ligne.`,
    } : {
      title: `Create an account | ${site.name}`,
      description: `Register with ${site.name} for online English courses or school support.`,
    }),
    alternates: { canonical: '/signup' },
  };
}

export default function SignupLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
