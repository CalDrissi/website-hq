// Website HQ — runtime bindings accessor.
//
// Astro v6 on @astrojs/cloudflare removed `Astro.locals.runtime.env`. The
// Worker bindings (KV DATA/SESSION, secrets AUTH_*/SESSION_SECRET) are exposed
// via the `cloudflare:workers` module instead. This helper reads them once and
// returns a plain object, guarded so it never throws at import time (dev / build
// may not have the module). Call it inside a request handler.

import type { KVNamespace } from '@cloudflare/workers-types';

export interface RuntimeEnv {
  DATA?: KVNamespace;
  SESSION?: KVNamespace;
  AUTH_USERNAME?: string;
  AUTH_PASSWORD?: string;
  SESSION_SECRET?: string;
}

export async function getEnv(): Promise<RuntimeEnv> {
  try {
    const mod = await import('cloudflare:workers');
    return ((mod as any)?.env ?? {}) as RuntimeEnv;
  } catch {
    return {};
  }
}
