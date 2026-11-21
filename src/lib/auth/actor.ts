// Website HQ — session actor + role enforcement.
//
// Resolves the current session into an Actor {username, role} and provides the
// admin guard the API routes call SERVER-SIDE (never UI-only):
//   - env-secret admin (AUTH_USERNAME) → always role 'admin'
//   - KV team user → their stored role ('admin' | 'editor'; pre-role = admin)
//   - valid session for a since-removed user → 'editor' (least privilege; the
//     session stays valid until it expires, so we degrade rather than trust).
//
// Editors are blocked (403 + honest message) from: app settings/connections,
// team/user management, site delete, ingest-secret rotation. Enforced in each
// route via requireAdmin — hiding UI is never the only barrier.

import type { APIContext } from 'astro';
import { SESSION_COOKIE, getSessionUsername } from './index';
import { getUserRole, type UserRole } from './users';
import type { RuntimeEnv } from '../env';

export interface Actor {
  username: string;
  role: UserRole;
  /** Where the role came from: the env-secret fallback or a KV user record. */
  source: 'env' | 'kv' | 'unknown-user';
}

/**
 * Resolve the actor behind a session cookie value. Null = no valid session
 * (the middleware normally prevents that on protected routes).
 */
export async function resolveActor(
  env: RuntimeEnv,
  cookieValue: string | undefined,
): Promise<Actor | null> {
  const username = await getSessionUsername(env, cookieValue);
  if (!username) return null;

  const envAdmin = (env.AUTH_USERNAME ?? '').trim();
  if (envAdmin && username.toLowerCase() === envAdmin.toLowerCase()) {
    return { username, role: 'admin', source: 'env' };
  }
  const role = await getUserRole(env.DATA, username);
  if (role) return { username, role, source: 'kv' };
  // Session is valid but the user record is gone (removed after login) — least
  // privilege until the session expires.
  return { username, role: 'editor', source: 'unknown-user' };
}

/** Convenience: resolve the actor straight from an Astro context's cookies. */
export async function actorFromContext(
  env: RuntimeEnv,
  cookies: APIContext['cookies'],
): Promise<Actor | null> {
  return resolveActor(env, cookies.get(SESSION_COOKIE)?.value);
}

/** Honest denial message editors see on admin-only APIs. */
export function adminOnlyMessage(action: string, username: string): string {
  return `Admins only: ${action} requires the admin role — you are signed in as "${username}" (editor). Ask an admin to do this or to change your role.`;
}

export type AdminGuardResult =
  | { ok: true; actor: Actor }
  | { ok: false; actor: Actor | null; response: Response };

/**
 * Admin gate for API routes. Returns the actor when the session is an admin;
 * otherwise a ready-to-return JSON Response (401 no session / 403 editor) plus
 * the actor so the caller can audit the BLOCKED attempt.
 */
export async function requireAdmin(
  env: RuntimeEnv,
  cookieValue: string | undefined,
  action: string,
): Promise<AdminGuardResult> {
  const actor = await resolveActor(env, cookieValue);
  if (!actor) {
    return {
      ok: false,
      actor: null,
      response: new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    };
  }
  if (actor.role !== 'admin') {
    return {
      ok: false,
      actor,
      response: new Response(
        JSON.stringify({ error: adminOnlyMessage(action, actor.username) }),
        { status: 403, headers: { 'content-type': 'application/json' } },
      ),
    };
  }
  return { ok: true, actor };
}
