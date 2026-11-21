// /api/sites/[site] — GET one site, PATCH edit (name / production URL),
// DELETE remove from the HQ roster.
//
// Auth: gated by src/middleware.ts like every /api route (401 unauthenticated).
// DELETE is additionally ADMIN-only (server-side 403 for editors, audited).
// DELETE is HQ-side only: it removes the KV record (and the cached sitemap) —
// the Git repo and the Cloudflare project are never touched.
import type { APIRoute } from 'astro';
import { getEnv } from '../../../../lib/env';
import {
  getSiteBySlug,
  updateSiteBySlug,
  deleteSiteBySlug,
  StoreError,
} from '../../../../lib/store';
import { sitemapCacheKey } from '../../../../lib/sitemap-data';
import { contentMetaCacheKey } from '../../../../lib/content-meta';
import { SESSION_COOKIE } from '../../../../lib/auth';
import { actorFromContext, requireAdmin } from '../../../../lib/auth/actor';
import { appendAudit } from '../../../../lib/audit';
import { addNotification } from '../../../../lib/notifications';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const GET: APIRoute = async ({ params }) => {
  const env = await getEnv();
  const site = await getSiteBySlug(env.DATA, params.site ?? '');
  if (!site) return json({ error: 'Site not found.' }, 404);
  return json({ site });
};

export const PATCH: APIRoute = async ({ params, request, cookies }) => {
  const env = await getEnv();
  const slug = params.site ?? '';

  let body: { name?: unknown; url?: unknown; stackiUrl?: unknown };
  try {
    body = (await request.json()) as { name?: unknown; url?: unknown; stackiUrl?: unknown };
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  const patch: { name?: string; url?: string; stackiUrl?: string } = {};
  if (body.name !== undefined) {
    if (typeof body.name !== 'string') return json({ error: 'name must be a string.' }, 400);
    patch.name = body.name;
  }
  if (body.url !== undefined) {
    if (typeof body.url !== 'string') return json({ error: 'url must be a string.' }, 400);
    patch.url = body.url;
  }
  if (body.stackiUrl !== undefined) {
    if (typeof body.stackiUrl !== 'string') return json({ error: 'stackiUrl must be a string.' }, 400);
    patch.stackiUrl = body.stackiUrl;
  }
  if (patch.name === undefined && patch.url === undefined && patch.stackiUrl === undefined) {
    return json({ error: 'Nothing to update — provide name, url and/or stackiUrl.' }, 400);
  }

  try {
    const before = await getSiteBySlug(env.DATA, slug);
    const site = await updateSiteBySlug(env.DATA, slug, patch);
    if (patch.name !== undefined && before && before.name !== site.name) {
      try {
        const actor = await actorFromContext(env, cookies);
        await appendAudit(env.DATA, {
          actor: actor?.username ?? 'unknown',
          action: 'site.rename',
          target: slug,
          siteSlug: slug,
          detail: `"${before.name}" → "${site.name}"`,
        });
      } catch { /* best-effort */ }
    }
    return json({ ok: true, site });
  } catch (err) {
    if (err instanceof StoreError) {
      return json({ error: err.message }, err.message === 'Site not found.' ? 404 : 400);
    }
    return json({ error: 'Failed to update site.' }, 500);
  }
};

export const DELETE: APIRoute = async ({ params, cookies }) => {
  const env = await getEnv();
  const slug = params.site ?? '';

  // Site delete is ADMIN-only — server-side, with the blocked attempt audited.
  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'deleting a site');
  if (!guard.ok) {
    if (guard.actor) {
      try {
        await appendAudit(env.DATA, {
          actor: guard.actor.username,
          action: 'site.delete',
          target: slug,
          siteSlug: slug,
          detail: 'denied: admin role required',
          blocked: true,
        });
      } catch { /* best-effort */ }
    }
    return guard.response;
  }

  const site = await getSiteBySlug(env.DATA, slug);
  try {
    await deleteSiteBySlug(env.DATA, slug);
  } catch (err) {
    if (err instanceof StoreError) {
      return json({ error: err.message }, err.message === 'Site not found.' ? 404 : 400);
    }
    return json({ error: 'Failed to delete site.' }, 500);
  }

  // Drop the cached sitemap + content meta for the removed site (best-effort).
  try {
    await env.DATA?.delete(sitemapCacheKey(slug));
    await env.DATA?.delete(contentMetaCacheKey(slug));
  } catch {
    /* cache cleanup is best-effort */
  }

  try {
    await appendAudit(env.DATA, {
      actor: guard.actor.username,
      action: 'site.delete',
      target: slug,
      siteSlug: slug,
      ...(site ? { detail: `"${site.name}" removed from the roster` } : {}),
    });
    await addNotification(env.DATA, {
      type: 'site-deleted',
      siteSlug: slug,
      message: `Site "${site?.name ?? slug}" deleted by ${guard.actor.username}.`,
    });
  } catch { /* best-effort */ }

  return json({ ok: true });
};
