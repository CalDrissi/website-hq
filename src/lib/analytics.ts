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
