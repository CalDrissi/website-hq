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
 * Fetch a sitemap JSON document from a URL (the per-site sitemap endpoint).
 *
 * THROWS on any HTTP or parse failure so the island can show its visible error
 * state with the actual message — a failed fetch is NOT the same as a site that
 * genuinely has zero pages. The endpoint returns structured errors as
 * `{ error: string }`; that message is surfaced verbatim when present.
 */
export async function loadSitemap(src: string): Promise<Sitemap> {
  const res = await fetch(src);

  let body: unknown = null;
  let parseError: string | null = null;
  try {
    body = await res.json();
  } catch (err) {
    parseError = (err as Error).message;
  }

  if (!res.ok) {
    const structured =
      body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string'
        ? (body as { error: string }).error
        : null;
    throw new Error(structured ?? `HTTP ${res.status} from ${src}`);
  }
  if (parseError !== null || body === null || typeof body !== 'object') {
    throw new Error(`Invalid sitemap JSON from ${src}${parseError ? `: ${parseError}` : ''}`);
  }
  const sitemap = body as Sitemap;
  if (!Array.isArray(sitemap.pages)) {
    throw new Error(`Sitemap from ${src} has no pages array.`);
  }
  return sitemap;
}
