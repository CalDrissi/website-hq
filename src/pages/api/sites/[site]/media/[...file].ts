// /api/sites/[site]/media/[...file] — serve one R2 media object.
//
// AUTH-GATED like every /api route (src/middleware.ts): media is only viewable
// inside the HQ for now — public serving (a custom domain / public bucket) is
// a later step, and the Media screen says so on-screen.
import type { APIRoute } from 'astro';
import type { R2Bucket } from '@cloudflare/workers-types';
import { getEnv } from '../../../../../lib/env';
import { getSiteBySlug } from '../../../../../lib/store';
import {
  mediaPrefix,
  mediaContentType,
  sanitizeMediaFilename,
  MEDIA_BINDING_ERROR,
} from '../../../../../lib/media';

export const prerender = false;

export const GET: APIRoute = async ({ params }) => {
  const env = await getEnv();
  const site = await getSiteBySlug(env.DATA, params.site ?? '');
  if (!site) return new Response('Site not found.', { status: 404 });
  const bucket = env.MEDIA as R2Bucket | undefined;
  if (!bucket) return new Response(MEDIA_BINDING_ERROR, { status: 503 });

  // The catch-all is a single filename; sanitizing again pins it inside the
  // site's prefix (no traversal, allowlisted extension).
  const name = sanitizeMediaFilename(params.file ?? '');
  if (!name) return new Response('Invalid media name.', { status: 400 });

  const obj = await bucket.get(`${mediaPrefix(site.slug)}${name}`);
  if (!obj) return new Response('Not found in this site’s media library.', { status: 404 });

  return new Response(obj.body as unknown as BodyInit, {
    status: 200,
    headers: {
      'content-type': obj.httpMetadata?.contentType ?? mediaContentType(name),
      'content-length': String(obj.size),
      etag: obj.httpEtag,
      // Session-gated content: let the browser cache it briefly, never shared.
      'cache-control': 'private, max-age=300',
    },
  });
};
