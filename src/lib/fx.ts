// Website HQ — FX conversion for the revenue rollup.
//
// The /business and /sites/[site]/orders screens show HONEST per-currency
// revenue (never silently merged into one invented number). This module adds an
// OPTIONAL converted-to-<base> total on top, using a REAL rate source:
//
//   - rates come from frankfurter.app (free, no key, ECB daily reference rates)
//   - they are cached in KV under `fx:rates` with a ~12h TTL, storing the base
//     the upstream quoted against, the fetchedAt timestamp, and the rate map;
//   - if the fetch fails AND nothing is cached, conversion is unavailable and
//     the screens fall back to the honest per-currency breakdown with an
//     "FX unavailable" note — a rate is NEVER invented.
//
// frankfurter quotes rates as "1 <base> = rate <cur>". We normalize to a USD
// base internally (its native base), then convert any order currency → the
// user-selected display base via cross-rates. Every conversion the UI shows is
// auditable: the rate used + the "as of" timestamp are surfaced.

import type { KVNamespace } from '@cloudflare/workers-types';

export const FX_CACHE_KEY = 'fx:rates';
/** Refresh at most ~twice a day — ECB publishes once per business day. */
export const FX_TTL_SECONDS = 12 * 60 * 60;
const FX_FETCH_TIMEOUT_MS = 8000;

/** The upstream base frankfurter quotes against (also our cache's native base). */
export const FX_SOURCE_BASE = 'USD';

/** Cached FX snapshot. `rates[CUR]` = units of CUR per 1 `base`. */
export interface FxRates {
  /** Base currency the `rates` are quoted against (always FX_SOURCE_BASE here). */
  base: string;
  /** e.g. { EUR: 0.92, MAD: 10.1, ... } — always includes base: 1. */
  rates: Record<string, number>;
  /** When these rates were fetched from upstream (ISO). */
  fetchedAt: string;
  /** Upstream's own reference date (ECB publish date), when provided. */
  sourceDate?: string;
}

// ---------------------------------------------------------------------------
// Fetch + cache
// ---------------------------------------------------------------------------

interface FrankfurterResponse {
  base?: string;
  date?: string;
  rates?: Record<string, number>;
}

/** Parse a frankfurter response into a normalized FxRates (base always includes 1). */
export function parseFrankfurter(body: unknown, fetchedAt: string): FxRates | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as FrankfurterResponse;
  const base = typeof b.base === 'string' && /^[A-Z]{3}$/.test(b.base) ? b.base : FX_SOURCE_BASE;
  if (typeof b.rates !== 'object' || b.rates === null) return null;
  const rates: Record<string, number> = { [base]: 1 };
  for (const [cur, v] of Object.entries(b.rates)) {
    if (/^[A-Z]{3}$/.test(cur) && typeof v === 'number' && Number.isFinite(v) && v > 0) {
      rates[cur] = v;
    }
  }
  // A response with only the base and nothing else is not useful.
  if (Object.keys(rates).length < 2) return null;
  return {
    base,
    rates,
    fetchedAt,
    ...(typeof b.date === 'string' ? { sourceDate: b.date } : {}),
  };
}

/** Fetch fresh rates from frankfurter.app (USD base). Null on any failure. */
export async function fetchFxRates(now = new Date()): Promise<FxRates | null> {
  let res: Response;
  try {
    res = await fetch(`https://api.frankfurter.app/latest?base=${FX_SOURCE_BASE}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(FX_FETCH_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const body = await res.json().catch(() => null);
  return parseFrankfurter(body, now.toISOString());
}

function isFresh(snapshot: FxRates, now: number, ttlSeconds: number): boolean {
  const t = Date.parse(snapshot.fetchedAt);
  if (Number.isNaN(t)) return false;
  return now - t < ttlSeconds * 1000;
}

/** Read the cached snapshot (no fetch). Null when absent/corrupt. */
export async function readCachedFxRates(kv: KVNamespace | undefined): Promise<FxRates | null> {
  if (!kv) return null;
  const raw = await kv.get(FX_CACHE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as FxRates;
    if (
      parsed &&
      typeof parsed.base === 'string' &&
      typeof parsed.rates === 'object' &&
      parsed.rates !== null &&
      typeof parsed.fetchedAt === 'string'
    ) {
      return parsed;
    }
  } catch {
    /* corrupt → treat as absent */
  }
  return null;
}

/**
 * Get usable FX rates: a fresh cache hit is returned as-is; otherwise a live
 * fetch is attempted and cached. If the fetch fails but a STALE cache exists,
 * the stale snapshot is returned (its `fetchedAt` makes the age auditable) —
 * better honest-but-old than nothing. Returns null only when there is no cache
 * and the fetch fails: conversion is then unavailable (never invented).
 */
export async function getFxRates(
  kv: KVNamespace | undefined,
  opts: { now?: number; ttlSeconds?: number } = {},
): Promise<FxRates | null> {
  const now = opts.now ?? Date.now();
  const ttl = opts.ttlSeconds ?? FX_TTL_SECONDS;

  const cached = await readCachedFxRates(kv);
  if (cached && isFresh(cached, now, ttl)) return cached;

  const fresh = await fetchFxRates(new Date(now));
  if (fresh) {
    if (kv) {
      try {
        await kv.put(FX_CACHE_KEY, JSON.stringify(fresh), { expirationTtl: ttl });
      } catch {
        /* caching is best-effort */
      }
    }
    return fresh;
  }
  // Fetch failed — fall back to whatever is cached (even if stale), else null.
  return cached;
}

// ---------------------------------------------------------------------------
// Conversion math (pure)
// ---------------------------------------------------------------------------

/**
 * Convert `amount` of `from` currency into `to` currency using a USD-based
 * `rates` map. Returns null when either currency is missing from the map (no
 * guessed rate). Cross-rate: value_in_to = amount / rates[from] * rates[to].
 */
export function convertAmount(
  amount: number,
  from: string,
  to: string,
  rates: Record<string, number>,
): number | null {
  if (from === to) return Math.round(amount * 100) / 100;
  const rFrom = rates[from];
  const rTo = rates[to];
  if (typeof rFrom !== 'number' || typeof rTo !== 'number' || rFrom <= 0 || rTo <= 0) {
    return null;
  }
  const converted = (amount / rFrom) * rTo;
  return Math.round(converted * 100) / 100;
}

export interface ConvertedRevenue {
  /** Display base currency the total is expressed in. */
  base: string;
  /** Converted total in `base`, rounded to cents. */
  total: number;
  /** Currencies that converted cleanly. */
  converted: string[];
  /** Currencies with NO rate — left OUT of the total (honestly surfaced). */
  unconverted: string[];
}

/**
 * Convert a per-currency revenue map into a single `base` total. Any currency
 * without a rate is listed in `unconverted` and EXCLUDED from the total — the
 * caller must keep showing the honest per-currency breakdown so no real revenue
 * silently vanishes. Returns null if NOTHING could be converted.
 */
export function convertRevenueMap(
  revenue: Record<string, number>,
  base: string,
  rates: Record<string, number>,
): ConvertedRevenue | null {
  const converted: string[] = [];
  const unconverted: string[] = [];
  let total = 0;
  for (const [cur, amt] of Object.entries(revenue)) {
    const v = convertAmount(amt, cur, base, rates);
    if (v === null) {
      unconverted.push(cur);
    } else {
      total += v;
      converted.push(cur);
    }
  }
  if (converted.length === 0) return null;
  return {
    base,
    total: Math.round(total * 100) / 100,
    converted: converted.sort(),
    unconverted: unconverted.sort(),
  };
}

/** The rate used for one currency → base, for the auditable "1 X = Y BASE" line. */
export function displayRate(
  from: string,
  base: string,
  rates: Record<string, number>,
): number | null {
  return convertAmount(1, from, base, rates);
}
