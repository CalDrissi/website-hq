// Website HQ — Google Search Console (GSC) plumbing — honest, key-gated.
//
// GSC needs a Google OAuth app (client id + secret) the HQ owner creates in
// Google Cloud. Those creds do NOT exist in this deployment, so the HONEST
// unconfigured state is what ships and is verified live:
//
//   "Google OAuth not configured — set GOOGLE_OAUTH_CLIENT_ID/SECRET to enable"
//
// This module exposes that state + the OAuth scaffold so that IF the creds are
// later set as Worker secrets, the connect flow and a real Search Analytics
// query (clicks / impressions / CTR / position for the site's domain) light up
// without code changes. No fake Search Console numbers are ever shown.

import type { KVNamespace } from '@cloudflare/workers-types';
import { decryptToken, encryptToken } from './connections';
import type { RuntimeEnv } from './env';

export const GSC_UNCONFIGURED_MESSAGE =
  'Google OAuth not configured — set GOOGLE_OAUTH_CLIENT_ID/SECRET to enable';

/** Docs link shown next to the honest unconfigured state. */
export const GSC_DOCS_URL =
  'https://developers.google.com/webmaster-tools/v1/how-tos/authorizing';

export const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';

/** Per-site encrypted GSC token record (refresh token + validated identity). */
const gscTokenKey = (slug: string) => `gsc:token:${slug}`;

export interface GscOAuthConfig {
  clientId: string;
  clientSecret: string;
}

/** Read the OAuth app creds from env. Null when either is missing (unconfigured). */
export function readGscOAuthConfig(env: RuntimeEnv): GscOAuthConfig | null {
  const clientId = (env.GOOGLE_OAUTH_CLIENT_ID ?? '').trim();
  const clientSecret = (env.GOOGLE_OAUTH_CLIENT_SECRET ?? '').trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export interface GscConnectionState {
  /** True only when BOTH OAuth client id + secret are configured. */
  configured: boolean;
  /** Honest reason surfaced in the UI when not configured. */
  unconfiguredReason: string | null;
  docsUrl: string;
  /** True when this site has a stored (authorized) GSC refresh token. */
  siteConnected: boolean;
  /** The Google account/property the site is connected as, when known. */
  connectedAs?: string;
}

/** Resolve the UI-facing GSC state for a site: configured? connected? */
export async function getGscState(env: RuntimeEnv, slug: string): Promise<GscConnectionState> {
  const cfg = readGscOAuthConfig(env);
  if (!cfg) {
    return {
      configured: false,
      unconfiguredReason: GSC_UNCONFIGURED_MESSAGE,
      docsUrl: GSC_DOCS_URL,
      siteConnected: false,
    };
  }
  const stored = await readGscToken(env, slug);
  return {
    configured: true,
    unconfiguredReason: null,
    docsUrl: GSC_DOCS_URL,
    siteConnected: stored !== null,
    ...(stored?.connectedAs ? { connectedAs: stored.connectedAs } : {}),
  };
}

// ---------------------------------------------------------------------------
// OAuth redirect scaffold — only reachable when configured.
// ---------------------------------------------------------------------------

/** Build the Google OAuth consent URL (offline access → refresh token). */
export function buildAuthUrl(
  cfg: GscOAuthConfig,
  redirectUri: string,
  state: string,
): string {
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GSC_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

// ---------------------------------------------------------------------------
// Per-site token storage (encrypted refresh token).
// ---------------------------------------------------------------------------

export interface GscToken {
  /** AES-GCM encrypted refresh token. */
  enc: string;
  connectedAs?: string;
  connectedAt: string;
}

export async function readGscToken(env: RuntimeEnv, slug: string): Promise<GscToken | null> {
  if (!env.DATA) return null;
  const raw = await env.DATA.get(gscTokenKey(slug));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as GscToken;
  } catch {
    return null;
  }
}

export async function saveGscToken(
  env: RuntimeEnv,
  slug: string,
  refreshToken: string,
  connectedAs?: string,
): Promise<void> {
  if (!env.DATA || !env.SESSION_SECRET) {
    throw new Error('Persistence/SESSION_SECRET not configured — cannot store GSC token.');
  }
  const token: GscToken = {
    enc: await encryptToken(env.SESSION_SECRET, refreshToken),
    connectedAt: new Date().toISOString(),
    ...(connectedAs ? { connectedAs } : {}),
  };
  await env.DATA.put(gscTokenKey(slug), JSON.stringify(token));
}

// ---------------------------------------------------------------------------
// Real Search Analytics query (only when configured + site connected).
// ---------------------------------------------------------------------------

export interface GscMetrics {
  clicks: number;
  impressions: number;
  /** 0..1 click-through rate. */
  ctr: number;
  /** Average position (lower is better). */
  position: number;
  /** The date range queried (ISO yyyy-mm-dd). */
  startDate: string;
  endDate: string;
}

export type GscQueryResult =
  | { ok: true; metrics: GscMetrics }
  | { ok: false; error: string };

/** Exchange the stored refresh token for a short-lived access token. */
async function getAccessToken(cfg: GscOAuthConfig, refreshToken: string): Promise<string | null> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!res || !res.ok) return null;
  const body = (await res.json().catch(() => null)) as { access_token?: string } | null;
  return body?.access_token ?? null;
}

/**
 * Query real clicks/impressions/CTR/position for a site's domain over the last
 * `windowDays` days. Requires configured OAuth creds AND a stored refresh token
 * for the site. Returns an honest error otherwise — never a fabricated metric.
 */
export async function querySearchPerformance(
  env: RuntimeEnv,
  slug: string,
  siteUrl: string,
  windowDays = 28,
  now = new Date(),
): Promise<GscQueryResult> {
  const cfg = readGscOAuthConfig(env);
  if (!cfg) return { ok: false, error: GSC_UNCONFIGURED_MESSAGE };
  const stored = await readGscToken(env, slug);
  if (!stored) return { ok: false, error: 'This site is not connected to Google Search Console yet.' };
  if (!siteUrl) return { ok: false, error: 'This site has no production URL to query.' };

  const refresh = env.SESSION_SECRET ? await decryptToken(env.SESSION_SECRET, stored.enc) : null;
  if (!refresh) return { ok: false, error: 'Stored GSC token could not be read — reconnect the site.' };

  const accessToken = await getAccessToken(cfg, refresh);
  if (!accessToken) return { ok: false, error: 'Google rejected the stored authorization — reconnect the site.' };

  const end = new Date(now);
  const start = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);
  const iso = (d: Date) => d.toISOString().slice(0, 10);

  // GSC property — try the sc-domain property first (domain-level), honestly
  // reported if it 403s because the property isn't verified.
  let host: string;
  try {
    host = new URL(siteUrl).hostname;
  } catch {
    return { ok: false, error: 'Site URL is not a valid URL.' };
  }
  const property = `sc-domain:${host}`;
  const res = await fetch(
    `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(
      property,
    )}/searchAnalytics/query`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ startDate: iso(start), endDate: iso(end), rowLimit: 1 }),
      signal: AbortSignal.timeout(10_000),
    },
  ).catch(() => null);

  if (!res) return { ok: false, error: 'Network error calling Search Console.' };
  const body = (await res.json().catch(() => null)) as {
    rows?: Array<{ clicks?: number; impressions?: number; ctr?: number; position?: number }>;
    error?: { message?: string };
  } | null;
  if (!res.ok || body?.error) {
    return { ok: false, error: `Search Console query failed: ${body?.error?.message || `HTTP ${res.status}`}` };
  }
  const row = body?.rows?.[0] ?? { clicks: 0, impressions: 0, ctr: 0, position: 0 };
  return {
    ok: true,
    metrics: {
      clicks: row.clicks ?? 0,
      impressions: row.impressions ?? 0,
      ctr: row.ctr ?? 0,
      position: row.position ?? 0,
      startDate: iso(start),
      endDate: iso(end),
    },
  };
}
