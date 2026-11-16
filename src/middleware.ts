// Website HQ — auth gate middleware.
//
// Protects every app route. Unauthenticated requests to protected routes are
// redirected to /login (browsers) or get 401 (API). Public: /login, the login
// API, and static assets. Keystatic admin (/keystatic*) sits behind the gate.

import { defineMiddleware } from 'astro:middleware';
import { SESSION_COOKIE, validateSession } from './lib/auth';
import { getEnv } from './lib/env';

// Paths that must stay reachable without a session.
const PUBLIC_PATHS = new Set<string>(['/login', '/api/login']);

function isPublic(pathname: string): boolean {
  if (PUBLIC_PATHS.has(pathname)) return true;
  // Static assets emitted by Astro + anything under public assets.
  if (pathname.startsWith('/_astro/')) return true;
  if (pathname.startsWith('/_image')) return true; // astro image endpoint
  if (/\.(css|js|mjs|map|png|jpe?g|svg|webp|avif|ico|woff2?|ttf|txt|json|xml|webmanifest)$/i.test(pathname)) {
    return true;
  }
  if (pathname === '/favicon.ico' || pathname === '/robots.txt') return true;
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
