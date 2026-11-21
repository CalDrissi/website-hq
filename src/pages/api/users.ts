// /api/users — team login management (Settings → Team). ADMIN only, enforced
// server-side (editors get an honest 403 — hidden UI is never the barrier).
//
//   GET                              → { users: [{username, createdAt, role}],
//                                       currentUser, currentRole, envAdmin }
//   POST  { username, password, role } → add a user (PBKDF2-hashed into KV).
//   PATCH { username, role }           → change a user's role (cannot demote
//                                        the last admin).
//   DELETE { username }                → remove a user (not yourself, not the
//                                        last way in, not the last admin).
//
// Every mutation (and every BLOCKED editor attempt) lands in the audit log;
// add/remove also raise an in-app notification.
import type { APIRoute } from 'astro';
import { getEnv } from '../../lib/env';
import { SESSION_COOKIE, getSessionUsername } from '../../lib/auth';
import { requireAdmin } from '../../lib/auth/actor';
import {
  listUsers,
  addUser,
  removeUser,
  setUserRole,
  UsersError,
  USER_ROLES,
  type UserRole,
} from '../../lib/auth/users';
import { appendAudit } from '../../lib/audit';
import { addNotification } from '../../lib/notifications';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const GET: APIRoute = async ({ cookies }) => {
  const env = await getEnv();
  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'user management');
  if (!guard.ok) return guard.response;

  const users = await listUsers(env.DATA);
  const currentUser = await getSessionUsername(env, cookies.get(SESSION_COOKIE)?.value);
  return json({
    users,
    currentUser,
    currentRole: guard.actor.role,
    // The built-in Worker-secret admin username (fallback login) — no secrets.
    envAdmin: (env.AUTH_USERNAME ?? '').trim() || null,
  });
};

export const POST: APIRoute = async ({ request, cookies }) => {
  const env = await getEnv();
  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'adding users');
  if (!guard.ok) {
    if (guard.actor) {
      try {
        await appendAudit(env.DATA, {
          actor: guard.actor.username,
          action: 'user.add',
          detail: 'denied: admin role required',
          blocked: true,
        });
      } catch { /* best-effort */ }
    }
    return guard.response;
  }

  let body: { username?: unknown; password?: unknown; role?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const username = typeof body.username === 'string' ? body.username : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const role: UserRole =
    body.role === 'admin' || body.role === 'editor' ? body.role : 'editor';
  if (body.role !== undefined && !(USER_ROLES as readonly string[]).includes(String(body.role))) {
    return json({ error: `role must be ${USER_ROLES.join(' or ')}.` }, 400);
  }
  try {
    const user = await addUser(env.DATA, username, password, {
      reservedUsername: env.AUTH_USERNAME,
      role,
    });
    try {
      await appendAudit(env.DATA, {
        actor: guard.actor.username,
        action: 'user.add',
        target: user.username,
        detail: `role ${user.role}`,
      });
      await addNotification(env.DATA, {
        type: 'user-added',
        message: `User "${user.username}" (${user.role}) added by ${guard.actor.username}.`,
      });
    } catch { /* best-effort */ }
    return json({ ok: true, user }, 201);
  } catch (err) {
    if (err instanceof UsersError) return json({ error: err.message }, err.status);
    return json({ error: 'Failed to add user.' }, 500);
  }
};

export const PATCH: APIRoute = async ({ request, cookies }) => {
  const env = await getEnv();
  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'changing roles');
  if (!guard.ok) {
    if (guard.actor) {
      try {
        await appendAudit(env.DATA, {
          actor: guard.actor.username,
          action: 'user.role',
          detail: 'denied: admin role required',
          blocked: true,
        });
      } catch { /* best-effort */ }
    }
    return guard.response;
  }

  let body: { username?: unknown; role?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const username = typeof body.username === 'string' ? body.username : '';
  if (body.role !== 'admin' && body.role !== 'editor') {
    return json({ error: `role must be ${USER_ROLES.join(' or ')}.` }, 400);
  }
  const envFallbackConfigured = Boolean(
    (env.AUTH_USERNAME ?? '').trim() && (env.AUTH_PASSWORD ?? '').trim(),
  );
  try {
    const user = await setUserRole(env.DATA, username, body.role, { envFallbackConfigured });
    try {
      await appendAudit(env.DATA, {
        actor: guard.actor.username,
        action: 'user.role',
        target: user.username,
        detail: `role → ${user.role}`,
      });
      await addNotification(env.DATA, {
        type: 'user-role-changed',
        message: `User "${user.username}" role changed to ${user.role} by ${guard.actor.username}.`,
      });
    } catch { /* best-effort */ }
    return json({ ok: true, user });
  } catch (err) {
    if (err instanceof UsersError) return json({ error: err.message }, err.status);
    return json({ error: 'Failed to change role.' }, 500);
  }
};

export const DELETE: APIRoute = async ({ request, cookies }) => {
  const env = await getEnv();
  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'removing users');
  if (!guard.ok) {
    if (guard.actor) {
      try {
        await appendAudit(env.DATA, {
          actor: guard.actor.username,
          action: 'user.remove',
          detail: 'denied: admin role required',
          blocked: true,
        });
      } catch { /* best-effort */ }
    }
    return guard.response;
  }

  let body: { username?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const username = typeof body.username === 'string' ? body.username : '';
  const envFallbackConfigured = Boolean(
    (env.AUTH_USERNAME ?? '').trim() && (env.AUTH_PASSWORD ?? '').trim(),
  );
  try {
    await removeUser(env.DATA, username, {
      currentUsername: guard.actor.username,
      envFallbackConfigured,
    });
    try {
      await appendAudit(env.DATA, {
        actor: guard.actor.username,
        action: 'user.remove',
        target: username,
      });
      await addNotification(env.DATA, {
        type: 'user-removed',
        message: `User "${username}" removed by ${guard.actor.username}.`,
      });
    } catch { /* best-effort */ }
    return json({ ok: true });
  } catch (err) {
    if (err instanceof UsersError) return json({ error: err.message }, err.status);
    return json({ error: 'Failed to remove user.' }, 500);
  }
};
