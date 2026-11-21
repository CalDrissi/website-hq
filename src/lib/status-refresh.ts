// Website HQ — fleet-page deploy-status freshness.
//
// Stored Cloudflare status snapshots go stale. On fleet render, any snapshot
// older than 10 minutes (or never fetched) is re-fetched LIVE — bounded so the
// page stays fast: at most the 5 stalest sites, 3s budget per check, all in
// parallel, then ONE KV write (setCloudflareStatuses) so writes can't race.
// Fetches that miss the 3s budget are skipped this render (their snapshot
// stays as-is and is retried next time).

import type { RuntimeEnv } from './env';
import {
  listSites,
  setCloudflareStatuses,
  type CloudflareSnapshotUpdate,
  type StoredSite,
} from './store';
import { resolveCloudflareAuth } from './connections';
import { connectCloudflareProject } from '../cloudflare/project';
import { getWorkerAnalytics } from './analytics';
import { addNotification, isFailureTransition } from './notifications';
import { maybeSendAlertEmail } from './notify-email';

export const STATUS_STALE_AFTER_MS = 10 * 60 * 1000; // 10 min
export const STATUS_REFRESH_MAX_SITES = 5;
export const STATUS_REFRESH_TIMEOUT_MS = 3_000;
/** Analytics (GraphQL) gets a slightly larger budget than the status check. */
export const ANALYTICS_REFRESH_TIMEOUT_MS = 4_000;
/** Days the visits/day average is computed over. */
export const ANALYTICS_DAYS = 7;

/** True when a site's stored CF status is missing a timestamp or older than 10 min. */
export function isStatusStale(site: StoredSite, now: number = Date.now()): boolean {
  if (!site.cloudflare) return false;
  const t = site.cloudflare.fetchedAt ? Date.parse(site.cloudflare.fetchedAt) : NaN;
  if (Number.isNaN(t)) return true;
  return now - t > STATUS_STALE_AFTER_MS;
}

/** Pick the up-to-N stalest refresh candidates (missing fetchedAt = stalest). */
export function pickStalest(
  sites: StoredSite[],
  now: number = Date.now(),
  max: number = STATUS_REFRESH_MAX_SITES,
): StoredSite[] {
  return sites
    .filter((s) => isStatusStale(s, now))
    .sort((a, b) => {
      const ta = a.cloudflare?.fetchedAt ? Date.parse(a.cloudflare.fetchedAt) : 0;
      const tb = b.cloudflare?.fetchedAt ? Date.parse(b.cloudflare.fetchedAt) : 0;
      return ta - tb; // oldest (or never) first
    })
    .slice(0, max);
}

/**
 * Map a failed analytics result onto a SHORT honest note for the fleet card.
 * Exported for tests.
 */
export function analyticsNoteFor(result: {
  needsToken?: boolean;
  needsScope?: boolean;
}): string {
  if (result.needsToken) return 'analytics: no CF token';
  if (result.needsScope) return 'analytics: token lacks Analytics:Read';
  return 'analytics unavailable';
}

/**
 * Refresh stale Cloudflare status snapshots during fleet render. Returns the
 * number of snapshots updated. Silently no-ops when no CF token is resolvable
 * (the cards then honestly show the stored snapshot + its age).
 *
 * Alongside the status, each refresh also caches (same staleness rules, one
 * KV write):
 *  - the latest deploy timestamp (from the same CF project lookup), and
 *  - visits/day for Worker sites (CF GraphQL analytics, avg over 7 days) —
 *    or an honest note when analytics is unavailable. A fetch that misses its
 *    time budget leaves the stored values untouched (retried next render).
 */
export async function refreshStaleStatuses(env: RuntimeEnv): Promise<number> {
  const sites = await listSites(env.DATA);
  const stale = pickStalest(sites);
  if (stale.length === 0) return 0;

  const cf = await resolveCloudflareAuth(env);
  if (!cf.token) return 0;

  const results = await Promise.all(
    stale.map(async (site): Promise<CloudflareSnapshotUpdate | null> => {
      const conn = site.cloudflare!;
      try {
        const [statusResult, analyticsResult] = await Promise.all([
          Promise.race([
            connectCloudflareProject(conn.name, cf.accountId, cf.token!),
            new Promise<null>((resolve) =>
              setTimeout(() => resolve(null), STATUS_REFRESH_TIMEOUT_MS),
            ),
          ]),
          conn.kind === 'worker'
            ? Promise.race([
                getWorkerAnalytics(env, conn.name, ANALYTICS_DAYS),
                new Promise<null>((resolve) =>
                  setTimeout(() => resolve(null), ANALYTICS_REFRESH_TIMEOUT_MS),
                ),
              ]).catch(() => null)
            : Promise.resolve(null),
        ]);

        if (!statusResult || !statusResult.ok) return null;

        // Analytics outcome → cached number, honest note, or untouched (timeout).
        let analytics: CloudflareSnapshotUpdate['analytics'];
        if (conn.kind !== 'worker') {
          analytics = { note: 'analytics not wired for Pages' };
        } else if (analyticsResult) {
          analytics = analyticsResult.ok
            ? {
                visitsPerDay: Math.round(
                  analyticsResult.totalRequests / Math.max(1, analyticsResult.days),
                ),
              }
            : { note: analyticsNoteFor(analyticsResult) };
        }

        return {
          slug: site.slug,
          status: statusResult.project.status,
          fetchedAt: new Date().toISOString(),
          lastDeployAt: statusResult.project.latestDeployAt,
          analytics,
        };
      } catch {
        /* per-site refresh is best-effort */
      }
      return null;
    }),
  );

  const updates = results.filter((r): r is NonNullable<typeof r> => r !== null);
  await setCloudflareStatuses(env.DATA, updates);

  // Real-event hook: a snapshot that TRANSITIONED into failure raises an in-app
  // notification + (opt-in) email alert. Repeated failure snapshots don't
  // re-notify; hook failures never break the refresh.
  for (const u of updates) {
    const site = sites.find((s) => s.slug === u.slug);
    if (!site || !isFailureTransition(site.cloudflare?.status, u.status)) continue;
    try {
      await addNotification(env.DATA, {
        type: 'deploy-failed',
        siteSlug: u.slug,
        message: `Deploy failed for ${site.name}: Cloudflare reports "${u.status}" (was "${site.cloudflare?.status ?? 'unknown'}").`,
      });
      await maybeSendAlertEmail(
        env,
        `Deploy failed — ${site.name}`,
        `Cloudflare reports deploy status "${u.status}" for ${site.name} (${u.slug}).\n\n` +
          `Previous status: ${site.cloudflare?.status ?? 'unknown'}\n` +
          `Checked at: ${u.fetchedAt}\n\nView it in Website HQ → /sites/${u.slug}/deploys`,
      );
    } catch {
      /* best-effort */
    }
  }

  return updates.length;
}

/** "checked 3m ago" / "checked 2h ago" label for a fetchedAt timestamp. */
export function checkedAgoLabel(fetchedAt: string | undefined, now: number = Date.now()): string {
  if (!fetchedAt) return 'not checked yet';
  const t = Date.parse(fetchedAt);
  if (Number.isNaN(t)) return 'not checked yet';
  const mins = Math.max(0, Math.floor((now - t) / 60_000));
  if (mins < 1) return 'checked just now';
  if (mins < 60) return `checked ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `checked ${hours}h ago`;
  return `checked ${Math.floor(hours / 24)}d ago`;
}
