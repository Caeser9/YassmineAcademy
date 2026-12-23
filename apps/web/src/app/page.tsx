import type { Metadata } from 'next';
import { site } from '@/lib/site';
import { serverLang } from '@/lib/server-lang';
import { HomeContent } from './components/home-content';

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...(await serverLang() === 'fr' ? {
      title: `${site.name} | Cours d'anglais et soutien scolaire en ligne`,
      description: `${site.name} : cours d'anglais en direct, en petit groupe ou en individuel, et soutien scolaire du primaire au baccalauréat.`,
    } : {
      title: `${site.name} | Online English courses and school support`,
      description: `${site.name}: live online English courses in small groups or one-to-one, and school support from primary school to the baccalaureate.`,
    }),
    alternates: { canonical: '/' },
  };
}

/** Who we are, in the format search engines read: the name, the official address and the logo. */
const identity = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'WebSite', '@id': `${site.url}/#website`, name: site.name, alternateName: 'YassmineAcademy', url: `${site.url}/`, publisher: { '@id': `${site.url}/#academy` } },
    {
      '@type': 'EducationalOrganization', '@id': `${site.url}/#academy`, name: site.name, url: `${site.url}/`, logo: `${site.url}/icon.png`,
      description: "Cours d'anglais et soutien scolaire en ligne.",
      ...(site.email ? { email: site.email } : {}), ...(site.phone ? { telephone: site.phone } : {}),
    },
  ],
};

export default function Home() {
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(identity).replace(/</g, '\\u003c') }} />
    <HomeContent />
  </>;
}
