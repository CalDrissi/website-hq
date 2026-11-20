// /api/users — team login management (Settings → Team).
//
//   GET            → { users: [{username, createdAt}], currentUser, envAdmin }
//   POST  { username, password }  → add a user (PBKDF2-hashed into KV).
//   DELETE { username }           → remove a user (not yourself, not the last
//                                   way into the app).
//
// Auth: gated by src/middleware.ts (401 unauthenticated) like every /api route.
import type { APIRoute } from 'astro';
import { getEnv } from '../../lib/env';
import { SESSION_COOKIE, getSessionUsername } from '../../lib/auth';
import { listUsers, addUser, removeUser, UsersError } from '../../lib/auth/users';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const GET: APIRoute = async ({ cookies }) => {
  const env = await getEnv();
  const users = await listUsers(env.DATA);
  const currentUser = await getSessionUsername(env, cookies.get(SESSION_COOKIE)?.value);
  return json({
    users,
    currentUser,
    // The built-in Worker-secret admin username (fallback login) — no secrets.
    envAdmin: (env.AUTH_USERNAME ?? '').trim() || null,
  });
};

export const POST: APIRoute = async ({ request }) => {
  const env = await getEnv();
  let body: { username?: unknown; password?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const username = typeof body.username === 'string' ? body.username : '';
  const password = typeof body.password === 'string' ? body.password : '';
  try {
    const user = await addUser(env.DATA, username, password, {
      reservedUsername: env.AUTH_USERNAME,
    });
    return json({ ok: true, user }, 201);
  } catch (err) {
    if (err instanceof UsersError) return json({ error: err.message }, err.status);
    return json({ error: 'Failed to add user.' }, 500);
  }
};

export const DELETE: APIRoute = async ({ request, cookies }) => {
  const env = await getEnv();
  let body: { username?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const username = typeof body.username === 'string' ? body.username : '';
  const currentUsername =
    (await getSessionUsername(env, cookies.get(SESSION_COOKIE)?.value)) ?? '';
  const envFallbackConfigured = Boolean(
    (env.AUTH_USERNAME ?? '').trim() && (env.AUTH_PASSWORD ?? '').trim(),
  );
  try {
    await removeUser(env.DATA, username, { currentUsername, envFallbackConfigured });
    return json({ ok: true });
  } catch (err) {
    if (err instanceof UsersError) return json({ error: err.message }, err.status);
    return json({ error: 'Failed to remove user.' }, 500);
  }
};
