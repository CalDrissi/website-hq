// Website HQ — fleet-page deploy-status freshness.
//
// Stored Cloudflare status snapshots go stale. On fleet render, any snapshot
// older than 10 minutes (or never fetched) is re-fetched LIVE — bounded so the
// page stays fast: at most the 5 stalest sites, 3s budget per check, all in
// parallel, then ONE KV write (setCloudflareStatuses) so writes can't race.
// Fetches that miss the 3s budget are skipped this render (their snapshot
// stays as-is and is retried next time).

import type { RuntimeEnv } from './env';
import { listSites, setCloudflareStatuses, type StoredSite } from './store';
import { resolveCloudflareAuth } from './connections';
import { connectCloudflareProject } from '../cloudflare/project';

export const STATUS_STALE_AFTER_MS = 10 * 60 * 1000; // 10 min
export const STATUS_REFRESH_MAX_SITES = 5;
export const STATUS_REFRESH_TIMEOUT_MS = 3_000;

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
 * Refresh stale Cloudflare status snapshots during fleet render. Returns the
 * number of snapshots updated. Silently no-ops when no CF token is resolvable
 * (the cards then honestly show the stored snapshot + its age).
 */
export async function refreshStaleStatuses(env: RuntimeEnv): Promise<number> {
  const sites = await listSites(env.DATA);
  const stale = pickStalest(sites);
  if (stale.length === 0) return 0;

  const cf = await resolveCloudflareAuth(env);
  if (!cf.token) return 0;

  const results = await Promise.all(
    stale.map(async (site) => {
      const name = site.cloudflare!.name;
      try {
        const result = await Promise.race([
          connectCloudflareProject(name, cf.accountId, cf.token!),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), STATUS_REFRESH_TIMEOUT_MS)),
        ]);
        if (result && result.ok) {
          return { slug: site.slug, status: result.project.status, fetchedAt: new Date().toISOString() };
        }
      } catch {
        /* per-site refresh is best-effort */
      }
      return null;
    }),
  );

  const updates = results.filter((r): r is NonNullable<typeof r> => r !== null);
  await setCloudflareStatuses(env.DATA, updates);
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
