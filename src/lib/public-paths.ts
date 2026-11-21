// Website HQ — the app's PUBLIC (unauthenticated) path surface, in one place.
//
// Pure module (unit-tested) consumed by src/middleware.ts. Everything not
// matched here requires a valid session. Additions must be explicit — never
// exempt by file extension.

/** Exact paths that must stay reachable without a session. */
export const PUBLIC_PATHS = new Set<string>([
  '/login',
  '/api/login',
  '/favicon.ico',
  '/favicon.svg',
  '/robots.txt',
]);

// The ONLY unauthenticated API surface: the per-site lead/order ingest
// endpoints managed sites POST into. Explicit path shape — exactly
// /api/public/<slug>/lead or /order, nothing else under /api. Writes are
// still gated by the per-site ingest secret inside the handler.
export const PUBLIC_INGEST_RE = /^\/api\/public\/[a-z0-9-]{1,64}\/(?:lead|order)$/;

// Public media serving: GET /m/<slug>/<filename> — read-only R2 objects under
// `sites/<slug>/` for use on the live sites. ONE path segment after the slug
// (no slashes → no traversal into other prefixes); the route itself re-checks
// the name against the strict sanitized form and 404s anything else.
export const PUBLIC_MEDIA_RE = /^\/m\/[a-z0-9-]{1,64}\/[A-Za-z0-9._%-]{1,160}$/;

/** True when a request path is reachable without a session. */
export function isPublic(pathname: string): boolean {
  if (PUBLIC_PATHS.has(pathname)) return true;
  if (PUBLIC_INGEST_RE.test(pathname)) return true;
  if (PUBLIC_MEDIA_RE.test(pathname)) return true;
  // True static assets only — an explicit allowlist of asset prefixes. Never
  // exempt by file extension: that would leave dynamic endpoints with asset-ish
  // suffixes (e.g. /api/sites/x/sitemap.json) publicly readable.
  if (pathname.startsWith('/_astro/')) return true;
  if (pathname.startsWith('/_image')) return true; // astro image endpoint
  return false;
}
