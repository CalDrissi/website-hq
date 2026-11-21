// /api/sites/[site]/content — the git-backed content editor API.
//
//   GET    ?path=<repo-relative file>  → the file's real content from the provider
//                                        (base64-decoded) + conflict-safety baseRef.
//   PUT    { path, content, baseRef }  → a NEW commit on the site's branch via the
//                                        provider commit API. Stale baseRef → 409
//                                        ("file changed upstream"), never a blind
//                                        overwrite. 403 → honest token-scope error.
//          { ..., create: true }       → create a NEW file (POST on GitLab, no-sha
//                                        PUT on GitHub); 409 when it already exists.
//          { ..., base64: true, upsert: true } → binary asset upload (logo/favicon):
//                                        content is base64; the server STATs the
//                                        file first to decide create vs update and
//                                        to fetch the conflict ref.
//   PATCH  { path, status }            → publish/unpublish: read the file, toggle
//                                        its frontmatter publish state (preserving
//                                        every other byte), commit the edit.
//   DELETE { path, baseRef }           → a commit that REMOVES the file (GitLab/
//                                        GitHub delete-file API), conflict-guarded.
//
// On every successful commit: updates the site's stored repo.lastCommit (short
// SHA) and busts the KV sitemap + content-meta caches so screens re-read the repo.
//
// Auth: gated by src/middleware.ts like every /api route (401 unauthenticated).
import type { APIRoute } from 'astro';
import { getEnv } from '../../../../lib/env';
import type { RuntimeEnv } from '../../../../lib/env';
import { getSiteBySlug, setRepoLastCommit, type StoredSite } from '../../../../lib/store';
import {
  getRepoFile,
  commitRepoFile,
  deleteRepoFile,
  statRepoFile,
  isSafeRepoPath,
  commitMessageFor,
  type CommitFileResult,
} from '../../../../lib/content-files';
import { setContentStatus, getContentStatus, setFrontmatterField } from '../../../../lib/frontmatter';
import { sitemapCacheKey } from '../../../../lib/sitemap-data';
import { contentMetaCacheKey } from '../../../../lib/content-meta';
import { repoFileUrl, repoCommitUrl } from '../../../../lib/repo-urls';
import { actorFromContext } from '../../../../lib/auth/actor';
import { appendAudit, type AuditAction } from '../../../../lib/audit';
import type { APIContext } from 'astro';

export const prerender = false;

/**
 * Audit every commit ATTEMPT — successes with the short sha, failures with the
 * provider's reason; a provider 403 (read-only token) is noted as blocked.
 * Best-effort: can never break the commit path.
 */
async function auditCommitAttempt(
  env: RuntimeEnv,
  cookies: APIContext['cookies'],
  slug: string,
  action: AuditAction,
  path: string,
  outcome: { ok: true; shortId?: string; commitId?: string } | { ok: false; status: number; error: string },
): Promise<void> {
  try {
    const actor = await actorFromContext(env, cookies);
    await appendAudit(env.DATA, {
      actor: actor?.username ?? 'unknown',
      action,
      target: path,
      siteSlug: slug,
      detail: outcome.ok
        ? `commit ${outcome.shortId ?? outcome.commitId?.slice(0, 8) ?? 'ok'}`
        : `failed (HTTP ${outcome.status}): ${outcome.error}`,
      blocked: !outcome.ok && outcome.status === 403,
    });
  } catch {
    /* audit is best-effort */
  }
}

/** Honest cap for in-repo binary asset uploads (base64 payloads). */
export const UPLOAD_MAX_BYTES = 100 * 1024;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Post-commit bookkeeping shared by PUT/PATCH/DELETE. */
async function afterCommit(
  env: RuntimeEnv,
  site: StoredSite,
  slug: string,
  result: Extract<CommitFileResult, { ok: true }>,
) {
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
    await env.DATA?.delete(contentMetaCacheKey(slug));
  } catch {
    /* cache bust is best-effort */
  }
  return json({
    ok: true,
    commit: {
      id: result.commitId,
      shortId: result.shortId,
      url: result.commitUrl ?? repoCommitUrl(site.repo!, result.commitId),
    },
    newBaseRef: result.newBaseRef,
    lastCommit,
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

export const PUT: APIRoute = async ({ params, request, cookies }) => {
  const env = await getEnv();
  const slug = params.site ?? '';
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: 'Site not found.' }, 404);
  if (!site.repo) return json({ error: 'No Git repo connected to this site.' }, 422);

  let body: {
    path?: unknown;
    content?: unknown;
    baseRef?: unknown;
    create?: unknown;
    base64?: unknown;
    upsert?: unknown;
    message?: unknown;
  };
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
  const base64 = body.base64 === true;
  let create = body.create === true;
  let baseRef = typeof body.baseRef === 'string' ? body.baseRef.trim() : '';

  if (base64) {
    // Binary asset upload — enforce the honest size cap (decoded bytes).
    const approxBytes = Math.floor(body.content.length * 0.75);
    if (approxBytes > UPLOAD_MAX_BYTES) {
      return json(
        { error: `Upload too large (~${Math.round(approxBytes / 1024)} KB) — the in-repo asset cap is ${UPLOAD_MAX_BYTES / 1024} KB.` },
        413,
      );
    }
    if (body.upsert === true) {
      // Server-side stat decides create vs update and fetches the conflict ref.
      const stat = await statRepoFile(env, site, path);
      if (!stat.ok) return json({ error: stat.error }, stat.status);
      if (stat.exists) {
        create = false;
        baseRef = stat.baseRef;
      } else {
        create = true;
        baseRef = '';
      }
    }
  }

  if (!baseRef && !create) {
    return json(
      { error: 'baseRef is required — GET the file first so the commit is conflict-safe.' },
      400,
    );
  }

  const message =
    typeof body.message === 'string' && body.message.trim()
      ? body.message.trim().slice(0, 200)
      : create
        ? `add(${path}): via Website HQ`
        : commitMessageFor(path);

  const result = await commitRepoFile(env, site, {
    path,
    content: body.content,
    baseRef,
    create,
    base64,
    message,
  });
  await auditCommitAttempt(env, cookies, slug, create ? 'content.create' : 'content.commit', path, result);
  if (!result.ok) {
    return json({ error: result.error, conflict: result.conflict === true }, result.status);
  }
  return afterCommit(env, site, slug, result);
};

export const PATCH: APIRoute = async ({ params, request, cookies }) => {
  const env = await getEnv();
  const slug = params.site ?? '';
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: 'Site not found.' }, 404);
  if (!site.repo) return json({ error: 'No Git repo connected to this site.' }, 422);

  let body: { path?: unknown; status?: unknown; description?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const path = typeof body.path === 'string' ? body.path : '';
  if (!isSafeRepoPath(path)) return json({ error: 'Invalid or missing path.' }, 400);
  const status = body.status === 'published' || body.status === 'draft' ? body.status : null;
  const description =
    typeof body.description === 'string' ? body.description.trim().slice(0, 300) : null;
  if (!status && description === null) {
    return json(
      { error: 'Provide status ("published"/"draft") or description (SEO meta description) to change.' },
      400,
    );
  }
  if (description !== null && description === '') {
    return json({ error: 'description must not be empty.' }, 400);
  }

  // Read-modify-write: fetch the CURRENT file (content + conflict ref), change
  // only the requested frontmatter field(s), commit the result.
  const file = await getRepoFile(env, site, path);
  if (!file.ok) return json({ error: file.error }, file.status);

  let nextContent = file.file.content;
  if (status) nextContent = setContentStatus(nextContent, status);
  if (description !== null) nextContent = setFrontmatterField(nextContent, 'description', description);

  if (nextContent === file.file.content && (!status || getContentStatus(file.file.content) === status)) {
    return json({ ok: true, unchanged: true, status });
  }

  const verb = description !== null ? 'seo-description' : status === 'published' ? 'publish' : 'unpublish';
  const result = await commitRepoFile(env, site, {
    path,
    content: nextContent,
    baseRef: file.file.baseRef,
    message: commitMessageFor(path, verb),
  });
  await auditCommitAttempt(env, cookies, slug, 'content.commit', `${path} (${verb})`, result);
  if (!result.ok) {
    return json({ error: result.error, conflict: result.conflict === true }, result.status);
  }
  const res = await afterCommit(env, site, slug, result);
  // Re-shape to include the applied status for the UI.
  const data = (await res.json()) as Record<string, unknown>;
  return json({ ...data, status });
};

export const DELETE: APIRoute = async ({ params, request, cookies }) => {
  const env = await getEnv();
  const slug = params.site ?? '';
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: 'Site not found.' }, 404);
  if (!site.repo) return json({ error: 'No Git repo connected to this site.' }, 422);

  let body: { path?: unknown; baseRef?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const path = typeof body.path === 'string' ? body.path : '';
  if (!isSafeRepoPath(path)) return json({ error: 'Invalid or missing path.' }, 400);
  let baseRef = typeof body.baseRef === 'string' ? body.baseRef.trim() : '';

  // Convenience: resolve the current conflict ref server-side when the caller
  // doesn't have one (the delete is still guarded by the ref we just read).
  if (!baseRef) {
    const stat = await statRepoFile(env, site, path);
    if (!stat.ok) return json({ error: stat.error }, stat.status);
    if (!stat.exists) {
      return json({ error: `File ${path} not found on branch ${site.repo.branch}.` }, 404);
    }
    baseRef = stat.baseRef;
  }

  const result = await deleteRepoFile(env, site, { path, baseRef });
  await auditCommitAttempt(env, cookies, slug, 'content.delete', path, result);
  if (!result.ok) {
    return json({ error: result.error, conflict: result.conflict === true }, result.status);
  }
  return afterCommit(env, site, slug, result);
};
