// Website HQ — app auth (owner: this worker).
//
// A minimal, real auth gate:
//  - Credentials live in Worker secrets AUTH_USERNAME / AUTH_PASSWORD (never in
//    the repo). SESSION_SECRET signs sessions.
//  - On login we verify username + password in constant time, mint a random
//    session id, store it in KV (binding SESSION) with a TTL, and set a signed,
//    httpOnly cookie carrying `<sessionId>.<hmac>`.
//  - Middleware validates the cookie signature AND that the session still exists
//    in KV, so sessions can be invalidated server-side.

import type { KVNamespace } from '@cloudflare/workers-types';

export const SESSION_COOKIE = 'hq_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

interface AuthEnv {
  AUTH_USERNAME?: string;
  AUTH_PASSWORD?: string;
  SESSION_SECRET?: string;
  SESSION?: KVNamespace;
}

const enc = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

/** Constant-time compare of two strings (padded to equal length first). */
export function constantTimeEqual(a: string, b: string): boolean {
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  // Compare a fixed number of bytes so length differences don't short-circuit.
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return toHex(sig);
}

/** Verify a login attempt against the Worker-secret credentials (constant time). */
export function checkCredentials(env: AuthEnv, username: string, password: string): boolean {
  const u = env.AUTH_USERNAME ?? '';
  const p = env.AUTH_PASSWORD ?? '';
  if (!u || !p) return false;
  // Evaluate both so timing doesn't reveal which field was wrong.
  const okUser = constantTimeEqual(username, u);
  const okPass = constantTimeEqual(password, p);
  return okUser && okPass;
}

/**
 * Create a session: store a record in KV and return the signed cookie value.
 * Returns null if the environment is not configured.
 */
export async function createSession(env: AuthEnv, username: string): Promise<string | null> {
  if (!env.SESSION || !env.SESSION_SECRET) return null;
  const sessionId = crypto.randomUUID().replace(/-/g, '');
  await env.SESSION.put(
    `sess:${sessionId}`,
    JSON.stringify({ username, createdAt: new Date().toISOString() }),
    { expirationTtl: SESSION_TTL_SECONDS },
  );
  const sig = await hmac(env.SESSION_SECRET, sessionId);
  return `${sessionId}.${sig}`;
}

/** Validate the cookie value: signature must match AND the KV session must exist. */
export async function validateSession(env: AuthEnv, cookieValue: string | undefined): Promise<boolean> {
  if (!cookieValue || !env.SESSION || !env.SESSION_SECRET) return false;
  const dot = cookieValue.lastIndexOf('.');
  if (dot <= 0) return false;
  const sessionId = cookieValue.slice(0, dot);
  const sig = cookieValue.slice(dot + 1);
  const expected = await hmac(env.SESSION_SECRET, sessionId);
  if (!constantTimeEqual(sig, expected)) return false;
  const record = await env.SESSION.get(`sess:${sessionId}`);
  return record !== null;
}

/**
 * Resolve the username behind a valid session cookie (signature + KV record).
 * Null when the cookie is missing/invalid/expired.
 */
export async function getSessionUsername(
  env: AuthEnv,
  cookieValue: string | undefined,
): Promise<string | null> {
  if (!cookieValue || !env.SESSION || !env.SESSION_SECRET) return null;
  const dot = cookieValue.lastIndexOf('.');
  if (dot <= 0) return null;
  const sessionId = cookieValue.slice(0, dot);
  const sig = cookieValue.slice(dot + 1);
  const expected = await hmac(env.SESSION_SECRET, sessionId);
  if (!constantTimeEqual(sig, expected)) return null;
  const record = await env.SESSION.get(`sess:${sessionId}`);
  if (!record) return null;
  try {
    const parsed = JSON.parse(record) as { username?: string };
    return typeof parsed.username === 'string' ? parsed.username : null;
  } catch {
    return null;
  }
}

/** Destroy a session server-side (used on logout). */
export async function destroySession(env: AuthEnv, cookieValue: string | undefined): Promise<void> {
  if (!cookieValue || !env.SESSION) return;
  const dot = cookieValue.lastIndexOf('.');
  if (dot <= 0) return;
  const sessionId = cookieValue.slice(0, dot);
  await env.SESSION.delete(`sess:${sessionId}`);
}

/** Serialize the session Set-Cookie header. `secure` on HTTPS. */
export function sessionCookie(value: string, secure: boolean): string {
  const attrs = [
    `${SESSION_COOKIE}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}

/** Set-Cookie header that clears the session cookie. */
export function clearSessionCookie(secure: boolean): string {
  const attrs = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}
