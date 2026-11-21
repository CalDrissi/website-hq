// Website HQ — homepage SCREENSHOT previews (R2-backed), the primary tile art.
//
// Storage model (R2 bucket `website-hq-media`, binding MEDIA):
//   previews/<slug>.png   — real screenshot of the site's homepage (1280×800)
//   previews/<slug>.json  — capture metadata: { capturedAt, url, width, height }
// Serving: the AUTH-GATED route /api/previews/[slug].png (middleware-protected
// like every /api route), Cache-Control ~1h.
//
// Capture tiers (honest status as of 2026-11-21):
//  (a) Cloudflare Browser Rendering REST API
//      (POST /accounts/:id/browser-rendering/screenshot) — TRIED with the live
//      account token: it returns 401 `{"code":10000,"message":"Authentication
//      error"}` (token lacks the Browser Rendering permission — same class of
//      block as D1, see wrangler.jsonc). Not wired until the token gains it.
//  (b) scripts/capture-previews.mjs — local Playwright capture uploaded via
//      `wrangler r2 object put`. This is the ACTIVE tier (cron-able; README).
//
// Honesty rules: a tile shows a screenshot ONLY when a real capture exists in
// R2 (metadata parsed + validated); the badge shows the true capture age and
// turns amber past 7 days; with no capture the letter tile says
// "no preview captured yet" — never a fake image.

import type { R2Bucket } from '@cloudflare/workers-types';
import type { RuntimeEnv } from './env';

/** Metadata stored alongside each screenshot (previews/<slug>.json). */
export interface PreviewMeta {
  /** ISO timestamp of when the screenshot was captured. */
  capturedAt: string;
  /** The URL that was captured. */
  url: string;
  /** Capture viewport dimensions. */
  width: number;
  height: number;
}

/** Everything a tile needs to render the screenshot layer. */
export interface PreviewShot {
  /** Auth-gated serving URL (/api/previews/<slug>.png). */
  src: string;
  /** ISO capture timestamp (tooltip detail). */
  capturedAt: string;
  /** Human age, e.g. "2h ago" (badge text is "captured 2h ago"). */
  ageLabel: string;
  /** True when the capture is older than 7 days (amber stale hint). */
  stale: boolean;
}

/** Captures older than this are flagged stale (amber hint on the badge). */
export const PREVIEW_STALE_MS = 7 * 24 * 60 * 60 * 1000;

/** Serving cache window (~1h) — matches the Cache-Control on the route. */
export const PREVIEW_CACHE_SECONDS = 3600;

/** Slug shape previews accept — mirrors the roster slug alphabet. */
export function isValidPreviewSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,63}$/.test(slug);
}

/** R2 key of a site's screenshot. */
export function previewImageKey(slug: string): string {
  return `previews/${slug}.png`;
}

/** R2 key of a site's capture metadata. */
export function previewMetaKey(slug: string): string {
  return `previews/${slug}.json`;
}

/** Auth-gated serving path for a site's screenshot. */
export function previewSrc(slug: string): string {
  return `/api/previews/${slug}.png`;
}

/**
 * Parse + validate stored capture metadata. Null on any malformed input —
 * a tile must never claim a capture it can't substantiate.
 */
export function parsePreviewMeta(raw: string): PreviewMeta | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const m = data as Record<string, unknown>;
  if (typeof m.capturedAt !== 'string' || Number.isNaN(Date.parse(m.capturedAt))) return null;
  if (typeof m.url !== 'string' || !/^https?:\/\//i.test(m.url)) return null;
  if (typeof m.width !== 'number' || !Number.isFinite(m.width) || m.width <= 0) return null;
  if (typeof m.height !== 'number' || !Number.isFinite(m.height) || m.height <= 0) return null;
  return { capturedAt: m.capturedAt, url: m.url, width: m.width, height: m.height };
}

/**
 * Relative capture age, e.g. "just now", "5m ago", "3h ago", "4d ago".
 * Null when the timestamp is unparseable (the badge is then omitted).
 */
export function previewAgeLabel(capturedAt: string, now: number = Date.now()): string | null {
  const t = Date.parse(capturedAt);
  if (Number.isNaN(t)) return null;
  const diff = Math.max(0, now - t);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

/** True when a capture is older than PREVIEW_STALE_MS (7 days). */
export function isPreviewStale(capturedAt: string, now: number = Date.now()): boolean {
  const t = Date.parse(capturedAt);
  if (Number.isNaN(t)) return true;
  return now - t > PREVIEW_STALE_MS;
}

/** Build the tile-ready shot from validated metadata. Null when meta is null. */
export function shotFromMeta(
  slug: string,
  meta: PreviewMeta | null,
  now: number = Date.now(),
): PreviewShot | null {
  if (!meta) return null;
  const ageLabel = previewAgeLabel(meta.capturedAt, now);
  if (!ageLabel) return null;
  return {
    src: previewSrc(slug),
    capturedAt: meta.capturedAt,
    ageLabel,
    stale: isPreviewStale(meta.capturedAt, now),
  };
}

/**
 * Fetch capture shots for a set of slugs — one parallel R2 metadata read per
 * site, best-effort (a failed read = no shot = honest letter-tile fallback).
 */
export async function getPreviewShots(
  env: RuntimeEnv,
  slugs: string[],
  now: number = Date.now(),
): Promise<Record<string, PreviewShot>> {
  const bucket = env.MEDIA as R2Bucket | undefined;
  const out: Record<string, PreviewShot> = {};
  if (!bucket) return out;

  await Promise.all(
    slugs.filter(isValidPreviewSlug).map(async (slug) => {
      try {
        const obj = await bucket.get(previewMetaKey(slug));
        if (!obj) return;
        const meta = parsePreviewMeta(await obj.text());
        const shot = shotFromMeta(slug, meta, now);
        if (shot) out[slug] = shot;
      } catch {
        /* best-effort — the letter tile still renders */
      }
    }),
  );
  return out;
}

/** Single-site convenience (sidebar thumb). */
export async function getPreviewShot(
  env: RuntimeEnv,
  slug: string,
  now: number = Date.now(),
): Promise<PreviewShot | null> {
  const map = await getPreviewShots(env, [slug], now);
  return map[slug] ?? null;
}
