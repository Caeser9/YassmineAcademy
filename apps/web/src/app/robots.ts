import type { MetadataRoute } from 'next';
import { site } from '@/lib/site';

/** The private pages are not listed here: they carry `noindex` (next.config.ts), which Google must be able to read. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', allow: '/', disallow: '/api/' }, sitemap: `${site.url}/sitemap.xml` };
}
