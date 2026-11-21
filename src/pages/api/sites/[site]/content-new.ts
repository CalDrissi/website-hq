// /api/sites/[site]/content-new — create a NEW page/post in the connected repo.
//
//   GET  ?kind=page|post&title=…  → { path } the file WOULD be created at
//                                   (live repo tree + detected layout; honest
//                                   refusal when a .md file wouldn't render).
//   POST { kind, title, status?, body?, category? }
//                                 → builds frontmatter + skeleton body and
//                                   commits the new file via the provider
//                                   commit API (create — 409 if it exists,
//                                   403 honest token-scope error).
//
// Auth: gated by src/middleware.ts like every /api route.
import type { APIRoute } from 'astro';
import { getEnv } from '../../../../lib/env';
import { getSiteBySlug, setRepoLastCommit } from '../../../../lib/store';
import { commitRepoFile } from '../../../../lib/content-files';
import { buildNewContentFile } from '../../../../lib/frontmatter';
import { newPagePath, newPostPath, type NewPathResult } from '../../../../lib/content-naming';
import { getSitemapForSite, isPostPage, listRepoTree, sitemapCacheKey } from '../../../../lib/sitemap-data';
import { contentMetaCacheKey } from '../../../../lib/content-meta';
import { repoCommitUrl } from '../../../../lib/repo-urls';
import { actorFromContext } from '../../../../lib/auth/actor';
import { appendAudit } from '../../../../lib/audit';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function resolvePath(
  env: Awaited<ReturnType<typeof getEnv>>,
  site: NonNullable<Awaited<ReturnType<typeof getSiteBySlug>>>,
  kind: 'page' | 'post',
  title: string,
): Promise<NewPathResult | { ok: false; reason: string; status: number }> {
  const tree = await listRepoTree(env, site);
  if (!tree.ok) return { ok: false, reason: tree.error, status: tree.status };

  if (kind === 'page') return newPagePath(tree.files, title);

  // Posts: prefer the directory existing posts live in (real sitemap data).
  let existingPostFiles: string[] = [];
  const sm = await getSitemapForSite(env, site.slug);
  if (sm.ok) {
    existingPostFiles = sm.sitemap.pages
      .filter(isPostPage)
      .map((p) => p.sourceFile)
      .filter((f): f is string => Boolean(f));
  }
  return newPostPath(tree.files, title, existingPostFiles);
}

export const GET: APIRoute = async ({ params, url }) => {
  const env = await getEnv();
  const site = await getSiteBySlug(env.DATA, params.site ?? '');
  if (!site) return json({ error: 'Site not found.' }, 404);
  if (!site.repo) return json({ error: 'No Git repo connected to this site.' }, 422);

  const kind = url.searchParams.get('kind') === 'post' ? 'post' : 'page';
  const title = (url.searchParams.get('title') ?? '').trim();
  if (!title) return json({ error: 'title is required.' }, 400);

  const resolved = await resolvePath(env, site, kind, title);
  if (!resolved.ok) {
    return json({ error: resolved.reason }, 'status' in resolved ? resolved.status : 422);
  }
  return json({ ok: true, path: resolved.path, branch: site.repo.branch });
};

export const POST: APIRoute = async ({ params, request, cookies }) => {
  const env = await getEnv();
  const slug = params.site ?? '';
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: 'Site not found.' }, 404);
  if (!site.repo) return json({ error: 'No Git repo connected to this site.' }, 422);

  let body: { kind?: unknown; title?: unknown; status?: unknown; body?: unknown; category?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const kind = body.kind === 'post' ? 'post' : body.kind === 'page' ? 'page' : null;
  if (!kind) return json({ error: 'kind must be "page" or "post".' }, 400);
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) return json({ error: 'title is required.' }, 400);
  if (title.length > 160) return json({ error: 'title is too long (max 160 chars).' }, 400);
  const status = body.status === 'published' ? 'published' : 'draft';
  const bodyText = typeof body.body === 'string' ? body.body.slice(0, 20_000) : '';
  const category = typeof body.category === 'string' ? body.category.trim().slice(0, 60) : '';

  const resolved = await resolvePath(env, site, kind, title);
  if (!resolved.ok) {
    return json({ error: resolved.reason }, 'status' in resolved ? resolved.status : 422);
  }

  const content = buildNewContentFile({
    title,
    status,
    ...(kind === 'post' ? { date: new Date().toISOString().slice(0, 10) } : {}),
    ...(category ? { category } : {}),
    body: bodyText,
  });

  const result = await commitRepoFile(env, site, {
    path: resolved.path,
    content,
    baseRef: '',
    create: true,
    message: `add(${resolved.path}): new ${kind} via Website HQ`,
  });
  // Audit the commit ATTEMPT (success or failure; provider 403 = blocked).
  try {
    const actor = await actorFromContext(env, cookies);
    await appendAudit(env.DATA, {
      actor: actor?.username ?? 'unknown',
      action: 'content.create',
      target: resolved.path,
      siteSlug: slug,
      detail: result.ok
        ? `new ${kind} — commit ${result.shortId ?? result.commitId?.slice(0, 8) ?? 'ok'}`
        : `failed (HTTP ${result.status}): ${result.error}`,
      blocked: !result.ok && result.status === 403,
    });
  } catch { /* best-effort */ }
  if (!result.ok) {
    return json({ error: result.error, conflict: result.conflict === true }, result.status);
  }

  // Bookkeeping: fresh lastCommit snapshot + cache busts (both best-effort).
  if (result.shortId || result.commitId) {
    try {
      await setRepoLastCommit(env.DATA, slug, result.shortId ?? result.commitId!.slice(0, 8));
    } catch {
      /* best-effort */
    }
  }
  try {
    await env.DATA?.delete(sitemapCacheKey(slug));
    await env.DATA?.delete(contentMetaCacheKey(slug));
  } catch {
    /* best-effort */
  }

  return json({
    ok: true,
    path: resolved.path,
    commit: {
      id: result.commitId,
      shortId: result.shortId,
      url: result.commitUrl ?? repoCommitUrl(site.repo, result.commitId),
    },
  });
};
