import type { Sitemap } from './types';

/**
 * Empty sitemap — the TRUE empty state used when no real sitemap has been
 * provided (no `sitemap` prop and no `src` URL, or the fetch returned nothing).
 *
 * HARD RULE: no mock/fake data and no invented site/page names. Real sitemaps
 * come from the `sitemap-engine` output (fed via the `sitemap` prop or fetched
 * from `src`). Until that data exists for a site, the diagram renders empty.
 */
export const emptySitemap: Sitemap = {
  siteId: '',
  siteName: '',
  generatedAt: new Date(0).toISOString(),
  pages: [],
};

/** Back-compat alias — the diagram falls back to this when no data is given. */
export const stubSitemap: Sitemap = emptySitemap;

/**
 * Fetch a sitemap JSON document (e.g. produced by sitemap-engine) from a URL.
 * Returns the empty sitemap instead of throwing so an island with a bad/absent
 * `src` degrades to the true empty state rather than crashing the page.
 */
export async function loadSitemap(src: string): Promise<Sitemap> {
  try {
    const res = await fetch(src);
    if (!res.ok) return emptySitemap;
    return (await res.json()) as Sitemap;
  } catch {
    return emptySitemap;
  }
}
