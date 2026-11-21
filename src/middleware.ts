// Website HQ — auth gate middleware.
//
// Protects every app route. Unauthenticated requests to protected routes are
// redirected to /login (browsers) or get 401 (API). The public surface is an
// explicit allowlist (src/lib/public-paths.ts): /login + login API, true
// static assets, the per-site ingest endpoints, and the read-only public
// media route /m/<slug>/<filename>.

import { defineMiddleware } from 'astro:middleware';
import { SESSION_COOKIE, validateSession } from './lib/auth';
import { getEnv } from './lib/env';
import { isPublic } from './lib/public-paths';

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
