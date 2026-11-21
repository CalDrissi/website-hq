// /api/previews/[slug].png — serve one site's homepage screenshot from R2.
//
// AUTH-GATED like every /api route (src/middleware.ts — this path is NOT in
// the public allowlist, so unauthenticated requests get 401 before reaching
// here). The object is written by the capture pipeline (see src/lib/previews.ts
// + scripts/capture-previews.mjs) under `previews/<slug>.png`.
import type { APIRoute } from 'astro';
import type { R2Bucket } from '@cloudflare/workers-types';
import { getEnv } from '../../../lib/env';
import { MEDIA_BINDING_ERROR } from '../../../lib/media';
import {
  isValidPreviewSlug,
  previewImageKey,
  PREVIEW_CACHE_SECONDS,
} from '../../../lib/previews';

export const prerender = false;

export const GET: APIRoute = async ({ params }) => {
  const slug = params.slug ?? '';
  if (!isValidPreviewSlug(slug)) {
    return new Response('Invalid preview slug.', { status: 400 });
  }

  const env = await getEnv();
  const bucket = env.MEDIA as R2Bucket | undefined;
  if (!bucket) return new Response(MEDIA_BINDING_ERROR, { status: 503 });

  const obj = await bucket.get(previewImageKey(slug));
  if (!obj) {
    return new Response('No preview captured yet for this site.', { status: 404 });
  }

  return new Response(obj.body as unknown as BodyInit, {
    status: 200,
    headers: {
      'content-type': 'image/png',
      'content-length': String(obj.size),
      etag: obj.httpEtag,
      // Session-gated content: browser-private cache, ~1h (captures refresh
      // on roughly that cadence at most).
      'cache-control': `private, max-age=${PREVIEW_CACHE_SECONDS}`,
    },
  });
};
