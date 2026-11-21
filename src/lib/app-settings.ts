// Website HQ — app-level settings (single KV key).
//
// Small bag of HQ-wide preferences the admin sets in /settings. Currently just
// the display base currency the revenue rollups convert TO (default USD). Stored
// under KV key `app:settings`; read on the /business and orders screens.

import type { KVNamespace } from '@cloudflare/workers-types';

export const APP_SETTINGS_KEY = 'app:settings';

export const DEFAULT_BASE_CURRENCY = 'USD';

export interface AppSettings {
  /** Display base currency for converted revenue totals (3-letter code). */
  baseCurrency: string;
  updatedAt?: string;
}

/** True for a well-formed ISO-4217-ish 3-letter uppercase code. */
export function isValidCurrencyCode(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Z]{3}$/.test(v);
}

export async function readAppSettings(kv: KVNamespace | undefined): Promise<AppSettings> {
  if (!kv) return { baseCurrency: DEFAULT_BASE_CURRENCY };
  const raw = await kv.get(APP_SETTINGS_KEY);
  if (!raw) return { baseCurrency: DEFAULT_BASE_CURRENCY };
  try {
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      baseCurrency: isValidCurrencyCode(parsed.baseCurrency)
        ? parsed.baseCurrency
        : DEFAULT_BASE_CURRENCY,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
    };
  } catch {
    return { baseCurrency: DEFAULT_BASE_CURRENCY };
  }
}

export async function writeBaseCurrency(
  kv: KVNamespace | undefined,
  baseCurrency: string,
): Promise<AppSettings> {
  const code = baseCurrency.trim().toUpperCase();
  if (!isValidCurrencyCode(code)) {
    throw new Error('Base currency must be a 3-letter code (e.g. USD, EUR, MAD).');
  }
  const settings: AppSettings = { baseCurrency: code, updatedAt: new Date().toISOString() };
  if (kv) await kv.put(APP_SETTINGS_KEY, JSON.stringify(settings));
  return settings;
}
