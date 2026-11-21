// /api/sites/[site]/ingest-secret — authed management of the per-site ingest
// secret that gates the PUBLIC lead/order endpoints (middleware-gated).
//
//   GET    → { configured, masked } — never returns the full secret
//   POST   → { secret } — generate/rotate; the full value is shown ONCE here
//   DELETE → disable ingest for the site (public endpoints then 401)
//
// POST/DELETE (secret rotation/disable) are ADMIN-only — enforced server-side,
// blocked editor attempts are audited. Rotations land in the audit log.
import type { APIRoute } from 'astro';
import { getEnv } from '../../../../lib/env';
import { getSiteBySlug } from '../../../../lib/store';
import {
  getIngestSecret,
  rotateIngestSecret,
  deleteIngestSecret,
  CaptureError,
} from '../../../../lib/capture';
import { maskSecret } from '../../../../lib/connections';
import { SESSION_COOKIE } from '../../../../lib/auth';
import { requireAdmin } from '../../../../lib/auth/actor';
import { appendAudit } from '../../../../lib/audit';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const GET: APIRoute = async ({ params }) => {
  const env = await getEnv();
  const slug = params.site ?? '';
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: 'Site not found.' }, 404);

  const secret = await getIngestSecret(env.DATA, slug);
  return json({
    configured: Boolean(secret),
    masked: secret ? maskSecret(secret) : null,
  });
};

export const POST: APIRoute = async ({ params, cookies }) => {
  const env = await getEnv();
  const slug = params.site ?? '';

  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'rotating the ingest secret');
  if (!guard.ok) {
    if (guard.actor) {
      try {
        await appendAudit(env.DATA, {
          actor: guard.actor.username,
          action: 'secret.rotate',
          siteSlug: slug,
          detail: 'denied: admin role required',
          blocked: true,
        });
      } catch { /* best-effort */ }
    }
    return guard.response;
  }

  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: 'Site not found.' }, 404);

  try {
    const secret = await rotateIngestSecret(env.DATA, slug);
    try {
      await appendAudit(env.DATA, {
        actor: guard.actor.username,
        action: 'secret.rotate',
        target: 'ingest secret',
        siteSlug: slug,
      });
    } catch { /* best-effort */ }
    return json({ ok: true, secret });
  } catch (err) {
    if (err instanceof CaptureError) return json({ error: err.message }, err.status);
    throw err;
  }
};

export const DELETE: APIRoute = async ({ params, cookies }) => {
  const env = await getEnv();
  const slug = params.site ?? '';

  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'disabling the ingest secret');
  if (!guard.ok) {
    if (guard.actor) {
      try {
        await appendAudit(env.DATA, {
          actor: guard.actor.username,
          action: 'secret.disable',
          siteSlug: slug,
          detail: 'denied: admin role required',
          blocked: true,
        });
      } catch { /* best-effort */ }
    }
    return guard.response;
  }

  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: 'Site not found.' }, 404);

  try {
    await deleteIngestSecret(env.DATA, slug);
    try {
      await appendAudit(env.DATA, {
        actor: guard.actor.username,
        action: 'secret.disable',
        target: 'ingest secret',
        siteSlug: slug,
      });
    } catch { /* best-effort */ }
    return json({ ok: true });
  } catch (err) {
    if (err instanceof CaptureError) return json({ error: err.message }, err.status);
    throw err;
  }
};
