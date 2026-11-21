// Website HQ — honest visit metrics via the Cloudflare GraphQL Analytics API.
//
// For a WORKER site we query the `workersInvocationsAdaptive` dataset for the
// script's request counts over the last N days, using the resolved CF token
// (in-app connection first, CF_API_TOKEN fallback — src/lib/connections.ts).
//
// Honesty rules:
//  - No token            → needsToken result; the card says connect in /settings.
//  - Token lacks the Account Analytics:Read permission → Cloudflare returns a
//    GraphQL authz error; the card shows EXACTLY the scope message below.
//  - Any other failure   → the real error, never invented numbers.

import type { RuntimeEnv } from './env';
import { resolveCloudflareAuth } from './connections';

/** Exact message the Visits card shows when the token lacks analytics read. */
export const ANALYTICS_SCOPE_ERROR =
  'analytics needs a token with Account Analytics:Read — update in /settings';

const GRAPHQL_ENDPOINT = 'https://api.cloudflare.com/client/v4/graphql';
const TIMEOUT_MS = 10_000;

export interface WorkerDayMetric {
  date: string; // YYYY-MM-DD
  requests: number;
  errors: number;
}

export type WorkerAnalyticsResult =
  | { ok: true; days: number; totalRequests: number; totalErrors: number; perDay: WorkerDayMetric[] }
  | { ok: false; needsToken?: boolean; needsScope?: boolean; error: string };

const QUERY = `
query WorkerRequests($accountTag: string!, $scriptName: string!, $dateGeq: string!, $dateLeq: string!) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      workersInvocationsAdaptive(
        limit: 1000
        filter: { scriptName: $scriptName, date_geq: $dateGeq, date_leq: $dateLeq }
      ) {
        dimensions { date }
        sum { requests errors }
      }
    }
  }
}`;

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** True when a GraphQL error is an authorization/permission failure. */
function isAuthzError(message: string): boolean {
  return /not authorized|unauthorized|not entitled|access denied|authentication error|does not have permission/i.test(
    message,
  );
}

/** Query request counts for a Worker script over the last `days` days. */
export async function getWorkerAnalytics(
  env: RuntimeEnv,
  scriptName: string,
  days = 7,
): Promise<WorkerAnalyticsResult> {
  const cf = await resolveCloudflareAuth(env);
  if (!cf.token) {
    return {
      ok: false,
      needsToken: true,
      error: 'Cloudflare is not connected — add a token in Settings → Connections (/settings).',
    };
  }

  const end = new Date();
  const start = new Date(end.getTime() - (days - 1) * 24 * 60 * 60 * 1000);

  let res: Response;
  try {
    res = await fetch(GRAPHQL_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cf.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        query: QUERY,
        variables: {
          accountTag: cf.accountId,
          scriptName,
          dateGeq: isoDate(start),
          dateLeq: isoDate(end),
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, error: `Cloudflare GraphQL API is not reachable: ${(err as Error).message}` };
  }

  if (res.status === 401 || res.status === 403) {
    return { ok: false, needsScope: true, error: ANALYTICS_SCOPE_ERROR };
  }

  const body = (await res.json().catch(() => null)) as {
    data?: {
      viewer?: {
        accounts?: Array<{
          workersInvocationsAdaptive?: Array<{
            dimensions?: { date?: string };
            sum?: { requests?: number; errors?: number };
          }>;
        }>;
      };
    };
    errors?: Array<{ message?: string }>;
  } | null;

  if (!body) {
    return { ok: false, error: `Cloudflare GraphQL returned a non-JSON body (HTTP ${res.status}).` };
  }
  if (body.errors && body.errors.length > 0) {
    const msg = body.errors.map((e) => e.message ?? '').join('; ');
    if (isAuthzError(msg)) {
      return { ok: false, needsScope: true, error: ANALYTICS_SCOPE_ERROR };
    }
    return { ok: false, error: `Cloudflare analytics query failed: ${msg || 'unknown GraphQL error'}` };
  }

  const rows = body.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive ?? [];
  const perDay: WorkerDayMetric[] = rows
    .map((r) => ({
      date: r.dimensions?.date ?? '',
      requests: r.sum?.requests ?? 0,
      errors: r.sum?.errors ?? 0,
    }))
    .filter((r) => r.date !== '')
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    ok: true,
    days,
    totalRequests: perDay.reduce((n, d) => n + d.requests, 0),
    totalErrors: perDay.reduce((n, d) => n + d.errors, 0),
    perDay,
  };
}

// ---------------------------------------------------------------------------
// Deep worker analytics — the /sites/[site]/analytics screen.
// Same dataset (workersInvocationsAdaptive), richer shape: per-day
// requests/errors/subrequests + CPU-time quantiles, and the invocation-outcome
// breakdown (success / scriptThrewException / exceededResources / …).
// ---------------------------------------------------------------------------

export interface WorkerDayDeep {
  date: string;
  requests: number;
  errors: number;
  subrequests: number;
  /** CPU time quantiles in MICROSECONDS (as the dataset reports them). */
  cpuP50: number;
  cpuP99: number;
}

export interface WorkerOutcome {
  status: string;
  requests: number;
}

export type WorkerAnalyticsDeepResult =
  | {
      ok: true;
      days: number;
      totalRequests: number;
      totalErrors: number;
      totalSubrequests: number;
      perDay: WorkerDayDeep[];
      byStatus: WorkerOutcome[];
    }
  | { ok: false; needsToken?: boolean; needsScope?: boolean; error: string };

const DEEP_QUERY = `
query WorkerDeep($accountTag: string!, $scriptName: string!, $dateGeq: string!, $dateLeq: string!) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      perDay: workersInvocationsAdaptive(
        limit: 1000
        filter: { scriptName: $scriptName, date_geq: $dateGeq, date_leq: $dateLeq }
      ) {
        dimensions { date }
        sum { requests errors subrequests }
        quantiles { cpuTimeP50 cpuTimeP99 }
      }
      byStatus: workersInvocationsAdaptive(
        limit: 100
        filter: { scriptName: $scriptName, date_geq: $dateGeq, date_leq: $dateLeq }
      ) {
        dimensions { status }
        sum { requests }
      }
    }
  }
}`;

/**
 * Fill a sparse per-day series so the chart shows EVERY day of the window
 * (zero-traffic days as real zeros, never invented non-zero numbers). Pure —
 * exported for tests.
 */
export function fillDays(perDay: WorkerDayDeep[], startIso: string, endIso: string): WorkerDayDeep[] {
  const byDate = new Map(perDay.map((d) => [d.date, d]));
  const out: WorkerDayDeep[] = [];
  const start = new Date(`${startIso}T00:00:00Z`);
  const end = new Date(`${endIso}T00:00:00Z`);
  for (let t = start.getTime(); t <= end.getTime(); t += 24 * 60 * 60 * 1000) {
    const date = new Date(t).toISOString().slice(0, 10);
    out.push(
      byDate.get(date) ?? { date, requests: 0, errors: 0, subrequests: 0, cpuP50: 0, cpuP99: 0 },
    );
  }
  return out;
}

/** Deep per-day + outcome analytics for a Worker script over the last `days` days. */
export async function getWorkerAnalyticsDeep(
  env: RuntimeEnv,
  scriptName: string,
  days = 28,
): Promise<WorkerAnalyticsDeepResult> {
  const cf = await resolveCloudflareAuth(env);
  if (!cf.token) {
    return {
      ok: false,
      needsToken: true,
      error: 'Cloudflare is not connected — add a token in Settings → Connections (/settings).',
    };
  }

  const end = new Date();
  const start = new Date(end.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
  const dateGeq = isoDate(start);
  const dateLeq = isoDate(end);

  let res: Response;
  try {
    res = await fetch(GRAPHQL_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cf.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        query: DEEP_QUERY,
        variables: { accountTag: cf.accountId, scriptName, dateGeq, dateLeq },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, error: `Cloudflare GraphQL API is not reachable: ${(err as Error).message}` };
  }

  if (res.status === 401 || res.status === 403) {
    return { ok: false, needsScope: true, error: ANALYTICS_SCOPE_ERROR };
  }

  const body = (await res.json().catch(() => null)) as {
    data?: {
      viewer?: {
        accounts?: Array<{
          perDay?: Array<{
            dimensions?: { date?: string };
            sum?: { requests?: number; errors?: number; subrequests?: number };
            quantiles?: { cpuTimeP50?: number; cpuTimeP99?: number };
          }>;
          byStatus?: Array<{
            dimensions?: { status?: string };
            sum?: { requests?: number };
          }>;
        }>;
      };
    };
    errors?: Array<{ message?: string }>;
  } | null;

  if (!body) {
    return { ok: false, error: `Cloudflare GraphQL returned a non-JSON body (HTTP ${res.status}).` };
  }
  if (body.errors && body.errors.length > 0) {
    const msg = body.errors.map((e) => e.message ?? '').join('; ');
    if (isAuthzError(msg)) {
      return { ok: false, needsScope: true, error: ANALYTICS_SCOPE_ERROR };
    }
    return { ok: false, error: `Cloudflare analytics query failed: ${msg || 'unknown GraphQL error'}` };
  }

  const account = body.data?.viewer?.accounts?.[0];
  const sparse: WorkerDayDeep[] = (account?.perDay ?? [])
    .map((r) => ({
      date: r.dimensions?.date ?? '',
      requests: r.sum?.requests ?? 0,
      errors: r.sum?.errors ?? 0,
      subrequests: r.sum?.subrequests ?? 0,
      cpuP50: r.quantiles?.cpuTimeP50 ?? 0,
      cpuP99: r.quantiles?.cpuTimeP99 ?? 0,
    }))
    .filter((r) => r.date !== '')
    .sort((a, b) => a.date.localeCompare(b.date));
  const perDay = fillDays(sparse, dateGeq, dateLeq);

  const byStatus: WorkerOutcome[] = (account?.byStatus ?? [])
    .map((r) => ({ status: r.dimensions?.status ?? 'unknown', requests: r.sum?.requests ?? 0 }))
    .filter((r) => r.requests > 0)
    .sort((a, b) => b.requests - a.requests);

  return {
    ok: true,
    days,
    totalRequests: sparse.reduce((n, d) => n + d.requests, 0),
    totalErrors: sparse.reduce((n, d) => n + d.errors, 0),
    totalSubrequests: sparse.reduce((n, d) => n + d.subrequests, 0),
    perDay,
    byStatus,
  };
}

// ---------------------------------------------------------------------------
// Zone HTTP analytics (top paths + HTTP status classes) — needs ZONE
// Analytics:Read, which the current token may not have. The result is
// structured so the screen can show the EXACT denial.
// ---------------------------------------------------------------------------

export interface ZonePathRow {
  path: string;
  requests: number;
}

export interface ZoneStatusRow {
  status: number;
  requests: number;
}

export type ZoneHttpAnalyticsResult =
  | { ok: true; zoneTag: string; topPaths: ZonePathRow[]; byStatus: ZoneStatusRow[] }
  | { ok: false; needsToken?: boolean; needsScope?: boolean; error: string };

const ZONE_QUERY = `
query ZoneHttp($zoneTag: string!, $start: Time!, $end: Time!) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      topPaths: httpRequestsAdaptiveGroups(
        limit: 12
        filter: { datetime_geq: $start, datetime_leq: $end }
        orderBy: [count_DESC]
      ) {
        count
        dimensions { clientRequestPath }
      }
      byStatus: httpRequestsAdaptiveGroups(
        limit: 50
        filter: { datetime_geq: $start, datetime_leq: $end }
      ) {
        count
        dimensions { edgeResponseStatus }
      }
    }
  }
}`;

/** Resolve the Cloudflare zone id of a hostname's apex via the REST API. */
export async function resolveZoneId(
  env: RuntimeEnv,
  hostname: string,
): Promise<{ ok: true; zoneTag: string; zoneName: string } | { ok: false; error: string }> {
  const cf = await resolveCloudflareAuth(env);
  if (!cf.token) {
    return { ok: false, error: 'Cloudflare is not connected — add a token in Settings → Connections (/settings).' };
  }
  // Try the hostname, then walk up the labels (www.a.b → a.b).
  const labels = hostname.split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    const candidate = labels.slice(i).join('.');
    let res: Response;
    try {
      res = await fetch(
        `https://api.cloudflare.com/client/v4/zones?name=${encodeURIComponent(candidate)}`,
        {
          headers: { Authorization: `Bearer ${cf.token}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
    } catch (err) {
      return { ok: false, error: `Cloudflare API is not reachable: ${(err as Error).message}` };
    }
    const body = (await res.json().catch(() => null)) as {
      success?: boolean;
      result?: Array<{ id?: string; name?: string }>;
      errors?: Array<{ message?: string }>;
    } | null;
    if (!res.ok || !body?.success) {
      return { ok: false, error: `Zone lookup failed: ${body?.errors?.[0]?.message || `HTTP ${res.status}`}` };
    }
    const zone = body.result?.[0];
    if (zone?.id) return { ok: true, zoneTag: zone.id, zoneName: zone.name ?? candidate };
  }
  return { ok: false, error: `No Cloudflare zone found for ${hostname} on this account.` };
}

/** Top paths + HTTP status breakdown for a zone over the last `days` days. */
export async function getZoneHttpAnalytics(
  env: RuntimeEnv,
  zoneTag: string,
  days = 28,
): Promise<ZoneHttpAnalyticsResult> {
  const cf = await resolveCloudflareAuth(env);
  if (!cf.token) {
    return { ok: false, needsToken: true, error: 'Cloudflare is not connected — add a token in Settings → Connections (/settings).' };
  }

  const end = new Date();
  const start = new Date(end.getTime() - days * 24 * 60 * 60 * 1000);

  let res: Response;
  try {
    res = await fetch(GRAPHQL_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cf.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        query: ZONE_QUERY,
        variables: { zoneTag, start: start.toISOString(), end: end.toISOString() },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, error: `Cloudflare GraphQL API is not reachable: ${(err as Error).message}` };
  }

  const body = (await res.json().catch(() => null)) as {
    data?: {
      viewer?: {
        zones?: Array<{
          topPaths?: Array<{ count?: number; dimensions?: { clientRequestPath?: string } }>;
          byStatus?: Array<{ count?: number; dimensions?: { edgeResponseStatus?: number } }>;
        }>;
      };
    };
    errors?: Array<{ message?: string }>;
  } | null;

  if (!body) {
    return { ok: false, error: `Cloudflare GraphQL returned a non-JSON body (HTTP ${res.status}).` };
  }
  if (body.errors && body.errors.length > 0) {
    // Surface the EXACT GraphQL error (e.g. the missing
    // com.cloudflare.api.account.zone.analytics.read permission).
    const msg = body.errors.map((e) => e.message ?? '').join('; ');
    return { ok: false, needsScope: isAuthzError(msg), error: msg || 'unknown GraphQL error' };
  }

  const zone = body.data?.viewer?.zones?.[0];
  const topPaths: ZonePathRow[] = (zone?.topPaths ?? [])
    .map((r) => ({ path: r.dimensions?.clientRequestPath ?? '', requests: r.count ?? 0 }))
    .filter((r) => r.path !== '');
  const byStatus: ZoneStatusRow[] = (zone?.byStatus ?? [])
    .map((r) => ({ status: r.dimensions?.edgeResponseStatus ?? 0, requests: r.count ?? 0 }))
    .filter((r) => r.status > 0)
    .sort((a, b) => b.requests - a.requests);

  return { ok: true, zoneTag, topPaths, byStatus };
}

/** Group HTTP statuses into classes (2xx/3xx/4xx/5xx). Pure — for tests + UI. */
export function statusClasses(rows: ZoneStatusRow[]): Array<{ label: string; requests: number }> {
  const classes = new Map<string, number>();
  for (const r of rows) {
    const label = `${Math.floor(r.status / 100)}xx`;
    classes.set(label, (classes.get(label) ?? 0) + r.requests);
  }
  return [...classes.entries()]
    .map(([label, requests]) => ({ label, requests }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
