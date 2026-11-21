// /api/sites/[site]/ingest-secret — authed management of the per-site ingest
// secret that gates the PUBLIC lead/order endpoints (middleware-gated).
//
//   GET    → { configured, masked } — never returns the full secret
//   POST   → { secret } — generate/rotate; the full value is shown ONCE here
//   DELETE → disable ingest for the site (public endpoints then 401)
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

export const POST: APIRoute = async ({ params }) => {
  const env = await getEnv();
  const slug = params.site ?? '';
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: 'Site not found.' }, 404);

  try {
    const secret = await rotateIngestSecret(env.DATA, slug);
    return json({ ok: true, secret });
  } catch (err) {
    if (err instanceof CaptureError) return json({ error: err.message }, err.status);
    throw err;
  }
};

export const DELETE: APIRoute = async ({ params }) => {
  const env = await getEnv();
  const slug = params.site ?? '';
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: 'Site not found.' }, 404);

  try {
    await deleteIngestSecret(env.DATA, slug);
    return json({ ok: true });
  } catch (err) {
    if (err instanceof CaptureError) return json({ error: err.message }, err.status);
    throw err;
  }
};
