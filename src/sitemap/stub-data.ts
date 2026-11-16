import type { Sitemap } from './types';

/**
 * Stub sitemap — stands in for `sitemap-engine` output until that agent ships.
 * Shape matches ./types.ts. Content mirrors the pages seen in the mockups
 * (Home / Pricing / FAQ / Contact / Blog / Dashboard / Settings).
 */
export const stubSitemap: Sitemap = {
  siteId: 'demo-site',
  siteName: 'Acme Demo',
  generatedAt: '2026-11-16T00:00:00Z',
  pages: [
    {
      id: 'home',
      title: 'Home',
      path: '/',
      status: 'published',
      languages: ['EN', 'FR', 'DE', 'NL'],
      parentId: null,
      lastEditedBy: 'Sara',
      lastEditedAt: '2026-11-12T10:00:00Z',
      seoScore: 'good',
      wordCount: 640,
      metaTitle: 'Acme — Stream everything',
      metaDescription: 'The home of Acme. Fast, simple, everywhere.',
    },
    {
      id: 'pricing',
      title: 'Pricing',
      path: '/pricing',
      status: 'unpublished-change',
      languages: ['EN', 'FR', 'DE', 'NL'],
      parentId: 'home',
      lastEditedBy: 'Cal',
      lastEditedAt: '2026-11-15T09:30:00Z',
      seoScore: 'warn',
      wordCount: 420,
      metaTitle: 'Pricing & plans',
      metaDescription: 'Simple plans for every market.',
    },
    {
      id: 'features',
      title: 'Features',
      path: '/features',
      status: 'published',
      languages: ['EN', 'FR'],
      parentId: 'home',
      lastEditedBy: 'Sara',
      lastEditedAt: '2026-11-10T14:00:00Z',
      seoScore: 'good',
      wordCount: 980,
    },
    {
      id: 'contact',
      title: 'Contact',
      path: '/contact',
      status: 'published',
      languages: ['EN', 'FR', 'DE', 'NL'],
      parentId: 'home',
      lastEditedBy: 'Mina',
      lastEditedAt: '2026-11-08T11:15:00Z',
      seoScore: 'good',
      wordCount: 120,
    },
    {
      id: 'faq',
      title: 'FAQ',
      path: '/faq',
      status: 'draft',
      languages: ['EN'],
      parentId: 'pricing',
      lastEditedBy: 'Cal',
      lastEditedAt: '2026-11-14T16:40:00Z',
      seoScore: 'poor',
      wordCount: 60,
    },
    {
      id: 'blog',
      title: 'Blog',
      path: '/blog',
      status: 'published',
      languages: ['EN', 'FR'],
      parentId: 'home',
      lastEditedBy: 'Sara',
      lastEditedAt: '2026-11-11T08:00:00Z',
      seoScore: 'good',
      wordCount: 240,
    },
    {
      id: 'blog-launch',
      title: 'Launch announcement',
      path: '/blog/launch',
      status: 'published',
      languages: ['EN'],
      parentId: 'blog',
      lastEditedBy: 'Mina',
      lastEditedAt: '2026-11-09T12:00:00Z',
      seoScore: 'warn',
      wordCount: 1200,
    },
    {
      id: 'blog-guide',
      title: 'Setup guide',
      path: '/blog/setup-guide',
      status: 'draft',
      languages: ['EN'],
      parentId: 'blog',
      lastEditedBy: 'Cal',
      lastEditedAt: '2026-11-13T18:20:00Z',
      seoScore: 'warn',
      wordCount: 860,
    },
    {
      id: 'features-mobile',
      title: 'Mobile app',
      path: '/features/mobile',
      status: 'published',
      languages: ['EN', 'FR'],
      parentId: 'features',
      lastEditedBy: 'Sara',
      lastEditedAt: '2026-11-07T09:00:00Z',
      seoScore: 'good',
      wordCount: 500,
    },
  ],
};

/**
 * Fetch a sitemap JSON document (e.g. produced by sitemap-engine) from a URL.
 * Falls back to throwing so the caller can decide how to surface errors.
 */
export async function loadSitemap(src: string): Promise<Sitemap> {
  const res = await fetch(src);
  if (!res.ok) {
    throw new Error(`Failed to load sitemap from ${src}: ${res.status}`);
  }
  return (await res.json()) as Sitemap;
}
