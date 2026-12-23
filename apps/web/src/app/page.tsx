import type { Metadata } from 'next';
import { site } from '@/lib/site';
import { serverLang } from '@/lib/server-lang';
import { HomeContent } from './components/home-content';

export async function generateMetadata(): Promise<Metadata> {
  return await serverLang() === 'fr' ? {
    title: `Cours d'anglais et soutien scolaire en ligne | ${site.name}`,
    description: "Cours d'anglais en direct, en petit groupe ou en individuel, et soutien scolaire du primaire au baccalauréat.",
  } : {
    title: `Online English courses and school support | ${site.name}`,
    description: 'Live online English courses in small groups or one-to-one, and school support from primary school to the baccalaureate.',
  };
}

export default function Home() {
  return <HomeContent />;
}
