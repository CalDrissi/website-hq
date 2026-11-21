// Unit tests — src/lib/fx.ts (parse, cache, convert math).
//
// No network: parseFrankfurter + the conversion math are pure; getFxRates is
// exercised against an in-memory KV stub with the live fetch stubbed to fail so
// the honest cache/fallback behavior is verified deterministically.
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  parseFrankfurter,
  convertAmount,
  convertRevenueMap,
  displayRate,
  readCachedFxRates,
  getFxRates,
  FX_CACHE_KEY,
  FX_SOURCE_BASE,
  type FxRates,
} from '../fx';
import type { KVNamespace } from '@cloudflare/workers-types';

function memKV(initial: Record<string, string> = {}): KVNamespace & { store: Record<string, string> } {
  const store = { ...initial };
  return {
    store,
    get: async (k: string) => store[k] ?? null,
    put: async (k: string, v: string) => { store[k] = v; },
    delete: async (k: string) => { delete store[k]; },
  } as unknown as KVNamespace & { store: Record<string, string> };
}

const snapshot = (over: Partial<FxRates> = {}): FxRates => ({
  base: 'USD',
  rates: { USD: 1, EUR: 0.9, MAD: 10 },
  fetchedAt: new Date().toISOString(),
  ...over,
});

afterEach(() => vi.restoreAllMocks());

describe('parseFrankfurter', () => {
  it('normalizes a valid response and always includes base: 1', () => {
    const fx = parseFrankfurter({ base: 'USD', date: '2026-11-20', rates: { EUR: 0.92, MAD: 10.1 } }, '2026-11-21T00:00:00Z');
    expect(fx).not.toBeNull();
    expect(fx!.base).toBe('USD');
    expect(fx!.rates.USD).toBe(1);
    expect(fx!.rates.EUR).toBe(0.92);
    expect(fx!.sourceDate).toBe('2026-11-20');
  });

  it('drops invalid currency codes and non-positive rates', () => {
    const fx = parseFrankfurter({ base: 'USD', rates: { EUR: 0.9, bad: 1, XYZ: -2, Q: 3 } }, 'now');
    expect(fx!.rates.EUR).toBe(0.9);
    expect(fx!.rates.XYZ).toBeUndefined();
    expect(fx!.rates.bad).toBeUndefined();
  });

  it('returns null for a missing or empty rates object', () => {
    expect(parseFrankfurter({ base: 'USD' }, 'now')).toBeNull();
    expect(parseFrankfurter({ base: 'USD', rates: {} }, 'now')).toBeNull();
    expect(parseFrankfurter(null, 'now')).toBeNull();
  });
});

describe('convertAmount', () => {
  const rates = { USD: 1, EUR: 0.9, MAD: 10 };
  it('returns the same amount for same currency', () => {
    expect(convertAmount(123.456, 'USD', 'USD', rates)).toBe(123.46);
  });
  it('cross-converts via the USD base', () => {
    // 100 MAD → USD: 100 / 10 * 1 = 10
    expect(convertAmount(100, 'MAD', 'USD', rates)).toBe(10);
    // 10 USD → EUR: 10 / 1 * 0.9 = 9
    expect(convertAmount(10, 'USD', 'EUR', rates)).toBe(9);
    // 100 MAD → EUR: 100 / 10 * 0.9 = 9
    expect(convertAmount(100, 'MAD', 'EUR', rates)).toBe(9);
  });
  it('returns null when a rate is missing (never guesses)', () => {
    expect(convertAmount(100, 'JPY', 'USD', rates)).toBeNull();
    expect(convertAmount(100, 'USD', 'JPY', rates)).toBeNull();
  });
});

describe('convertRevenueMap', () => {
  const rates = { USD: 1, EUR: 0.9, MAD: 10 };
  it('converts all currencies and sums into the base', () => {
    const r = convertRevenueMap({ MAD: 100, EUR: 9 }, 'USD', rates);
    // 100 MAD = 10 USD; 9 EUR = 10 USD → total 20
    expect(r).not.toBeNull();
    expect(r!.total).toBe(20);
    expect(r!.converted.sort()).toEqual(['EUR', 'MAD']);
    expect(r!.unconverted).toEqual([]);
  });
  it('lists currencies with no rate as unconverted and excludes them from the total', () => {
    const r = convertRevenueMap({ MAD: 100, JPY: 5000 }, 'USD', rates);
    expect(r!.total).toBe(10); // only MAD converted
    expect(r!.unconverted).toEqual(['JPY']);
    expect(r!.converted).toEqual(['MAD']);
  });
  it('returns null when nothing can be converted', () => {
    expect(convertRevenueMap({ JPY: 100 }, 'USD', rates)).toBeNull();
  });
});

describe('displayRate', () => {
  it('reports the 1-unit rate for the auditable line', () => {
    expect(displayRate('MAD', 'USD', { USD: 1, MAD: 10 })).toBe(0.1);
  });
});

describe('cache (readCachedFxRates / getFxRates)', () => {
  it('reads a stored snapshot and ignores corrupt JSON', async () => {
    const kv = memKV({ [FX_CACHE_KEY]: JSON.stringify(snapshot()) });
    expect((await readCachedFxRates(kv))?.base).toBe('USD');
    const bad = memKV({ [FX_CACHE_KEY]: 'not json' });
    expect(await readCachedFxRates(bad)).toBeNull();
  });

  it('returns a fresh cache hit without fetching', async () => {
    const kv = memKV({ [FX_CACHE_KEY]: JSON.stringify(snapshot({ fetchedAt: new Date().toISOString() })) });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const fx = await getFxRates(kv);
    expect(fx).not.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('falls back to a STALE cache when the live fetch fails (honest old, never invented)', async () => {
    const stale = snapshot({ fetchedAt: new Date(Date.now() - 48 * 3600 * 1000).toISOString() });
    const kv = memKV({ [FX_CACHE_KEY]: JSON.stringify(stale) });
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));
    const fx = await getFxRates(kv);
    expect(fx?.fetchedAt).toBe(stale.fetchedAt); // the old snapshot, unchanged
  });

  it('returns null when there is no cache and the fetch fails (conversion unavailable)', async () => {
    const kv = memKV();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));
    expect(await getFxRates(kv)).toBeNull();
  });

  it('fetches, parses and caches on a cold cache', async () => {
    const kv = memKV();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ base: FX_SOURCE_BASE, date: '2026-11-20', rates: { EUR: 0.9 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const fx = await getFxRates(kv);
    expect(fx?.rates.EUR).toBe(0.9);
    expect(kv.store[FX_CACHE_KEY]).toBeTruthy(); // cached for next time
  });
});
