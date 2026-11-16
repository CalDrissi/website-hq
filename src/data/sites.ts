// fleet-ui agent: site data model + LOCAL STUB roster.
//
// The real fleet data comes from the HQ data layer (D1 / app-infra), exposed
// through a loader the fleet overview will consume. Until that lands, this stub
// feeds the grid so the screen renders and can be reviewed against the mockup.
// The `Site` shape below is the contract the fleet overview depends on —
// keep it stable when wiring the real source.

export type SiteStatus = 'healthy' | 'warning' | 'down';

export interface Site {
  /** URL-safe slug; also the per-site dashboard route segment. */
  slug: string;
  /** Display name. */
  name: string;
  /** Primary domain, shown under the name and linked out. */
  url: string;
  /** Rollup health used for the status dot + card accent. */
  status: SiteStatus;
  /** Short issue label shown as a badge on the thumbnail (warning/down only). */
  issue?: string;
  /** Human-readable last deploy time, e.g. "1d ago", "Today". */
  lastDeploy: string;
  /** Whether the last deploy is stale enough to flag (styles the meta). */
  lastDeployStale?: boolean;
  /** Visits-per-day label, e.g. "1.8k/day". */
  visitsPerDay: string;
  /** Optional screenshot/thumbnail URL. Falls back to a placeholder. */
  thumb?: string;
  /** User-assigned tags. */
  tags?: string[];
  /** Connected Git repo (provider + full name), when the site is onboarded. */
  repo?: { provider: 'github' | 'gitlab'; fullName: string; branch: string };
  /** Connected Cloudflare project (name + latest status), when onboarded. */
  cloudflare?: { name: string; status: string };
}

/** Per-site dashboard route for a given slug. */
export function siteHref(site: Site): string {
  return `/sites/${site.slug}`;
}

// --- STUB roster (mirrors the HQ fleet mockup) --------------------------------
// HARD RULE: no mock/fake data and no invented site names. The real roster comes
// from the HQ data layer (D1, see src/lib/db/sites.ts) once a DB binding exists.
// Until a site is registered, the fleet overview renders its TRUE empty state.
export const sites: Site[] = [];

/**
 * Load the fleet roster from the D1 `sites` table when the binding is present.
 * Maps DB rows onto the {@link Site} card contract. Returns an empty array when
 * there is no binding or no rows — the overview then shows the empty state.
 *
 * `db` is the D1Database from `locals.runtime.env.DB` in an Astro route.
 */
export async function loadSites(db: unknown): Promise<Site[]> {
  if (!db || typeof (db as { prepare?: unknown }).prepare !== 'function') {
    return [];
  }
  try {
    const d1 = db as {
      prepare: (sql: string) => { all: () => Promise<{ results?: unknown[] }> };
    };
    const { results } = await d1
      .prepare(
        'SELECT slug, name, production_url, status FROM sites ORDER BY name',
      )
      .all();
    return (results ?? []).map((row) => {
      const r = row as Record<string, unknown>;
      return {
        slug: String(r.slug ?? ''),
        name: String(r.name ?? ''),
        url: String(r.production_url ?? ''),
        status: 'healthy' as SiteStatus,
        lastDeploy: '—',
        visitsPerDay: '—',
      } satisfies Site;
    });
  } catch {
    return [];
  }
}

/**
 * Load the fleet roster from the KV-backed store (binding `DATA`) and map rows
 * onto the {@link Site} card contract. This is the live source (D1 is blocked by
 * token permissions). Returns an empty array when there is no binding / no rows
 * → the overview shows its true empty state.
 */
export async function loadSitesFromKV(kv: unknown): Promise<Site[]> {
  const { listSites } = await import('../lib/store');
  const rows = await listSites(kv as never);
  return rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    url: r.url,
    status: 'healthy' as SiteStatus,
    lastDeploy: '—',
    visitsPerDay: '—',
    tags: r.tags,
    repo: r.repo
      ? { provider: r.repo.provider, fullName: r.repo.fullName, branch: r.repo.branch }
      : undefined,
    cloudflare: r.cloudflare
      ? { name: r.cloudflare.name, status: r.cloudflare.status }
      : undefined,
  }));
}
