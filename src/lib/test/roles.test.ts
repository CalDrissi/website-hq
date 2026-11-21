// Unit tests for user roles (src/lib/auth/users.ts) and server-side role
// enforcement (src/lib/auth/actor.ts): admin|editor, last-admin guards, and
// the requireAdmin API gate (401/403 with honest messages).
// Real session plumbing (HMAC cookie + KV record) over Map-backed fake KV.
import { describe, it, expect } from 'vitest';
import {
  addUser,
  removeUser,
  listUsers,
  getUserRole,
  setUserRole,
  roleOf,
  UsersError,
} from '../auth/users';
import { createSession } from '../auth';
import { resolveActor, requireAdmin } from '../auth/actor';

function fakeKV() {
  const store = new Map<string, string>();
  return {
    get: async (k: string) => store.get(k) ?? null,
    put: async (k: string, v: string) => void store.set(k, v),
    delete: async (k: string) => void store.delete(k),
    _store: store,
  } as any;
}

describe('user roles (storage)', () => {
  it('addUser stores the given role; default is editor (least privilege)', async () => {
    const kv = fakeKV();
    const a = await addUser(kv, 'user-admin', 'password-1', { role: 'admin' });
    const b = await addUser(kv, 'user-editor', 'password-2');
    expect(a.role).toBe('admin');
    expect(b.role).toBe('editor');
    expect(await getUserRole(kv, 'user-admin')).toBe('admin');
    expect(await getUserRole(kv, 'USER-EDITOR')).toBe('editor'); // case-insensitive
    expect(await getUserRole(kv, 'nobody')).toBeNull();
  });

  it('pre-role users (no role field) are grandfathered as admins', async () => {
    const kv = fakeKV();
    await addUser(kv, 'legacy-user', 'password-1', { role: 'admin' });
    // Strip the role field to simulate a record written before roles existed.
    const users = JSON.parse(kv._store.get('users'));
    delete users[0].role;
    kv._store.set('users', JSON.stringify(users));
    expect(roleOf(users[0])).toBe('admin');
    expect(await getUserRole(kv, 'legacy-user')).toBe('admin');
    expect((await listUsers(kv))[0].role).toBe('admin');
  });

  it('setUserRole promotes and demotes', async () => {
    const kv = fakeKV();
    await addUser(kv, 'user-1', 'password-1', { role: 'admin' });
    await addUser(kv, 'user-2', 'password-2', { role: 'editor' });
    const promoted = await setUserRole(kv, 'user-2', 'admin', { envFallbackConfigured: false });
    expect(promoted.role).toBe('admin');
    const demoted = await setUserRole(kv, 'user-1', 'editor', { envFallbackConfigured: false });
    expect(demoted.role).toBe('editor');
  });

  it('cannot demote the LAST admin (unless the env fallback admin exists)', async () => {
    const kv = fakeKV();
    await addUser(kv, 'only-admin', 'password-1', { role: 'admin' });
    await addUser(kv, 'an-editor', 'password-2', { role: 'editor' });
    await expect(
      setUserRole(kv, 'only-admin', 'editor', { envFallbackConfigured: false }),
    ).rejects.toThrow(UsersError);
    // With the env-secret admin fallback, demoting the last KV admin is fine.
    const ok = await setUserRole(kv, 'only-admin', 'editor', { envFallbackConfigured: true });
    expect(ok.role).toBe('editor');
  });

  it('cannot REMOVE the last admin without the env fallback', async () => {
    const kv = fakeKV();
    await addUser(kv, 'only-admin', 'password-1', { role: 'admin' });
    await addUser(kv, 'an-editor', 'password-2', { role: 'editor' });
    await expect(
      removeUser(kv, 'only-admin', { currentUsername: 'an-editor', envFallbackConfigured: false }),
    ).rejects.toThrow(/last admin/);
    await removeUser(kv, 'only-admin', { currentUsername: 'an-editor', envFallbackConfigured: true });
    expect(await getUserRole(kv, 'only-admin')).toBeNull();
  });

  it('rejects unknown roles', async () => {
    const kv = fakeKV();
    await expect(
      addUser(kv, 'user-1', 'password-1', { role: 'owner' as any }),
    ).rejects.toThrow(UsersError);
  });
});

// ---------------------------------------------------------------------------
// Server-side enforcement: resolveActor + requireAdmin over a REAL session.
// ---------------------------------------------------------------------------

async function sessionFor(username: string, data: any, session: any) {
  const env = { DATA: data, SESSION: session, SESSION_SECRET: 'test-secret-0123456789' } as any;
  const cookie = await createSession(env, username);
  return { env, cookie: cookie! };
}

describe('resolveActor', () => {
  it('env-secret admin is always role admin', async () => {
    const { env, cookie } = await sessionFor('root-admin', fakeKV(), fakeKV());
    env.AUTH_USERNAME = 'root-admin';
    const actor = await resolveActor(env, cookie);
    expect(actor).toEqual({ username: 'root-admin', role: 'admin', source: 'env' });
  });

  it('KV users resolve to their stored role', async () => {
    const data = fakeKV();
    await addUser(data, 'user-editor', 'password-1', { role: 'editor' });
    const { env, cookie } = await sessionFor('user-editor', data, fakeKV());
    const actor = await resolveActor(env, cookie);
    expect(actor?.role).toBe('editor');
    expect(actor?.source).toBe('kv');
  });

  it('valid session for a removed user degrades to editor (least privilege)', async () => {
    const { env, cookie } = await sessionFor('ghost-user', fakeKV(), fakeKV());
    const actor = await resolveActor(env, cookie);
    expect(actor?.role).toBe('editor');
    expect(actor?.source).toBe('unknown-user');
  });

  it('no/invalid cookie → null', async () => {
    const env = { DATA: fakeKV(), SESSION: fakeKV(), SESSION_SECRET: 's3cret-abcdef' } as any;
    expect(await resolveActor(env, undefined)).toBeNull();
    expect(await resolveActor(env, 'garbage.cookie')).toBeNull();
  });
});

describe('requireAdmin (the API gate)', () => {
  it('admin passes', async () => {
    const data = fakeKV();
    await addUser(data, 'user-admin', 'password-1', { role: 'admin' });
    const { env, cookie } = await sessionFor('user-admin', data, fakeKV());
    const guard = await requireAdmin(env, cookie, 'user management');
    expect(guard.ok).toBe(true);
    if (guard.ok) expect(guard.actor.username).toBe('user-admin');
  });

  it('editor gets an honest 403 naming the action and the role', async () => {
    const data = fakeKV();
    await addUser(data, 'user-editor', 'password-1', { role: 'editor' });
    const { env, cookie } = await sessionFor('user-editor', data, fakeKV());
    const guard = await requireAdmin(env, cookie, 'deleting a site');
    expect(guard.ok).toBe(false);
    if (!guard.ok) {
      expect(guard.response.status).toBe(403);
      expect(guard.actor?.username).toBe('user-editor');
      const body = (await guard.response.json()) as { error: string };
      expect(body.error).toContain('deleting a site');
      expect(body.error).toContain('editor');
    }
  });

  it('no session gets 401', async () => {
    const env = { DATA: fakeKV(), SESSION: fakeKV(), SESSION_SECRET: 's3cret-abcdef' } as any;
    const guard = await requireAdmin(env, undefined, 'anything');
    expect(guard.ok).toBe(false);
    if (!guard.ok) {
      expect(guard.response.status).toBe(401);
      expect(guard.actor).toBeNull();
    }
  });
});
