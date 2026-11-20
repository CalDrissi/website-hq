/**
 * Shared server-side sitemap data source — the single place that turns a
 * managed site's connected Git repo into the real `Sitemap` tree.
 *
 * Used by BOTH:
 *   - the API route `/api/sites/[site]/sitemap.json` (feeds the diagram island)
 *   - server-rendered screens (`/sites/[site]/pages`, `/sites/[site]/posts`)
 * so pages call this directly instead of HTTP-looping back into the Worker.
 *
 * Behavior (unchanged from the original API route):
 *   - Lists the repo tree via the provider API (GitLab `repository/tree`
 *     recursive w/ pagination, GitHub recursive git-trees).
 *   - Maps file paths → routes/titles with the pure logic in
 *     src/sitemap/route-mapping.ts (with the `pages/` content-plan fallback).
 *   - Caches the result in KV (binding DATA) for 5 minutes.
 *   - Errors are STRUCTURED — never a silent empty sitemap:
 *       404 unknown site · 409 missing provider token · 422 repo isn't an
 *       Astro project / no repo connected · 502 provider API failure.
 */

import type { RuntimeEnv } from './env';
import { getSiteBySlug, type StoredSite } from './store';
import { resolveGitLabAuth, resolveGitHubAuth } from './connections';
import { buildSitemapFromFileList } from '../sitemap/route-mapping';
import type { Sitemap, SitemapPage } from '../sitemap/types';

export const SITEMAP_CACHE_TTL_SECONDS = 300; // ~5 min

// v2: cache entries now carry sourceFile/kind/collection per page.
const cacheKeyFor = (slug: string) => `sitemap:v2:${slug}`;

export type SitemapResult =
  | { ok: true; sitemap: Sitemap; site: StoredSite; cache: 'hit' | 'miss' }
  | { ok: false; status: number; error: string; site?: StoredSite };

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

/**
 * Build (or read from KV cache) the real sitemap for a managed site's
 * connected repo. Same semantics as the sitemap API route — structured errors,
 * 5-minute KV cache, GitLab/GitHub provider logic.
 */
export async function getSitemapForSite(env: RuntimeEnv, slug: string): Promise<SitemapResult> {
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return { ok: false, status: 404, error: `Unknown site "${slug}".` };
  if (!site.repo) {
    return {
      ok: false,
      status: 422,
      error: 'No Git repo connected to this site — connect one to generate its sitemap.',
      site,
    };
  }

  // --- KV cache (5 min) ---
  const cacheKey = cacheKeyFor(slug);
  if (env.DATA) {
    const cached = await env.DATA.get(cacheKey);
    if (cached) {
      try {
        const parsed = JSON.parse(cached) as Sitemap;
        return { ok: true, sitemap: parsed, site, cache: 'hit' };
      } catch {
        /* stale/corrupt cache — rebuild below */
      }
    }
  }

  const { provider, fullName, branch } = site.repo;

  let listing: { ok: true; files: string[] } | { ok: false; status: number; error: string };
  if (provider === 'gitlab') {
    // In-app connection first, GITLAB_TOKEN env fallback.
    const auth = await resolveGitLabAuth(env);
    if (!auth.token) {
      return {
        ok: false,
        status: 409,
        error: 'GitLab is not connected — add a token in Settings → Connections (/settings).',
        site,
      };
    }
    listing = await listGitLabTree(fullName, branch, auth.token, auth.baseUrl);
  } else if (provider === 'github') {
    // In-app connection first, GITHUB_TOKEN env fallback.
    const auth = await resolveGitHubAuth(env);
    if (!auth.token) {
      return {
        ok: false,
        status: 409,
        error: 'GitHub is not connected — add a token in Settings → Connections (/settings).',
        site,
      };
    }
    listing = await listGitHubTree(fullName, branch, auth.token);
  } else {
    return { ok: false, status: 422, error: `Unsupported repo provider "${provider}".`, site };
  }

  if (!listing.ok) return { ok: false, status: listing.status, error: listing.error, site };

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
    return {
      ok: false,
      status: 422,
      error:
        `Repo ${fullName} doesn't look like an Astro project — no src/pages (or pages/) directory on branch ${branch}.`,
      site,
    };
  }

  if (env.DATA) {
    try {
      await env.DATA.put(cacheKey, JSON.stringify(sitemap), {
        expirationTtl: SITEMAP_CACHE_TTL_SECONDS,
      });
    } catch {
      /* caching is best-effort */
    }
  }

  return { ok: true, sitemap, site, cache: 'miss' };
}

/**
 * Web URL of a repo file on the provider (GitLab `/-/blob/`, GitHub `/blob/`).
 * Returns null for synthetic nodes with no source file.
 */
export function repoFileUrl(
  repo: { provider: 'github' | 'gitlab'; url: string; branch: string },
  sourceFile: string | null | undefined,
): string | null {
  if (!sourceFile) return null;
  const base = repo.url.replace(/\/+$/, '');
  const path = sourceFile
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return repo.provider === 'gitlab'
    ? `${base}/-/blob/${encodeURIComponent(repo.branch)}/${path}`
    : `${base}/blob/${encodeURIComponent(repo.branch)}/${path}`;
}

/** Collection names we treat as blog posts on the Posts screen. */
const POST_COLLECTIONS = /^(blog|posts?|articles?|news)$/i;

/** True when a sitemap node is a blog-post entry (content/blog, posts/, …). */
export function isPostPage(page: SitemapPage): boolean {
  if (page.kind !== 'entry') return false;
  if (page.collection && POST_COLLECTIONS.test(page.collection)) return true;
  return /^\/(blog|posts|news|articles)(\/|$)/.test(page.path);
}
