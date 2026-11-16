// Website HQ — D1 client helpers (owner: data-d1 agent).
//
// The D1 binding is exposed to Workers/Pages Functions as `env.DB` (see wrangler.toml).
// In Astro + @astrojs/cloudflare it reaches route handlers as
// `locals.runtime.env.DB`. These helpers stay framework-agnostic: pass in the
// D1Database and use the query helpers in sites.ts / pages.ts / deploys.ts / settings.ts.

import type { D1Database } from '@cloudflare/workers-types';

export type { D1Database };

/** Generate a new row id. Uses the Web Crypto UUID available in Workers. */
export function newId(): string {
  return crypto.randomUUID();
}

/** Current UTC timestamp in the same "YYYY-MM-DD HH:MM:SS" shape D1 stores. */
export function now(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Build a partial-UPDATE `SET` clause from a plain object, skipping `undefined`
 * keys so callers only update the fields they pass. Always bumps `updated_at`.
 * Returns null when there is nothing to update.
 */
export function buildUpdate(
  patch: Record<string, unknown>,
): { sql: string; values: unknown[] } | null {
  const cols: string[] = [];
  const values: unknown[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    cols.push(`${key} = ?`);
    values.push(value);
  }
  if (cols.length === 0) return null;
  cols.push(`updated_at = ?`);
  values.push(now());
  return { sql: cols.join(', '), values };
}
