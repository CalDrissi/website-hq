// Unit test — the NEW settings cards' API (/api/settings) is admin-only.
//
// Exercises the real route handler end-to-end over a genuine editor session
// (HMAC cookie + KV user record), asserting the honest 403 and that the base
// currency is NOT changed by a blocked attempt. Admin path proves it works.
//
// The route calls getEnv() internally; we mock that module to hand it a shared
// in-memory env so the test drives the real auth + persistence logic.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { addUser } from '../auth/users';
import { createSession } from '../auth';
import { readAppSettings } from '../app-settings';

function fakeKV() {
  const store = new Map<string, string>();
  return {
    get: async (k: string) => store.get(k) ?? null,
    put: async (k: string, v: string) => void store.set(k, v),
    delete: async (k: string) => void store.delete(k),
    _store: store,
  } as any;
}

// Shared env the mocked getEnv() returns; reset per test.
let sharedEnv: any;
vi.mock('../../lib/env', () => ({
  getEnv: async () => sharedEnv,
  getCfAccountId: () => '2e6317da2d1dfc46378b391151b150ce',
  DEFAULT_CF_ACCOUNT_ID: '2e6317da2d1dfc46378b391151b150ce',
}));

import { POST, GET } from '../../pages/api/settings';

function request(body: unknown): Request {
  return new Request('https://hq/api/settings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
function cookies(value: string | undefined) {
  return { get: (_: string) => (value ? { value } : undefined) } as any;
}

beforeEach(() => {
  sharedEnv = { DATA: fakeKV(), SESSION: fakeKV(), SESSION_SECRET: 'test-secret-0123456789' };
});

describe('/api/settings role-gating (new revenue base-currency card)', () => {
  it('editor is 403d and the base currency is unchanged', async () => {
    await addUser(sharedEnv.DATA, 'editor-user', 'password-1', { role: 'editor' });
    const cookie = (await createSession(sharedEnv, 'editor-user'))!;

    const res = await POST({ request: request({ baseCurrency: 'EUR' }), cookies: cookies(cookie) } as any);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('editor');
    expect((await readAppSettings(sharedEnv.DATA)).baseCurrency).toBe('USD'); // nothing written
  });

  it('no session is 401d', async () => {
    const res = await POST({ request: request({ baseCurrency: 'EUR' }), cookies: cookies(undefined) } as any);
    expect(res.status).toBe(401);
  });

  it('admin can set and read back the base currency', async () => {
    await addUser(sharedEnv.DATA, 'admin-user', 'password-1', { role: 'admin' });
    const cookie = (await createSession(sharedEnv, 'admin-user'))!;

    const res = await POST({ request: request({ baseCurrency: 'eur' }), cookies: cookies(cookie) } as any);
    expect(res.status).toBe(200);
    expect((await readAppSettings(sharedEnv.DATA)).baseCurrency).toBe('EUR');

    const get = await GET({ cookies: cookies(cookie) } as any);
    const body = (await get.json()) as { baseCurrency: string };
    expect(body.baseCurrency).toBe('EUR');
  });
});
