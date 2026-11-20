/**
 * GET /api/sites/[site]/sitemap.json — REAL sitemap tree for a managed site.
 *
 * Generated at request time from the site's connected Git repo: we list the
 * repo tree via the provider API (GitLab `repository/tree?recursive=true`, or
 * GitHub `git/trees/{branch}?recursive=1`), filter `src/pages/**` + content
 * collections, and map file paths → routes/titles with the pure logic ported
 * from packages/sitemap-engine (src/sitemap/route-mapping.ts — the engine's
 * fs crawler can't run on Workers).
 *
 * Output: the flat `Sitemap` shape the diagram island consumes
 * (src/sitemap/types.ts). Results are cached in KV (binding DATA) for 5
 * minutes to avoid hammering the provider. Auth: gated by src/middleware.ts
 * like every other /api route (unauthenticated → 401).
 *
 * Errors are STRUCTURED (JSON { error }) — never a silent empty sitemap:
 *   404 unknown site · 409 missing provider token · 422 repo isn't an Astro
 *   project · 502 provider API failure.
 */
import type { APIRoute } from 'astro';
import { getEnv } from '../../../../lib/env';
import { getSiteBySlug } from '../../../../lib/store';
import { normalizeGitLabUrl } from '../../../../gitlab/repo';
import { buildSitemapFromFileList } from '../../../../sitemap/route-mapping';
import type { Sitemap } from '../../../../sitemap/types';

export const prerender = false;

const CACHE_TTL_SECONDS = 300; // ~5 min

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', ...extraHeaders },
  });
}

/** List all blob paths in a GitLab repo (handles pagination). */
async function listGitLabTree(
  fullName: string,
  branch: string,
  token: string,
  gitlabUrl: string | null,
): Promise<{ ok: true; files: string[] } | { ok: false; status: number; error: string }> {
  const apiBase = gitlabUrl ? `${gitlabUrl}/api/v4` : 'https://gitlab.com/api/v4';
  const encoded = encodeURIComponent(fullName);
  const files: string[] = [];
  let page: string | null = '1';
  let guard = 0;

  while (page && guard++ < 30) {
    const url =
      `${apiBase}/projects/${encoded}/repository/tree` +
      `?recursive=true&per_page=100&ref=${encodeURIComponent(branch)}&page=${page}`;
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { 'PRIVATE-TOKEN': token, Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      return { ok: false, status: 502, error: `GitLab is not reachable: ${(err as Error).message}` };
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, status: 502, error: `GitLab rejected the token (${res.status}) for ${fullName}.` };
    }
    if (res.status === 404) {
      return { ok: false, status: 502, error: `GitLab repo ${fullName} (ref ${branch}) not found or not accessible.` };
    }
    if (!res.ok) {
      return { ok: false, status: 502, error: `GitLab tree API error (${res.status}).` };
    }
    const items = (await res.json()) as Array<{ path?: string; type?: string }>;
    for (const it of items) {
      if (it.type === 'blob' && it.path) files.push(it.path);
    }
    page = res.headers.get('x-next-page') || null;
    if (page === '') page = null;
  }

  return { ok: true, files };
}

/** List all blob paths in a GitHub repo via the recursive git-trees API. */
async function listGitHubTree(
  fullName: string,
  branch: string,
  token: string,
): Promise<{ ok: true; files: string[] } | { ok: false; status: number; error: string }> {
  const url = `https://api.github.com/repos/${fullName}/git/trees/${encodeURIComponent(branch)}?recursive=1`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'website-hq',
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    return { ok: false, status: 502, error: `GitHub is not reachable: ${(err as Error).message}` };
  }
  if (res.status === 401 || res.status === 403) {
    return { ok: false, status: 502, error: `GitHub rejected the token (${res.status}) for ${fullName}.` };
  }
  if (res.status === 404) {
    return { ok: false, status: 502, error: `GitHub repo ${fullName} (ref ${branch}) not found or not accessible.` };
  }
  if (!res.ok) {
    return { ok: false, status: 502, error: `GitHub trees API error (${res.status}).` };
  }
  const data = (await res.json()) as { tree?: Array<{ path?: string; type?: string }> };
  const files = (data.tree ?? [])
    .filter((it) => it.type === 'blob' && it.path)
    .map((it) => it.path as string);
  return { ok: true, files };
}

export const GET: APIRoute = async ({ params }) => {
  const slug = params.site ?? '';
  const env = await getEnv();

  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: `Unknown site "${slug}".` }, 404);
  if (!site.repo) {
    return json({ error: 'No Git repo connected to this site — connect one to generate its sitemap.' }, 422);
  }

  // --- KV cache (5 min) ---
  const cacheKey = `sitemap:${slug}`;
  if (env.DATA) {
    const cached = await env.DATA.get(cacheKey);
    if (cached) {
      try {
        const parsed = JSON.parse(cached) as Sitemap;
        return json(parsed, 200, { 'x-sitemap-cache': 'hit' });
      } catch {
        /* stale/corrupt cache — rebuild below */
      }
    }
  }

  const { provider, fullName, branch } = site.repo;

  let listing: { ok: true; files: string[] } | { ok: false; status: number; error: string };
  if (provider === 'gitlab') {
    const token = (env.GITLAB_TOKEN ?? '').trim();
    if (!token) {
      return json({ error: 'No GitLab token configured (Worker secret GITLAB_TOKEN).' }, 409);
    }
    listing = await listGitLabTree(fullName, branch, token, normalizeGitLabUrl(env.GITLAB_URL));
  } else if (provider === 'github') {
    const token = (env.GITHUB_TOKEN ?? '').trim();
    if (!token) {
      return json({ error: 'No GitHub token configured (Worker secret GITHUB_TOKEN).' }, 409);
    }
    listing = await listGitHubTree(fullName, branch, token);
  } else {
    return json({ error: `Unsupported repo provider "${provider}".` }, 422);
  }

  if (!listing.ok) return json({ error: listing.error }, listing.status);

  let sitemap = buildSitemapFromFileList(listing.files, {
    siteId: slug,
    siteName: site.name,
  });

  // Fallback for content-plan repos: no src/pages, but a top-level pages/ dir
  // of page files (e.g. pages/01-accueil.md). Still the repo's REAL structure.
  if (!sitemap) {
    sitemap = buildSitemapFromFileList(listing.files, {
      siteId: slug,
      siteName: site.name,
      pagesDir: 'pages',
      contentDir: 'content',
    });
  }

  if (!sitemap) {
    return json(
      {
        error:
          `Repo ${fullName} doesn't look like an Astro project — no src/pages (or pages/) directory on branch ${branch}.`,
      },
      422,
    );
  }

  if (env.DATA) {
    try {
      await env.DATA.put(cacheKey, JSON.stringify(sitemap), { expirationTtl: CACHE_TTL_SECONDS });
    } catch {
      /* caching is best-effort */
    }
  }

  return json(sitemap, 200, { 'x-sitemap-cache': 'miss' });
};
