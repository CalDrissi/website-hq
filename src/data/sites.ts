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
}

/** Per-site dashboard route for a given slug. */
export function siteHref(site: Site): string {
  return `/sites/${site.slug}`;
}

// --- STUB roster (mirrors the HQ fleet mockup) --------------------------------
export const sites: Site[] = [
  {
    slug: 'streamnova',
    name: 'StreamNova',
    url: 'streamnova.tv',
    status: 'down',
    issue: 'Down',
    lastDeploy: '5d ago',
    lastDeployStale: true,
    visitsPerDay: '860/day',
  },
  {
    slug: '5kiptv',
    name: '5K IPTV',
    url: '5kiptv.com',
    status: 'warning',
    issue: 'Deploy failed',
    lastDeploy: 'Today',
    visitsPerDay: '2.4k/day',
  },
  {
    slug: 'vibesiptv',
    name: 'Vibes IPTV',
    url: 'vibesiptv.com',
    status: 'warning',
    issue: 'Domain 9d',
    lastDeploy: '2d ago',
    visitsPerDay: '1.1k/day',
  },
  {
    slug: 'primestream-uk',
    name: 'Prime Stream UK',
    url: 'primestream.co.uk',
    status: 'healthy',
    lastDeploy: '1d ago',
    visitsPerDay: '1.8k/day',
  },
  {
    slug: 'nordictvbox',
    name: 'Nordic TV Box',
    url: 'nordictvbox.se',
    status: 'healthy',
    lastDeploy: '9d ago',
    visitsPerDay: '540/day',
  },
  {
    slug: 'iptvcanada-pro',
    name: 'IPTV Canada Pro',
    url: 'iptvcanada.pro',
    status: 'healthy',
    lastDeploy: '4d ago',
    visitsPerDay: '970/day',
  },
  {
    slug: 'goldenchannels',
    name: 'Golden Channels',
    url: 'goldenchannels.fr',
    status: 'healthy',
    lastDeploy: '45d ago',
    lastDeployStale: true,
    visitsPerDay: '310/day',
  },
  {
    slug: 'aquastream-de',
    name: 'Aqua Stream DE',
    url: 'aquastream.de',
    status: 'healthy',
    lastDeploy: '3d ago',
    visitsPerDay: '720/day',
  },
];
