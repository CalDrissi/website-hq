// Website HQ — team logins (KV-backed users with PBKDF2-hashed passwords).
//
// Users live in KV (binding DATA, key `users`). Passwords are NEVER stored in
// plaintext: PBKDF2-SHA-256 with a per-user random salt and 100,000 iterations
// (the Cloudflare Workers runtime cap). Login resolution is: KV users first,
// then the AUTH_USERNAME/AUTH_PASSWORD Worker-secret fallback (the original
// admin) — so the app can't be locked out by deleting KV users.
//
// Removal guards:
//   - you can't remove yourself (your session's username)
//   - you can't remove the LAST user when no env-secret fallback exists —
//     that would lock everyone out.

import type { KVNamespace } from '@cloudflare/workers-types';
import { constantTimeEqual } from './index';

const USERS_KEY = 'users';

/** PBKDF2 iteration count — Cloudflare Workers caps subtle PBKDF2 at 100k. */
export const PBKDF2_ITERATIONS = 100_000;

/**
 * Roles: admins can do everything; editors get full content/media work but no
 * app settings, no site delete, no secret rotation, no user management — all
 * enforced SERVER-SIDE in the API routes. Users stored before roles existed
 * (no `role` field) count as admins: they had full access when created.
 */
export const USER_ROLES = ['admin', 'editor'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export interface StoredUser {
  username: string;
  /** Hash algorithm tag, for future migrations. */
  algo: 'pbkdf2-sha256';
  iterations: number;
  /** Per-user random salt (base64). */
  saltB64: string;
  /** Derived key (base64, 32 bytes). */
  hashB64: string;
  createdAt: string;
  /** Missing on pre-role users → treated as 'admin' (grandfathered). */
  role?: UserRole;
}

/** Public shape returned to the UI — never the hash or salt. */
export interface UserInfo {
  username: string;
  createdAt: string;
  role: UserRole;
}

/** Effective role of a stored user (pre-role records are admins). */
export function roleOf(user: Pick<StoredUser, 'role'>): UserRole {
  return user.role === 'editor' ? 'editor' : 'admin';
}

export class UsersError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const USERNAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,39}$/;
const MIN_PASSWORD_LENGTH = 8;

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}

/** Derive a PBKDF2-SHA-256 key (base64) from password + salt. */
export async function derivePasswordHash(
  password: string,
  salt: Uint8Array,
  iterations: number = PBKDF2_ITERATIONS,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    key,
    256,
  );
  return toB64(new Uint8Array(bits));
}

/** Hash a new password with a fresh random salt. */
export async function hashPassword(
  password: string,
): Promise<Pick<StoredUser, 'algo' | 'iterations' | 'saltB64' | 'hashB64'>> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hashB64 = await derivePasswordHash(password, salt);
  return { algo: 'pbkdf2-sha256', iterations: PBKDF2_ITERATIONS, saltB64: toB64(salt), hashB64 };
}

async function readUsers(kv: KVNamespace | undefined): Promise<StoredUser[]> {
  if (!kv) return [];
  const raw = await kv.get(USERS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as StoredUser[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeUsers(kv: KVNamespace, users: StoredUser[]): Promise<void> {
  await kv.put(USERS_KEY, JSON.stringify(users));
}

/** List users (public info only — never hashes). */
export async function listUsers(kv: KVNamespace | undefined): Promise<UserInfo[]> {
  const users = await readUsers(kv);
  return users
    .map((u) => ({ username: u.username, createdAt: u.createdAt, role: roleOf(u) }))
    .sort((a, b) => a.username.localeCompare(b.username));
}

/**
 * Effective role of a KV user by username (case-insensitive). Null when no
 * such user exists. The env-secret fallback admin is resolved by the caller.
 */
export async function getUserRole(
  kv: KVNamespace | undefined,
  username: string,
): Promise<UserRole | null> {
  const name = (username ?? '').trim().toLowerCase();
  if (!name) return null;
  const users = await readUsers(kv);
  const user = users.find((u) => u.username.toLowerCase() === name);
  return user ? roleOf(user) : null;
}

export interface AddUserOptions {
  /** The env-secret admin username (reserved — a KV user may not shadow it). */
  reservedUsername?: string;
  /** Role for the new user. Defaults to 'editor' (least privilege). */
  role?: UserRole;
}

/** Add a user. Validates username/password; rejects duplicates (case-insensitive). */
export async function addUser(
  kv: KVNamespace | undefined,
  username: string,
  password: string,
  opts: AddUserOptions = {},
): Promise<UserInfo> {
  if (!kv) throw new UsersError('Persistence is not configured (no DATA binding).', 500);
  const name = (username ?? '').trim();
  if (!USERNAME_RE.test(name)) {
    throw new UsersError(
      'Username must be 3-40 chars: letters, digits, dot, dash, underscore (starting alphanumeric).',
    );
  }
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new UsersError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  const reserved = (opts.reservedUsername ?? '').trim().toLowerCase();
  if (reserved && name.toLowerCase() === reserved) {
    throw new UsersError('That username is reserved for the built-in admin (Worker secret).', 409);
  }
  const role: UserRole = opts.role ?? 'editor';
  if (!(USER_ROLES as readonly string[]).includes(role)) {
    throw new UsersError(`Role must be ${USER_ROLES.join(' or ')}.`);
  }
  const users = await readUsers(kv);
  if (users.some((u) => u.username.toLowerCase() === name.toLowerCase())) {
    throw new UsersError(`User "${name}" already exists.`, 409);
  }
  const hashed = await hashPassword(password);
  const user: StoredUser = {
    username: name,
    ...hashed,
    createdAt: new Date().toISOString(),
    role,
  };
  users.push(user);
  await writeUsers(kv, users);
  return { username: user.username, createdAt: user.createdAt, role };
}

export interface SetRoleOptions {
  /** True when AUTH_USERNAME/AUTH_PASSWORD Worker secrets are configured (the
   * env fallback is always an admin, so it counts toward "last admin"). */
  envFallbackConfigured: boolean;
}

/**
 * Change a user's role. Guard: you cannot demote the LAST admin — at least one
 * admin (a KV admin or the env-secret fallback) must remain, or nobody could
 * manage users/settings anymore.
 */
export async function setUserRole(
  kv: KVNamespace | undefined,
  username: string,
  role: UserRole,
  opts: SetRoleOptions,
): Promise<UserInfo> {
  if (!kv) throw new UsersError('Persistence is not configured (no DATA binding).', 500);
  if (!(USER_ROLES as readonly string[]).includes(role)) {
    throw new UsersError(`Role must be ${USER_ROLES.join(' or ')}.`);
  }
  const name = (username ?? '').trim();
  const users = await readUsers(kv);
  const user = users.find((u) => u.username.toLowerCase() === name.toLowerCase());
  if (!user) throw new UsersError(`User "${name}" not found.`, 404);

  if (role === 'editor' && roleOf(user) === 'admin') {
    const otherAdmins = users.filter((u) => u !== user && roleOf(u) === 'admin').length;
    if (otherAdmins === 0 && !opts.envFallbackConfigured) {
      throw new UsersError(
        "You can't demote the last admin — at least one admin must remain to manage users and settings.",
        409,
      );
    }
  }

  user.role = role;
  await writeUsers(kv, users);
  return { username: user.username, createdAt: user.createdAt, role };
}

export interface RemoveUserOptions {
  /** The username of the session performing the removal. */
  currentUsername: string;
  /** True when AUTH_USERNAME/AUTH_PASSWORD Worker secrets are configured. */
  envFallbackConfigured: boolean;
}

/** Remove a user — guarded: not yourself, not the last way into the app. */
export async function removeUser(
  kv: KVNamespace | undefined,
  username: string,
  opts: RemoveUserOptions,
): Promise<void> {
  if (!kv) throw new UsersError('Persistence is not configured (no DATA binding).', 500);
  const name = (username ?? '').trim();
  const users = await readUsers(kv);
  const idx = users.findIndex((u) => u.username.toLowerCase() === name.toLowerCase());
  if (idx === -1) throw new UsersError(`User "${name}" not found.`, 404);
  if (name.toLowerCase() === (opts.currentUsername ?? '').trim().toLowerCase()) {
    throw new UsersError("You can't remove yourself.", 409);
  }
  if (users.length === 1 && !opts.envFallbackConfigured) {
    throw new UsersError(
      "You can't remove the last user — there is no Worker-secret admin fallback, so the app would be locked out.",
      409,
    );
  }
  if (
    roleOf(users[idx]) === 'admin' &&
    !opts.envFallbackConfigured &&
    users.filter((u, i) => i !== idx && roleOf(u) === 'admin').length === 0
  ) {
    throw new UsersError(
      "You can't remove the last admin — at least one admin must remain to manage users and settings.",
      409,
    );
  }
  users.splice(idx, 1);
  await writeUsers(kv, users);
}

/** Verify a KV user's password (constant-time hash compare). False = no such user or wrong password. */
export async function verifyUserPassword(
  kv: KVNamespace | undefined,
  username: string,
  password: string,
): Promise<boolean> {
  const name = (username ?? '').trim();
  if (!name || typeof password !== 'string' || password.length === 0) return false;
  const users = await readUsers(kv);
  const user = users.find((u) => u.username.toLowerCase() === name.toLowerCase());
  if (!user || user.algo !== 'pbkdf2-sha256') return false;
  try {
    const derived = await derivePasswordHash(password, fromB64(user.saltB64), user.iterations);
    return constantTimeEqual(derived, user.hashB64);
  } catch {
    return false;
  }
}
