// /api/sites/[site]/content — the git-backed content editor API.
//
//   GET ?path=<repo-relative file>   → the file's real content from the provider
//                                      (base64-decoded) + conflict-safety baseRef.
//   PUT { path, content, baseRef }   → a NEW commit on the site's branch via the
//                                      provider commit API. Stale baseRef → 409
//                                      ("file changed upstream"), never a blind
//                                      overwrite. 403 → honest token-scope error.
//
// On a successful commit: updates the site's stored repo.lastCommit (short SHA)
// and busts the KV sitemap cache so the tree re-reads the repo.
//
// Auth: gated by src/middleware.ts like every /api route (401 unauthenticated).
import type { APIRoute } from 'astro';
import { getEnv } from '../../../../lib/env';
import { getSiteBySlug, setRepoLastCommit } from '../../../../lib/store';
import {
  getRepoFile,
  commitRepoFile,
  isSafeRepoPath,
  commitMessageFor,
} from '../../../../lib/content-files';
import { sitemapCacheKey } from '../../../../lib/sitemap-data';
import { repoFileUrl, repoCommitUrl } from '../../../../lib/repo-urls';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const GET: APIRoute = async ({ params, url }) => {
  const env = await getEnv();
  const site = await getSiteBySlug(env.DATA, params.site ?? '');
  if (!site) return json({ error: 'Site not found.' }, 404);
  if (!site.repo) return json({ error: 'No Git repo connected to this site.' }, 422);

  const path = url.searchParams.get('path') ?? '';
  if (!isSafeRepoPath(path)) return json({ error: 'Invalid or missing ?path.' }, 400);

  const result = await getRepoFile(env, site, path);
  if (!result.ok) return json({ error: result.error }, result.status);

  return json({
    path: result.file.path,
    branch: result.file.branch,
    provider: result.file.provider,
    content: result.file.content,
    baseRef: result.file.baseRef,
    fileUrl: repoFileUrl(site.repo, path),
  });
};

export const PUT: APIRoute = async ({ params, request }) => {
  const env = await getEnv();
  const slug = params.site ?? '';
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: 'Site not found.' }, 404);
  if (!site.repo) return json({ error: 'No Git repo connected to this site.' }, 422);

  let body: { path?: unknown; content?: unknown; baseRef?: unknown; create?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const path = typeof body.path === 'string' ? body.path : '';
  if (!isSafeRepoPath(path)) return json({ error: 'Invalid or missing path.' }, 400);
  if (typeof body.content !== 'string') {
    return json({ error: 'content must be a string (the full new file content).' }, 400);
  }
  const create = body.create === true;
  const baseRef = typeof body.baseRef === 'string' ? body.baseRef.trim() : '';
  if (!baseRef && !create) {
    return json(
      { error: 'baseRef is required — GET the file first so the commit is conflict-safe.' },
      400,
    );
  }

  const result = await commitRepoFile(env, site, {
    path,
    content: body.content,
    baseRef,
    create,
    message: create ? `add(${path}): via Website HQ` : commitMessageFor(path),
  });
  if (!result.ok) {
    return json({ error: result.error, conflict: result.conflict === true }, result.status);
  }

  // Post-commit bookkeeping (both best-effort — the commit itself landed).
  let lastCommit: string | null = null;
  if (result.shortId || result.commitId) {
    lastCommit = result.shortId ?? result.commitId!.slice(0, 8);
    try {
      await setRepoLastCommit(env.DATA, slug, lastCommit);
    } catch {
      /* roster snapshot update is best-effort */
    }
  }
  try {
    await env.DATA?.delete(sitemapCacheKey(slug));
  } catch {
    /* cache bust is best-effort */
  }

  return json({
    ok: true,
    commit: {
      id: result.commitId,
      shortId: result.shortId,
      url: result.commitUrl ?? repoCommitUrl(site.repo, result.commitId),
    },
    newBaseRef: result.newBaseRef,
    lastCommit,
  });
};
