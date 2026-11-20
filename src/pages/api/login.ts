// POST /api/login — verify credentials, mint a session, set the cookie.
// Credential resolution: KV team users first (PBKDF2 hashes, /settings Team),
// then the AUTH_USERNAME/AUTH_PASSWORD Worker-secret fallback.
import type { APIRoute } from 'astro';
import { checkCredentials, createSession, sessionCookie } from '../../lib/auth';
import { verifyUserPassword } from '../../lib/auth/users';
import { getEnv } from '../../lib/env';

export const prerender = false;

export const POST: APIRoute = async ({ request, url }) => {
  const env = await getEnv();
  let username = '';
  let password = '';
  let wantsJson = false;

  const ct = request.headers.get('content-type') ?? '';
  if (ct.includes('application/json')) {
    wantsJson = true;
    try {
      const body = (await request.json()) as { username?: string; password?: string };
      username = body.username ?? '';
      password = body.password ?? '';
    } catch {
      /* ignore */
    }
  } else {
    const form = await request.formData();
    username = String(form.get('username') ?? '');
    password = String(form.get('password') ?? '');
  }

  // Sanitized ?next= target (internal paths only) — preserved through BOTH the
  // success redirect and the failed-login retry round-trip.
  let next = url.searchParams.get('next') || '/';
  if (!next.startsWith('/') || next.startsWith('//')) next = '/';

  const ok =
    (await verifyUserPassword(env.DATA, username, password)) ||
    checkCredentials(env, username, password);
  if (!ok) {
    if (wantsJson) {
      return new Response(JSON.stringify({ error: 'Invalid credentials' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    }
    const retry =
      '/login?error=1' + (next !== '/' ? `&next=${encodeURIComponent(next)}` : '');
    return new Response(null, { status: 302, headers: { Location: retry } });
  }

  const cookieVal = await createSession(env, username);
  if (!cookieVal) {
    return new Response(JSON.stringify({ error: 'Auth is not configured on the server.' }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });
  }

  const secure = url.protocol === 'https:';
  const setCookie = sessionCookie(cookieVal, secure);

  if (wantsJson) {
    return new Response(JSON.stringify({ ok: true, next }), {
      status: 200,
      headers: { 'content-type': 'application/json', 'set-cookie': setCookie },
    });
  }
  return new Response(null, { status: 302, headers: { Location: next, 'set-cookie': setCookie } });
};
