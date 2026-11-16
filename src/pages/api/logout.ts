// POST /api/logout — destroy the session and clear the cookie.
import type { APIRoute } from 'astro';
import { SESSION_COOKIE, destroySession, clearSessionCookie } from '../../lib/auth';
import { getEnv } from '../../lib/env';

export const prerender = false;

export const POST: APIRoute = async ({ cookies, url }) => {
  const env = await getEnv();
  const cookieVal = cookies.get(SESSION_COOKIE)?.value;
  await destroySession(env, cookieVal);
  const secure = url.protocol === 'https:';
  return new Response(null, {
    status: 302,
    headers: { Location: '/login', 'set-cookie': clearSessionCookie(secure) },
  });
};
