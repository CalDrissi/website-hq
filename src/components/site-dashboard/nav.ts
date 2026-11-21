// Per-site dashboard left-nav model. Owned by site-dashboard-ui.
// The icon strings are the inner markup of a 16x16 stroked SVG (see SiteSidebar.astro),
// mirroring the icon set in the site-dashboard mockup.

export type NavKey =
  | 'dashboard'
  | 'pages'
  | 'posts'
  | 'media'
  | 'analytics'
  | 'seo'
  | 'deploys'
  | 'settings';

export interface NavItem {
  key: NavKey;
  label: string;
  href: string;
  icon: string;
  /** Optional trailing count, e.g. "12". */
  count?: string;
  /** Optional attention badge, e.g. a failed-deploy counter. */
  badge?: { text: string; tone?: 'default' | 'red' };
}

export interface NavGroup {
  /** Section label; omit for the top (ungrouped) group. */
  label?: string;
  items: NavItem[];
}

const icons = {
  dashboard:
    '<rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/>',
  pages: '<path d="M4 2h6l3 3v9H4z"/><path d="M10 2v3h3"/>',
  posts: '<path d="M3 3h10M3 7h10M3 11h6"/>',
  media:
    '<rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="6" cy="7" r="1.3"/><path d="m3 12 3.5-3 2.5 2 2-1.5L13 12"/>',
  analytics: '<path d="M2 12l4-4 3 3 5-6"/><path d="M10 5h4v4"/>',
  seo: '<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/>',
  deploys: '<path d="M8 2v8m0 0 3-3m-3 3L5 7M3 12v2h10v-2"/>',
  settings:
    '<circle cx="8" cy="8" r="2"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"/>',
} as const;

/**
 * Build the per-site dashboard nav with REAL, scoped hrefs
 * (`/sites/<slug>/...`). Every link points at a route that actually exists —
 * never a bare `/pages` etc. that would hit the raw Astro 404.
 */
export function buildNav(slug: string): NavGroup[] {
  const base = `/sites/${slug}`;
  return [
    {
      items: [{ key: 'dashboard', label: 'Dashboard', href: base, icon: icons.dashboard }],
    },
    {
      label: 'Content',
      items: [
        { key: 'pages', label: 'Pages', href: `${base}/pages`, icon: icons.pages },
        { key: 'posts', label: 'Blog posts', href: `${base}/posts`, icon: icons.posts },
        { key: 'media', label: 'Media', href: `${base}/media`, icon: icons.media },
      ],
    },
    {
      label: 'Site',
      items: [
        { key: 'analytics', label: 'Analytics', href: `${base}/analytics`, icon: icons.analytics },
        { key: 'seo', label: 'SEO', href: `${base}/seo`, icon: icons.seo },
        { key: 'deploys', label: 'Deploys', href: `${base}/deploys`, icon: icons.deploys },
        { key: 'settings', label: 'Settings', href: `${base}/settings`, icon: icons.settings },
      ],
    },
  ];
}

/**
 * Default nav (unscoped) — retained for back-compat. Prefer {@link buildNav}
 * so links resolve to real per-site routes under `/sites/<slug>`.
 */
export const defaultNav: NavGroup[] = buildNav('');
