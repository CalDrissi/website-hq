// /api/sites/[site]/media — R2 media-library API (auth-gated by middleware).
//
//   GET                     → list this site's objects (prefix sites/<slug>/).
//   POST  multipart "file"  → size/type-validated upload into the prefix.
//                             Existing name → 409 unless ?overwrite=1.
//   PATCH { name, alt }     → set/clear the object's alt text (KV sidecar).
//   DELETE { name }         → remove one object (UI confirms first).
//
// Objects are served by the sibling route /api/sites/[site]/media/[...file]
// (auth-gated) AND publicly at /m/[site]/[name] (read-only, long cache).
// Uploads/deletes land in the audit log.
import type { APIRoute } from 'astro';
import type { R2Bucket } from '@cloudflare/workers-types';
import { getEnv } from '../../../../lib/env';
import { getSiteBySlug } from '../../../../lib/store';
import {
  listSiteMedia,
  mediaPrefix,
  mediaContentType,
  sanitizeMediaFilename,
  validateUpload,
  setAltText,
  removeAltText,
  publicMediaUrl,
  formatBytes,
  MEDIA_BINDING_ERROR,
  MEDIA_ALT_MAX_LENGTH,
} from '../../../../lib/media';
import { actorFromContext } from '../../../../lib/auth/actor';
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
  const site = await getSiteBySlug(env.DATA, params.site ?? '');
  if (!site) return json({ error: 'Site not found.' }, 404);
  const result = await listSiteMedia(env, site.slug);
  if (!result.ok) return json({ error: result.error }, 503);
  return json({ ok: true, objects: result.objects });
};

export const POST: APIRoute = async ({ params, request, url, cookies }) => {
  const env = await getEnv();
  const site = await getSiteBySlug(env.DATA, params.site ?? '');
  if (!site) return json({ error: 'Site not found.' }, 404);
  const bucket = env.MEDIA as R2Bucket | undefined;
  if (!bucket) return json({ error: MEDIA_BINDING_ERROR }, 503);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: 'Expected a multipart/form-data body with a "file" field.' }, 400);
  }
  const file = form.get('file');
  if (!(file instanceof File)) {
    return json({ error: 'Missing "file" field in the upload.' }, 400);
  }

  const check = validateUpload(file.name, file.size);
  if (!check.ok) return json({ error: check.error }, 422);

  const key = `${mediaPrefix(site.slug)}${check.filename}`;
  const overwrite = url.searchParams.get('overwrite') === '1';
  if (!overwrite) {
    const existing = await bucket.head(key);
    if (existing) {
      return json(
        { error: `${check.filename} already exists in this site's library — rename the file or re-upload with overwrite.`, exists: true },
        409,
      );
    }
  }

  try {
    await bucket.put(key, await file.arrayBuffer(), {
      httpMetadata: { contentType: mediaContentType(check.filename) },
      customMetadata: { originalName: file.name.slice(0, 200), site: site.slug },
    });
  } catch (err) {
    return json({ error: `R2 upload failed: ${(err as Error).message}` }, 502);
  }

  try {
    const actor = await actorFromContext(env, cookies);
    await appendAudit(env.DATA, {
      actor: actor?.username ?? 'unknown',
      action: 'media.upload',
      target: check.filename,
      siteSlug: site.slug,
      detail: `${formatBytes(file.size)}${overwrite ? ' (overwrite)' : ''}`,
    });
  } catch { /* best-effort */ }

  return json({
    ok: true,
    name: check.filename,
    key,
    size: file.size,
    url: `/api/sites/${encodeURIComponent(site.slug)}/media/${encodeURIComponent(check.filename)}`,
    publicUrl: publicMediaUrl(site.slug, check.filename),
  });
};

export const PATCH: APIRoute = async ({ params, request }) => {
  const env = await getEnv();
  const site = await getSiteBySlug(env.DATA, params.site ?? '');
  if (!site) return json({ error: 'Site not found.' }, 404);
  const bucket = env.MEDIA as R2Bucket | undefined;
  if (!bucket) return json({ error: MEDIA_BINDING_ERROR }, 503);

  let body: { name?: unknown; alt?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const name = typeof body.name === 'string' ? sanitizeMediaFilename(body.name) : null;
  if (!name) return json({ error: 'Invalid or missing object name.' }, 400);
  if (typeof body.alt !== 'string') {
    return json({ error: 'alt must be a string (empty string clears it).' }, 400);
  }
  if (body.alt.trim().length > MEDIA_ALT_MAX_LENGTH) {
    return json({ error: `Alt text is too long (max ${MEDIA_ALT_MAX_LENGTH} characters).` }, 400);
  }

  const existing = await bucket.head(`${mediaPrefix(site.slug)}${name}`);
  if (!existing) return json({ error: `${name} is not in this site's media library.` }, 404);

  try {
    const alt = await setAltText(env.DATA, site.slug, name, body.alt);
    return json({ ok: true, name, alt });
  } catch (err) {
    return json({ error: (err as Error).message }, 400);
  }
};

export const DELETE: APIRoute = async ({ params, request, cookies }) => {
  const env = await getEnv();
  const site = await getSiteBySlug(env.DATA, params.site ?? '');
  if (!site) return json({ error: 'Site not found.' }, 404);
  const bucket = env.MEDIA as R2Bucket | undefined;
  if (!bucket) return json({ error: MEDIA_BINDING_ERROR }, 503);

  let body: { name?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  // Re-sanitize so the delete can never escape the site prefix.
  const name = typeof body.name === 'string' ? sanitizeMediaFilename(body.name) : null;
  if (!name) return json({ error: 'Invalid or missing object name.' }, 400);

  const key = `${mediaPrefix(site.slug)}${name}`;
  const existing = await bucket.head(key);
  if (!existing) return json({ error: `${name} is not in this site's media library.` }, 404);

  try {
    await bucket.delete(key);
  } catch (err) {
    return json({ error: `R2 delete failed: ${(err as Error).message}` }, 502);
  }

  // Sidecar alt text + audit, both best-effort after the real delete.
  try {
    await removeAltText(env.DATA, site.slug, name);
  } catch { /* best-effort */ }
  try {
    const actor = await actorFromContext(env, cookies);
    await appendAudit(env.DATA, {
      actor: actor?.username ?? 'unknown',
      action: 'media.delete',
      target: name,
      siteSlug: site.slug,
    });
  } catch { /* best-effort */ }

  return json({ ok: true, deleted: name });
};
