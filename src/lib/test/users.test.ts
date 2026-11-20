// Unit tests for team logins (src/lib/auth/users.ts) — PBKDF2 hashing + KV
// user CRUD guards. Uses a Map-backed fake KV; generic usernames only.
import { describe, it, expect } from 'vitest';
import {
  addUser,
  removeUser,
  listUsers,
  verifyUserPassword,
  hashPassword,
  derivePasswordHash,
  UsersError,
  PBKDF2_ITERATIONS,
} from '../auth/users';

function fakeKV() {
  const store = new Map<string, string>();
  return {
    get: async (k: string) => store.get(k) ?? null,
    put: async (k: string, v: string) => void store.set(k, v),
    delete: async (k: string) => void store.delete(k),
    _store: store,
  } as any;
}

describe('password hashing', () => {
  it('hashes with PBKDF2-SHA-256, per-user salt, 100k iterations', async () => {
    const a = await hashPassword('correct horse battery');
    const b = await hashPassword('correct horse battery');
    expect(a.algo).toBe('pbkdf2-sha256');
    expect(a.iterations).toBe(PBKDF2_ITERATIONS);
    expect(a.saltB64).not.toBe(b.saltB64); // fresh salt each time
    expect(a.hashB64).not.toBe(b.hashB64);
    expect(a.hashB64).not.toContain('correct'); // never plaintext
  });

  it('derivePasswordHash is deterministic for the same salt', async () => {
    const salt = new Uint8Array(16).fill(7);
    const h1 = await derivePasswordHash('pw-123456', salt);
    const h2 = await derivePasswordHash('pw-123456', salt);
    const h3 = await derivePasswordHash('pw-different', salt);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });
});

describe('addUser', () => {
  it('stores a hashed user and lists it (no hash in the listing)', async () => {
    const kv = fakeKV();
    await addUser(kv, 'user1', 'password-1');
    const users = await listUsers(kv);
    expect(users).toHaveLength(1);
    expect(users[0].username).toBe('user1');
    expect(users[0]).not.toHaveProperty('hashB64');
    // Raw KV record must not contain the plaintext password.
    expect(kv._store.get('users')).not.toContain('password-1');
  });

  it('rejects duplicates case-insensitively', async () => {
    const kv = fakeKV();
    await addUser(kv, 'user1', 'password-1');
    await expect(addUser(kv, 'USER1', 'password-2')).rejects.toThrow(UsersError);
  });

  it('rejects invalid usernames and short passwords', async () => {
    const kv = fakeKV();
    await expect(addUser(kv, 'x', 'password-1')).rejects.toThrow(/Username/);
    await expect(addUser(kv, 'has spaces', 'password-1')).rejects.toThrow(/Username/);
    await expect(addUser(kv, 'user1', 'short')).rejects.toThrow(/at least 8/);
  });

  it('rejects the reserved env-admin username', async () => {
    const kv = fakeKV();
    await expect(
      addUser(kv, 'admin', 'password-1', { reservedUsername: 'admin' }),
    ).rejects.toThrow(/reserved/);
  });
});

describe('verifyUserPassword', () => {
  it('accepts the right password, rejects a wrong one and unknown users', async () => {
    const kv = fakeKV();
    await addUser(kv, 'user1', 'password-1');
    expect(await verifyUserPassword(kv, 'user1', 'password-1')).toBe(true);
    expect(await verifyUserPassword(kv, 'USER1', 'password-1')).toBe(true); // case-insens username
    expect(await verifyUserPassword(kv, 'user1', 'password-2')).toBe(false);
    expect(await verifyUserPassword(kv, 'nobody', 'password-1')).toBe(false);
    expect(await verifyUserPassword(kv, 'user1', '')).toBe(false);
  });
});

describe('removeUser guards', () => {
  it("can't remove yourself", async () => {
    const kv = fakeKV();
    await addUser(kv, 'user1', 'password-1');
    await addUser(kv, 'user2', 'password-2');
    await expect(
      removeUser(kv, 'user1', { currentUsername: 'user1', envFallbackConfigured: true }),
    ).rejects.toThrow(/yourself/);
  });

  it("can't remove the last user when no env fallback exists", async () => {
    const kv = fakeKV();
    await addUser(kv, 'user1', 'password-1');
    await expect(
      removeUser(kv, 'user1', { currentUsername: 'other', envFallbackConfigured: false }),
    ).rejects.toThrow(/last user/);
  });

  it('removing the last user is allowed when the env-secret admin exists', async () => {
    const kv = fakeKV();
    await addUser(kv, 'user1', 'password-1');
    await removeUser(kv, 'user1', { currentUsername: 'admin', envFallbackConfigured: true });
    expect(await listUsers(kv)).toHaveLength(0);
  });

  it('a removed user can no longer verify', async () => {
    const kv = fakeKV();
    await addUser(kv, 'user1', 'password-1');
    await addUser(kv, 'user2', 'password-2');
    await removeUser(kv, 'user2', { currentUsername: 'user1', envFallbackConfigured: true });
    expect(await verifyUserPassword(kv, 'user2', 'password-2')).toBe(false);
    expect(await verifyUserPassword(kv, 'user1', 'password-1')).toBe(true);
  });

  it('404s for an unknown user', async () => {
    const kv = fakeKV();
    await addUser(kv, 'user1', 'password-1');
    await expect(
      removeUser(kv, 'nobody', { currentUsername: 'user1', envFallbackConfigured: true }),
    ).rejects.toThrow(/not found/);
  });
});
