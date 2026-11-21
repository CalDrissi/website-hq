// Website HQ — auth gate middleware.
//
// Protects every app route. Unauthenticated requests to protected routes are
// redirected to /login (browsers) or get 401 (API). Public: /login, the login
// API, and true static assets (explicit allowlist) only.

import { defineMiddleware } from 'astro:middleware';
import { SESSION_COOKIE, validateSession } from './lib/auth';
import { getEnv } from './lib/env';

// Paths that must stay reachable without a session.
const PUBLIC_PATHS = new Set<string>([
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
const PUBLIC_INGEST_RE = /^\/api\/public\/[a-z0-9-]{1,64}\/(?:lead|order)$/;

function isPublic(pathname: string): boolean {
  if (PUBLIC_PATHS.has(pathname)) return true;
  if (PUBLIC_INGEST_RE.test(pathname)) return true;
  // True static assets only — an explicit allowlist of asset prefixes. Never
  // exempt by file extension: that would leave dynamic endpoints with asset-ish
  // suffixes (e.g. /api/sites/x/sitemap.json) publicly readable.
  if (pathname.startsWith('/_astro/')) return true;
  if (pathname.startsWith('/_image')) return true; // astro image endpoint
  return false;
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { cookies, url } = context;
  const pathname = url.pathname;

  if (isPublic(pathname)) {
    return next();
  }

  const env = await getEnv();
  const cookieValue = cookies.get(SESSION_COOKIE)?.value;
  const authed = await validateSession(env, cookieValue);

  if (authed) {
    return next();
  }

  // API routes get a 401; page routes redirect to /login (preserve destination).
  if (pathname.startsWith('/api/')) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    });
  }

  const dest = encodeURIComponent(pathname + url.search);
  return context.redirect(`/login?next=${dest}`, 302);
});
