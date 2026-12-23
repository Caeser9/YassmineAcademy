import type { MetadataRoute } from 'next';
import { site } from '@/lib/site';

/** The pages Google should show. The legal pages join them once they are no longer a draft. */
export default function sitemap(): MetadataRoute.Sitemap {
  return ['/', '/signup', ...(site.legalDraft ? [] : ['/terms', '/privacy'])].map((path) => ({ url: `${site.url}${path}` }));
}
