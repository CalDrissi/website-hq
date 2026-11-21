// Website HQ — R2-backed per-site media library (pure helpers + R2 access).
//
// Storage model: ONE bucket (binding MEDIA, bucket `website-hq-media`) for the
// whole fleet; each site's objects live under the key prefix `sites/<slug>/`.
// Objects are served through the AUTH-GATED route
// `/api/sites/[site]/media/[...file]` (middleware-protected like every /api
// route) — there is no public serving yet, and the Media screen says so.
//
// Honesty rules: uploads are size/type-validated server-side (never trust the
// client), listings come straight from R2 (true empty state when the prefix is
// empty), and a missing MEDIA binding renders the real reason on-screen.

import type { R2Bucket } from '@cloudflare/workers-types';
import type { RuntimeEnv } from './env';

/** Server-side upload cap — matches the on-screen "max 10 MB". */
export const MEDIA_MAX_BYTES = 10 * 1024 * 1024;

/** Allowed extensions → served Content-Type. The honest allowlist. */
export const MEDIA_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  avif: 'image/avif',
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  json: 'application/json',
  webm: 'video/webm',
  mp4: 'video/mp4',
};

/** Extensions rendered as <img> thumbnails on the Media screen. */
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'ico', 'avif']);

/** Per-site R2 key prefix. */
export function mediaPrefix(slug: string): string {
  return `sites/${slug}/`;
}

/** Lowercased extension of a filename ('' when none). */
export function fileExtension(name: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(name);
  return m ? m[1].toLowerCase() : '';
}

/** True when the Media screen should render this object as an image. */
export function isImageFile(name: string): boolean {
  return IMAGE_EXTENSIONS.has(fileExtension(name));
}

/**
 * Sanitize an uploaded filename into a safe R2 key segment:
 * basename only (no path tricks), lowercase, spaces → '-', strips anything
 * outside [a-z0-9._-], collapses repeats. Returns null when nothing safe
 * remains or the extension isn't in the allowlist.
 */
export function sanitizeMediaFilename(name: string): string | null {
  const base = name.split(/[\\/]/).pop() ?? '';
  const ext = fileExtension(base);
  if (!ext || !(ext in MEDIA_TYPES)) return null;
  const stem = base
    .slice(0, base.length - ext.length - 1)
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/[-_.]{2,}/g, '-')
    .replace(/^[-_.]+|[-_.]+$/g, '')
    .slice(0, 120);
  if (!stem) return null;
  return `${stem}.${ext}`;
}

/** Content-Type for a (sanitized) filename; octet-stream never happens because
 * sanitizeMediaFilename only passes allowlisted extensions. */
export function mediaContentType(name: string): string {
  return MEDIA_TYPES[fileExtension(name)] ?? 'application/octet-stream';
}

/**
 * Validate an upload (server-side). Returns the sanitized filename or a
 * structured, honest error.
 */
export function validateUpload(
  name: string,
  size: number,
): { ok: true; filename: string } | { ok: false; error: string } {
  const filename = sanitizeMediaFilename(name);
  if (!filename) {
    return {
      ok: false,
      error: `"${name}" is not an accepted file type — allowed: ${Object.keys(MEDIA_TYPES).join(', ')}.`,
    };
  }
  if (size <= 0) return { ok: false, error: 'The uploaded file is empty.' };
  if (size > MEDIA_MAX_BYTES) {
    return {
      ok: false,
      error: `File is ${formatBytes(size)} — the upload cap is ${formatBytes(MEDIA_MAX_BYTES)}.`,
    };
  }
  return { ok: true, filename };
}

/** Human-readable byte size ("184 KB", "1.2 MB"). */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}

/**
 * Strict name guard for the PUBLIC /m/[slug]/[...key] route: the requested
 * name must be EXACTLY its own sanitized form (uploads always store sanitized
 * names). Anything else — path separators, `..`, uppercase, non-allowlisted
 * extension, encoded tricks — returns null and the route 404s. This pins every
 * public read inside `sites/<slug>/` with no traversal surface.
 */
export function publicMediaName(raw: string): string | null {
  if (!raw || raw.includes('/') || raw.includes('\\') || raw.includes('..')) return null;
  const sanitized = sanitizeMediaFilename(raw);
  return sanitized === raw ? sanitized : null;
}

/** Public, unauthenticated URL for a site's media object. */
export function publicMediaUrl(slug: string, name: string): string {
  return `/m/${encodeURIComponent(slug)}/${encodeURIComponent(name)}`;
}

// ---------------------------------------------------------------------------
// Alt text (sidecar JSON in KV: media:alt:<slug> → { "<name>": "<alt>" })
// ---------------------------------------------------------------------------

export const MEDIA_ALT_MAX_LENGTH = 300;

export function mediaAltKey(slug: string): string {
  return `media:alt:${slug}`;
}

export async function readAltTexts(
  kv: import('@cloudflare/workers-types').KVNamespace | undefined,
  slug: string,
): Promise<Record<string, string>> {
  if (!kv) return {};
  const raw = await kv.get(mediaAltKey(slug));
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Set (or clear with '') the alt text for one object. Returns the stored
 * value. Throws on over-long input — the honest cap is on-screen too.
 */
export async function setAltText(
  kv: import('@cloudflare/workers-types').KVNamespace | undefined,
  slug: string,
  name: string,
  alt: string,
): Promise<string> {
  if (!kv) throw new Error('Persistence is not configured (no DATA binding).');
  const clean = (alt ?? '').trim();
  if (clean.length > MEDIA_ALT_MAX_LENGTH) {
    throw new Error(`Alt text is too long (max ${MEDIA_ALT_MAX_LENGTH} characters).`);
  }
  const all = await readAltTexts(kv, slug);
  if (clean) all[name] = clean;
  else delete all[name];
  await kv.put(mediaAltKey(slug), JSON.stringify(all));
  return clean;
}

/** Drop the alt-text entry when the object is deleted (best-effort cleanup). */
export async function removeAltText(
  kv: import('@cloudflare/workers-types').KVNamespace | undefined,
  slug: string,
  name: string,
): Promise<void> {
  if (!kv) return;
  const all = await readAltTexts(kv, slug);
  if (name in all) {
    delete all[name];
    await kv.put(mediaAltKey(slug), JSON.stringify(all));
  }
}

export interface MediaObject {
  /** Filename within the site prefix (the display name). */
  name: string;
  /** Full R2 key (`sites/<slug>/<name>`). */
  key: string;
  size: number;
  uploaded: string; // ISO timestamp
  isImage: boolean;
  ext: string;
  /** Editable alt text (sidecar KV) — '' when none set. */
  alt: string;
}

export type MediaListResult =
  | { ok: true; objects: MediaObject[] }
  | { ok: false; error: string };

/** Missing-binding message shown on the Media screen (exact, honest). */
export const MEDIA_BINDING_ERROR =
  'The R2 bucket binding MEDIA (bucket website-hq-media) is not available in this runtime — deploy with the r2_buckets binding in wrangler.jsonc.';

/** List a site's media objects straight from R2 (newest first). */
export async function listSiteMedia(env: RuntimeEnv, slug: string): Promise<MediaListResult> {
  const bucket = env.MEDIA as R2Bucket | undefined;
  if (!bucket) return { ok: false, error: MEDIA_BINDING_ERROR };
  const prefix = mediaPrefix(slug);
  const alts = await readAltTexts(env.DATA, slug);
  const objects: MediaObject[] = [];
  try {
    let cursor: string | undefined;
    let guard = 0;
    do {
      const page = await bucket.list({ prefix, cursor, limit: 500 });
      for (const o of page.objects) {
        const name = o.key.slice(prefix.length);
        if (!name) continue;
        objects.push({
          name,
          key: o.key,
          size: o.size,
          uploaded: o.uploaded instanceof Date ? o.uploaded.toISOString() : String(o.uploaded),
          isImage: isImageFile(name),
          ext: fileExtension(name).toUpperCase(),
          alt: alts[name] ?? '',
        });
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor && guard++ < 20);
  } catch (err) {
    return { ok: false, error: `R2 list failed: ${(err as Error).message}` };
  }
  objects.sort((a, b) => b.uploaded.localeCompare(a.uploaded));
  return { ok: true, objects };
}
