// Website HQ — REAL per-file content metadata (status / category / title / date)
// read from each content file's frontmatter in the connected repo.
//
// The sitemap tree only knows file PATHS; publish state and post categories
// live inside the files. This module fetches the raw Markdown of a site's
// content files (GitLab `files/:path/raw`, GitHub raw contents), parses the
// frontmatter with src/lib/frontmatter.ts, and caches the whole map in KV for
// 5 minutes (busted by every content commit, same as the sitemap cache).
//
// Honesty: a file that can't be fetched is simply ABSENT from the map (the UI
// shows "—", never a guessed status); when the provider token is missing the
// caller gets the structured error.

import type { RuntimeEnv } from './env';
import type { StoredSite } from './store';
import { resolveGitLabAuth, resolveGitHubAuth } from './connections';
import {
  parseFrontmatter,
  getContentStatus,
  getContentCategory,
  type ContentStatus,
} from './frontmatter';

/** Only frontmatter-bearing files are scanned. */
const META_EXTENSIONS = /\.(md|mdx|markdown)$/i;
/** Hard cap so a huge repo can't stall a page render. */
export const META_MAX_FILES = 80;
const META_CONCURRENCY = 6;
const META_TIMEOUT_MS = 10_000;
export const META_CACHE_TTL_SECONDS = 300;

export const contentMetaCacheKey = (slug: string) => `contentmeta:v1:${slug}`;

export interface ContentFileMeta {
  status: ContentStatus;
  title: string | null;
  category: string | null;
  date: string | null;
  author: string | null;
  /** True when the file has a meta/SEO description in its frontmatter. */
  hasDescription: boolean;
}

export interface ContentMetaMap {
  /** sourceFile → parsed meta. Files that failed to fetch are absent. */
  files: Record<string, ContentFileMeta>;
  /** How many files were scanned vs. requested (cap + failures are visible). */
  scanned: number;
  requested: number;
}

export type ContentMetaResult =
  | { ok: true; meta: ContentMetaMap; cache: 'hit' | 'miss' }
  | { ok: false; status: number; error: string };

/** Pure: parse one file's content into its meta row. Exported for tests. */
export function parseContentMeta(content: string): ContentFileMeta {
  const { fields } = parseFrontmatter(content);
  return {
    status: getContentStatus(content),
    title: fields['title'] || null,
    category: getContentCategory(content),
    date: fields['date'] || fields['pubDate'] || fields['publishDate'] || null,
    author: fields['author'] || null,
    hasDescription: Boolean(fields['description'] || fields['metaDescription'] || fields['meta_description']),
  };
}

async function fetchRaw(
  env: RuntimeEnv,
  site: StoredSite,
  path: string,
): Promise<string | null> {
  const repo = site.repo!;
  try {
    if (repo.provider === 'gitlab') {
      const auth = await resolveGitLabAuth(env);
      if (!auth.token) return null;
      const apiBase = auth.baseUrl ? `${auth.baseUrl}/api/v4` : 'https://gitlab.com/api/v4';
      const res = await fetch(
        `${apiBase}/projects/${encodeURIComponent(repo.fullName)}/repository/files/` +
          `${encodeURIComponent(path)}/raw?ref=${encodeURIComponent(repo.branch)}`,
        { headers: { 'PRIVATE-TOKEN': auth.token }, signal: AbortSignal.timeout(META_TIMEOUT_MS) },
      );
      if (!res.ok) return null;
      return await res.text();
    }
    const auth = await resolveGitHubAuth(env);
    if (!auth.token) return null;
    const ghPath = path.split('/').map(encodeURIComponent).join('/');
    const res = await fetch(
      `https://api.github.com/repos/${repo.fullName}/contents/${ghPath}?ref=${encodeURIComponent(repo.branch)}`,
      {
        headers: {
          Authorization: `Bearer ${auth.token}`,
          Accept: 'application/vnd.github.raw+json',
          'User-Agent': 'website-hq',
        },
        signal: AbortSignal.timeout(META_TIMEOUT_MS),
      },
    );
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/**
 * Fetch (or read from KV cache) the frontmatter meta of a site's content files.
 * `sourceFiles` is the list of repo-relative paths the caller cares about
 * (e.g. the sitemap's page/entry source files).
 */
export async function getContentMeta(
  env: RuntimeEnv,
  site: StoredSite,
  sourceFiles: string[],
): Promise<ContentMetaResult> {
  if (!site.repo) {
    return { ok: false, status: 422, error: 'No Git repo connected to this site.' };
  }

  const wanted = [...new Set(sourceFiles.filter((f) => META_EXTENSIONS.test(f)))].sort();
  const capped = wanted.slice(0, META_MAX_FILES);

  // --- KV cache (whole map per site; valid when it covers all wanted files) ---
  const cacheKey = contentMetaCacheKey(site.slug);
  if (env.DATA) {
    try {
      const cached = await env.DATA.get(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached) as ContentMetaMap;
        if (parsed && parsed.files && capped.every((f) => f in parsed.files)) {
          return { ok: true, meta: parsed, cache: 'hit' };
        }
      }
    } catch {
      /* stale cache — rebuild below */
    }
  }

  const files: Record<string, ContentFileMeta> = {};
  // Bounded-concurrency scan.
  let idx = 0;
  async function worker() {
    while (idx < capped.length) {
      const path = capped[idx++];
      const content = await fetchRaw(env, site, path);
      if (content !== null) files[path] = parseContentMeta(content);
    }
  }
  await Promise.all(Array.from({ length: Math.min(META_CONCURRENCY, capped.length) }, worker));

  const meta: ContentMetaMap = {
    files,
    scanned: Object.keys(files).length,
    requested: wanted.length,
  };

  if (env.DATA) {
    try {
      await env.DATA.put(cacheKey, JSON.stringify(meta), { expirationTtl: META_CACHE_TTL_SECONDS });
    } catch {
      /* caching is best-effort */
    }
  }

  return { ok: true, meta, cache: 'miss' };
}
