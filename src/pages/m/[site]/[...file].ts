// /m/[site]/[...file] — PUBLIC, read-only media serving (GET only).
//
// Serves a site's R2 media objects for use on the live sites — explicitly
// allowlisted in src/lib/public-paths.ts (no session required). Hard limits:
//   - reads ONLY under the `sites/<slug>/` prefix: the filename must be
//     exactly its own sanitized form (publicMediaName) — no slashes, no `..`,
//     allowlisted extensions only; anything else is a 404/400, never a lookup
//     outside the prefix.
//   - GET/HEAD only (405 otherwise), unknown site or object → 404.
//   - long public cache (~1 year) — the Media screen says so next to the URL.
// Content-Type comes from the object's stored httpMetadata (set at upload).
import type { APIRoute } from 'astro';
import type { R2Bucket } from '@cloudflare/workers-types';
import { getEnv } from '../../../lib/env';
import { getSiteBySlug } from '../../../lib/store';
import { mediaPrefix, mediaContentType, publicMediaName } from '../../../lib/media';

export const prerender = false;

const PUBLIC_CACHE = 'public, max-age=31536000';

export const GET: APIRoute = async ({ params }) => {
  const env = await getEnv();

  const slug = params.site ?? '';
  if (!/^[a-z0-9-]{1,64}$/.test(slug)) return new Response('Not found.', { status: 404 });

  // Strict name guard — the ONLY accepted shape is a sanitized single filename.
  const name = publicMediaName(params.file ?? '');
  if (!name) return new Response('Not found.', { status: 404 });

  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return new Response('Not found.', { status: 404 });

  const bucket = env.MEDIA as R2Bucket | undefined;
  if (!bucket) return new Response('Media storage is unavailable.', { status: 503 });

  const obj = await bucket.get(`${mediaPrefix(slug)}${name}`);
  if (!obj) return new Response('Not found.', { status: 404 });

  return new Response(obj.body as unknown as BodyInit, {
    status: 200,
    headers: {
      'content-type': obj.httpMetadata?.contentType ?? mediaContentType(name),
      'content-length': String(obj.size),
      etag: obj.httpEtag,
      'cache-control': PUBLIC_CACHE,
    },
  });
};

const methodNotAllowed: APIRoute = async () =>
  new Response('Method not allowed — public media is read-only (GET).', {
    status: 405,
    headers: { allow: 'GET' },
  });

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
