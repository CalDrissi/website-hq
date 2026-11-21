// Unit tests — src/lib/stripe.ts (validate, identity, charge mapping, resolve).
//
// Network is stubbed; the encrypted-key resolution goes through the real
// connections AES-GCM path to prove the key is stored encrypted and read back.
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  validateStripeKey,
  stripeIdentity,
  listSiteCharges,
  resolveStripeKey,
} from '../stripe';
import { encryptToken } from '../connections';
import type { RuntimeEnv } from '../env';
import type { KVNamespace } from '@cloudflare/workers-types';

const SECRET = 'test-session-secret-0123456789abcdef';

afterEach(() => vi.restoreAllMocks());

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('validateStripeKey', () => {
  it('rejects a key that is not Stripe-shaped WITHOUT calling the API', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const r = await validateStripeKey('ghp_not_a_stripe_key');
    expect(r.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('surfaces the real Stripe error for a bogus (well-shaped) key', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ error: { message: 'Invalid API Key provided: sk_test_***' } }, 401),
    );
    const r = await validateStripeKey('sk_test_bogus123');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('Invalid API Key provided');
  });

  it('returns the account identity for a valid key', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({
        id: 'acct_123',
        country: 'US',
        charges_enabled: true,
        settings: { dashboard: { display_name: 'Acme Co' } },
      }),
    );
    const r = await validateStripeKey('sk_live_valid123');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.account.name).toBe('Acme Co');
      expect(r.account.country).toBe('US');
      expect(r.account.chargesEnabled).toBe(true);
    }
  });
});

describe('stripeIdentity', () => {
  it('builds an auditable label', () => {
    expect(stripeIdentity({ id: 'acct_1', name: 'Acme Co', country: 'MA', chargesEnabled: true }))
      .toBe('Acme Co · MA · charges enabled');
    expect(stripeIdentity({ id: 'acct_1', name: 'X', chargesEnabled: false }))
      .toBe('X · charges disabled');
  });
});

describe('listSiteCharges', () => {
  it('filters by metadata[site] and maps PaymentIntents to a read-only view', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({
        data: [
          { id: 'pi_1', amount: 1250, currency: 'usd', status: 'succeeded', created: 1700000000, description: 'Plan A' },
          { id: 'pi_2', amount: 900, currency: 'eur', status: 'processing', created: 1700100000 },
        ],
      }),
    );
    const r = await listSiteCharges('sk_test_x', 'site-1');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.charges).toHaveLength(2);
      // newest first
      expect(r.charges[0].id).toBe('pi_2');
      expect(r.charges[1].amount).toBe(12.5);
      expect(r.charges[1].currency).toBe('USD');
    }
    // the query targets metadata['site']:'site-1'
    const url = (fetchSpy.mock.calls[0][0] as string);
    expect(decodeURIComponent(url)).toContain("metadata['site']:'site-1'");
  });

  it('surfaces a real Stripe error (never fabricates rows)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ error: { message: 'No such search index' } }, 400),
    );
    const r = await listSiteCharges('sk_test_x', 'site-1');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('No such search index');
  });

  it('returns an empty list when nothing matches', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({ data: [] }));
    const r = await listSiteCharges('sk_test_x', 'site-1');
    expect(r.ok && r.charges).toEqual([]);
  });
});

describe('resolveStripeKey', () => {
  function kvWith(connections: Record<string, unknown>): KVNamespace {
    return {
      get: async (k: string) => (k === 'connections' ? JSON.stringify(connections) : null),
    } as unknown as KVNamespace;
  }

  it('returns null when no stripe connection is stored', async () => {
    const env = { DATA: kvWith({}), SESSION_SECRET: SECRET } as unknown as RuntimeEnv;
    expect(await resolveStripeKey(env)).toBeNull();
  });

  it('decrypts the stored key (stored encrypted, read back in plaintext)', async () => {
    const enc = await encryptToken(SECRET, 'sk_live_realkey');
    expect(enc).not.toContain('sk_live_realkey'); // never plaintext in KV
    const env = {
      DATA: kvWith({ stripe: { provider: 'stripe', enc, masked: 'sk_l…ekey', username: 'Acme', connectedAt: 'now' } }),
      SESSION_SECRET: SECRET,
    } as unknown as RuntimeEnv;
    expect(await resolveStripeKey(env)).toBe('sk_live_realkey');
  });
});
