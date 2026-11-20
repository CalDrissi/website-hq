// Unit tests — src/lib/connections.ts (encryption + token resolution order).
//
// Verifies the security-relevant behavior without any network:
//   - AES-GCM round-trip; wrong secret / corrupt payload → null (no throw).
//   - KV ciphertext never contains the plaintext token.
//   - Resolution order per provider: in-app connection beats env secret;
//     env secret is the fallback; none → token null. GitHub resolution is
//     covered explicitly (feature 4: GitHub activation).
import { describe, it, expect } from 'vitest';
import {
  encryptToken,
  decryptToken,
  maskSecret,
  resolveGitHubAuth,
  resolveGitLabAuth,
  resolveCloudflareAuth,
  type StoredConnection,
} from '../connections';
import type { RuntimeEnv } from '../env';
import type { KVNamespace } from '@cloudflare/workers-types';

const SECRET = 'test-session-secret-0123456789abcdef';

/** Minimal in-memory KV stub (only `get` is used by the resolvers). */
function fakeKV(connections: Record<string, Partial<StoredConnection>>): KVNamespace {
  return {
    get: async (key: string) => (key === 'connections' ? JSON.stringify(connections) : null),
  } as unknown as KVNamespace;
}

describe('token encryption (AES-GCM via SESSION_SECRET-derived key)', () => {
  it('round-trips a token', async () => {
    const enc = await encryptToken(SECRET, 'ghp_supersecret123');
    expect(enc).not.toContain('ghp_supersecret123');
    expect(await decryptToken(SECRET, enc)).toBe('ghp_supersecret123');
  });

  it('produces a fresh ciphertext per call (random IV)', async () => {
    const a = await encryptToken(SECRET, 'same-token');
    const b = await encryptToken(SECRET, 'same-token');
    expect(a).not.toBe(b);
  });

  it('returns null with the wrong secret', async () => {
    const enc = await encryptToken(SECRET, 'glpat-abc');
    expect(await decryptToken('another-secret', enc)).toBeNull();
  });

  it('returns null for corrupt/garbage payloads', async () => {
    expect(await decryptToken(SECRET, 'not-a-ciphertext')).toBeNull();
    expect(await decryptToken(SECRET, '')).toBeNull();
  });
});

describe('maskSecret', () => {
  it('masks long tokens to a 4+4 preview', () => {
    expect(maskSecret('glpat-ABCDEFGH12345678')).toBe('glpa…5678');
  });
  it('fully masks short values', () => {
    expect(maskSecret('tiny')).toBe('••••');
  });
});

describe('resolution order: KV connection first, env fallback, honest none', () => {
  it('GitHub: in-app connection wins over GITHUB_TOKEN env', async () => {
    const enc = await encryptToken(SECRET, 'github_pat_fromKV');
    const env: RuntimeEnv = {
      SESSION_SECRET: SECRET,
      GITHUB_TOKEN: 'ghp_fromEnv',
      DATA: fakeKV({ github: { provider: 'github', enc, masked: 'gith…omKV', username: 'octo', connectedAt: 'now' } }),
    };
    const auth = await resolveGitHubAuth(env);
    expect(auth.token).toBe('github_pat_fromKV');
    expect(auth.source).toBe('connection');
  });

  it('GitHub: falls back to GITHUB_TOKEN env when no connection stored', async () => {
    const env: RuntimeEnv = {
      SESSION_SECRET: SECRET,
      GITHUB_TOKEN: 'ghp_fromEnv',
      DATA: fakeKV({}),
    };
    const auth = await resolveGitHubAuth(env);
    expect(auth.token).toBe('ghp_fromEnv');
    expect(auth.source).toBe('env');
  });

  it('GitHub: honest none when neither is set', async () => {
    const env: RuntimeEnv = { SESSION_SECRET: SECRET, DATA: fakeKV({}) };
    const auth = await resolveGitHubAuth(env);
    expect(auth.token).toBeNull();
    expect(auth.source).toBe('none');
  });

  it('GitHub: undecryptable connection falls back to env (rotated SESSION_SECRET)', async () => {
    const enc = await encryptToken('old-secret', 'github_pat_old');
    const env: RuntimeEnv = {
      SESSION_SECRET: SECRET,
      GITHUB_TOKEN: 'ghp_fromEnv',
      DATA: fakeKV({ github: { provider: 'github', enc, masked: 'x', username: 'octo', connectedAt: 'now' } }),
    };
    const auth = await resolveGitHubAuth(env);
    expect(auth.token).toBe('ghp_fromEnv');
    expect(auth.source).toBe('env');
  });

  it('GitLab: connection carries its own base URL; env GITLAB_URL used on fallback', async () => {
    const enc = await encryptToken(SECRET, 'glpat-fromKV');
    const envWithConn: RuntimeEnv = {
      SESSION_SECRET: SECRET,
      GITLAB_TOKEN: 'glpat-env',
      GITLAB_URL: 'https://gitlab.env.example',
      DATA: fakeKV({
        gitlab: {
          provider: 'gitlab', enc, masked: 'glpa…omKV', username: 'u', connectedAt: 'now',
          baseUrl: 'https://gitlab.kv.example',
        },
      }),
    };
    const a = await resolveGitLabAuth(envWithConn);
    expect(a.token).toBe('glpat-fromKV');
    expect(a.baseUrl).toBe('https://gitlab.kv.example');
    expect(a.source).toBe('connection');

    const envOnly: RuntimeEnv = {
      SESSION_SECRET: SECRET,
      GITLAB_TOKEN: 'glpat-env',
      GITLAB_URL: 'https://gitlab.env.example',
      DATA: fakeKV({}),
    };
    const b = await resolveGitLabAuth(envOnly);
    expect(b.token).toBe('glpat-env');
    expect(b.baseUrl).toBe('https://gitlab.env.example');
    expect(b.source).toBe('env');
  });

  it('Cloudflare: connection account id wins; env/default account id on fallback', async () => {
    const enc = await encryptToken(SECRET, 'cf-token-kv');
    const env: RuntimeEnv = {
      SESSION_SECRET: SECRET,
      CF_API_TOKEN: 'cf-token-env',
      CF_ACCOUNT_ID: 'e'.repeat(32),
      DATA: fakeKV({
        cloudflare: {
          provider: 'cloudflare', enc, masked: 'cf-t…n-kv', username: 'acct', connectedAt: 'now',
          accountId: 'a'.repeat(32),
        },
      }),
    };
    const a = await resolveCloudflareAuth(env);
    expect(a.token).toBe('cf-token-kv');
    expect(a.accountId).toBe('a'.repeat(32));
    expect(a.source).toBe('connection');

    const envOnly: RuntimeEnv = {
      SESSION_SECRET: SECRET,
      CF_API_TOKEN: 'cf-token-env',
      CF_ACCOUNT_ID: 'e'.repeat(32),
      DATA: fakeKV({}),
    };
    const b = await resolveCloudflareAuth(envOnly);
    expect(b.token).toBe('cf-token-env');
    expect(b.accountId).toBe('e'.repeat(32));
    expect(b.source).toBe('env');
  });
});
