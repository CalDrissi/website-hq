// Unit tests — src/lib/app-settings.ts (base currency read/write/validate).
import { describe, it, expect } from 'vitest';
import {
  readAppSettings,
  writeBaseCurrency,
  isValidCurrencyCode,
  DEFAULT_BASE_CURRENCY,
  APP_SETTINGS_KEY,
} from '../app-settings';
import type { KVNamespace } from '@cloudflare/workers-types';

function memKV(initial: Record<string, string> = {}): KVNamespace & { store: Record<string, string> } {
  const store = { ...initial };
  return {
    store,
    get: async (k: string) => store[k] ?? null,
    put: async (k: string, v: string) => { store[k] = v; },
  } as unknown as KVNamespace & { store: Record<string, string> };
}

describe('isValidCurrencyCode', () => {
  it('accepts a 3-letter uppercase code', () => {
    expect(isValidCurrencyCode('USD')).toBe(true);
    expect(isValidCurrencyCode('MAD')).toBe(true);
  });
  it('rejects anything else', () => {
    expect(isValidCurrencyCode('usd')).toBe(false);
    expect(isValidCurrencyCode('US')).toBe(false);
    expect(isValidCurrencyCode('USDD')).toBe(false);
    expect(isValidCurrencyCode(123)).toBe(false);
  });
});

describe('readAppSettings', () => {
  it('defaults to USD with no KV / no stored value', async () => {
    expect((await readAppSettings(undefined)).baseCurrency).toBe(DEFAULT_BASE_CURRENCY);
    expect((await readAppSettings(memKV())).baseCurrency).toBe('USD');
  });
  it('reads a stored currency and falls back on corrupt/invalid data', async () => {
    expect((await readAppSettings(memKV({ [APP_SETTINGS_KEY]: JSON.stringify({ baseCurrency: 'EUR' }) }))).baseCurrency).toBe('EUR');
    expect((await readAppSettings(memKV({ [APP_SETTINGS_KEY]: JSON.stringify({ baseCurrency: 'eur' }) }))).baseCurrency).toBe('USD');
    expect((await readAppSettings(memKV({ [APP_SETTINGS_KEY]: 'garbage' }))).baseCurrency).toBe('USD');
  });
});

describe('writeBaseCurrency', () => {
  it('uppercases, persists and round-trips', async () => {
    const kv = memKV();
    const s = await writeBaseCurrency(kv, 'eur');
    expect(s.baseCurrency).toBe('EUR');
    expect((await readAppSettings(kv)).baseCurrency).toBe('EUR');
  });
  it('rejects an invalid code', async () => {
    await expect(writeBaseCurrency(memKV(), 'dollars')).rejects.toThrow();
  });
});
