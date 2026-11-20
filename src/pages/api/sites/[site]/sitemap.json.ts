/**
 * GET /api/sites/[site]/sitemap.json — REAL sitemap tree for a managed site.
 *
 * Thin HTTP wrapper over the shared server helper `src/lib/sitemap-data.ts`
 * (same KV cache, same GitLab/GitHub provider logic) — server-rendered screens
 * like /sites/[site]/pages call the helper directly instead of HTTP-looping.
 *
 * Output: the flat `Sitemap` shape the diagram island consumes
 * (src/sitemap/types.ts). Auth: gated by src/middleware.ts like every other
 * /api route (unauthenticated → 401).
 *
 * Errors are STRUCTURED (JSON { error }) — never a silent empty sitemap:
 *   404 unknown site · 409 missing provider token · 422 repo isn't an Astro
 *   project / no repo connected · 502 provider API failure.
 */
import type { APIRoute } from 'astro';
import { getEnv } from '../../../../lib/env';
import { getSitemapForSite } from '../../../../lib/sitemap-data';

export const prerender = false;

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', ...extraHeaders },
  });
}

export const GET: APIRoute = async ({ params }) => {
  const env = await getEnv();
  const result = await getSitemapForSite(env, params.site ?? '');
  if (!result.ok) return json({ error: result.error }, result.status);
  return json(result.sitemap, 200, { 'x-sitemap-cache': result.cache });
};
