// Unit tests — src/lib/gsc.ts (honest unconfigured state + OAuth scaffold).
import { describe, it, expect } from 'vitest';
import {
  readGscOAuthConfig,
  getGscState,
  buildAuthUrl,
  querySearchPerformance,
  GSC_UNCONFIGURED_MESSAGE,
  GSC_SCOPE,
} from '../gsc';
import type { RuntimeEnv } from '../env';
import type { KVNamespace } from '@cloudflare/workers-types';

function memKV(initial: Record<string, string> = {}): KVNamespace {
  const store = { ...initial };
  return {
    get: async (k: string) => store[k] ?? null,
    put: async (k: string, v: string) => { store[k] = v; },
  } as unknown as KVNamespace;
}

describe('readGscOAuthConfig', () => {
  it('returns null unless BOTH client id and secret are set', () => {
    expect(readGscOAuthConfig({} as RuntimeEnv)).toBeNull();
    expect(readGscOAuthConfig({ GOOGLE_OAUTH_CLIENT_ID: 'x' } as RuntimeEnv)).toBeNull();
    expect(readGscOAuthConfig({ GOOGLE_OAUTH_CLIENT_SECRET: 'y' } as RuntimeEnv)).toBeNull();
    const cfg = readGscOAuthConfig({ GOOGLE_OAUTH_CLIENT_ID: 'x', GOOGLE_OAUTH_CLIENT_SECRET: 'y' } as RuntimeEnv);
    expect(cfg).toEqual({ clientId: 'x', clientSecret: 'y' });
  });
});

describe('getGscState — the state that actually ships here (no Google creds)', () => {
  it('reports the EXACT honest unconfigured message', async () => {
    const env = { DATA: memKV() } as unknown as RuntimeEnv;
    const state = await getGscState(env, 'site-1');
    expect(state.configured).toBe(false);
    expect(state.siteConnected).toBe(false);
    expect(state.unconfiguredReason).toBe(GSC_UNCONFIGURED_MESSAGE);
    expect(state.unconfiguredReason).toBe(
      'Google OAuth not configured — set GOOGLE_OAUTH_CLIENT_ID/SECRET to enable',
    );
    expect(state.docsUrl).toMatch(/^https:\/\//);
  });

  it('when configured but no token stored → configured, not connected', async () => {
    const env = {
      DATA: memKV(),
      GOOGLE_OAUTH_CLIENT_ID: 'x',
      GOOGLE_OAUTH_CLIENT_SECRET: 'y',
    } as unknown as RuntimeEnv;
    const state = await getGscState(env, 'site-1');
    expect(state.configured).toBe(true);
    expect(state.siteConnected).toBe(false);
    expect(state.unconfiguredReason).toBeNull();
  });
});

describe('buildAuthUrl', () => {
  it('requests offline access + the readonly webmasters scope', () => {
    const url = buildAuthUrl({ clientId: 'cid', clientSecret: 's' }, 'https://hq/callback', 'site-1');
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(u.searchParams.get('client_id')).toBe('cid');
    expect(u.searchParams.get('access_type')).toBe('offline');
    expect(u.searchParams.get('scope')).toBe(GSC_SCOPE);
    expect(u.searchParams.get('state')).toBe('site-1');
  });
});

describe('querySearchPerformance — never returns a fabricated metric', () => {
  it('fails honestly with the unconfigured message when creds are absent', async () => {
    const env = { DATA: memKV() } as unknown as RuntimeEnv;
    const r = await querySearchPerformance(env, 'site-1', 'https://example.com');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe(GSC_UNCONFIGURED_MESSAGE);
  });

  it('fails honestly when configured but the site is not connected', async () => {
    const env = {
      DATA: memKV(),
      GOOGLE_OAUTH_CLIENT_ID: 'x',
      GOOGLE_OAUTH_CLIENT_SECRET: 'y',
      SESSION_SECRET: 'sek',
    } as unknown as RuntimeEnv;
    const r = await querySearchPerformance(env, 'site-1', 'https://example.com');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/not connected/i);
  });
});
