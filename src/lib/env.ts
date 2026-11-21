// Website HQ — runtime bindings accessor.
//
// Astro v6 on @astrojs/cloudflare removed `Astro.locals.runtime.env`. The
// Worker bindings (KV DATA/SESSION, secrets AUTH_*/SESSION_SECRET) are exposed
// via the `cloudflare:workers` module instead. This helper reads them once and
// returns a plain object, guarded so it never throws at import time (dev / build
// may not have the module). Call it inside a request handler.

import type { KVNamespace, R2Bucket } from '@cloudflare/workers-types';

export interface RuntimeEnv {
  DATA?: KVNamespace;
  SESSION?: KVNamespace;
  /** R2 media-library bucket (website-hq-media); per-site prefix `sites/<slug>/`. */
  MEDIA?: R2Bucket;
  AUTH_USERNAME?: string;
  AUTH_PASSWORD?: string;
  SESSION_SECRET?: string;
  /** Cloudflare API token (Worker secret) — used to validate CF projects. */
  CF_API_TOKEN?: string;
  /** Cloudflare account id (Worker secret/var) for CF API calls. */
  CF_ACCOUNT_ID?: string;
  /** GitHub token (Worker secret) — used to validate GitHub repo connections. */
  GITHUB_TOKEN?: string;
  /** GitLab token (Worker secret) — used to validate GitLab repo connections. */
  GITLAB_TOKEN?: string;
  /**
   * Base URL of a self-hosted GitLab (Worker secret), e.g. `https://gitlab.example.com`.
   * When unset, gitlab.com is used.
   */
  GITLAB_URL?: string;
  /**
   * Base URL of the Stacki Studio deployment (wrangler var), e.g.
   * `https://stacki.virtusoperandi.com`. The /settings page probes
   * `<url>/studio` live to report deployed/auth state — never faked.
   */
  STACKI_STUDIO_URL?: string;
}

export async function getEnv(): Promise<RuntimeEnv> {
  try {
    const mod = await import('cloudflare:workers');
    return ((mod as any)?.env ?? {}) as RuntimeEnv;
  } catch {
    return {};
  }
}

/**
 * Website HQ's Cloudflare account id — the single fallback used across the app.
 * Prefer the CF_ACCOUNT_ID env var/secret; this constant is the account the
 * Worker itself is deployed on.
 */
export const DEFAULT_CF_ACCOUNT_ID = '2e6317da2d1dfc46378b391151b150ce';

/** Resolve the Cloudflare account id (env override first, then the default). */
export function getCfAccountId(env: RuntimeEnv): string {
  return (env.CF_ACCOUNT_ID ?? '').trim() || DEFAULT_CF_ACCOUNT_ID;
}
