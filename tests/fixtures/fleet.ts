// Typed accessors over the shared fixture. `fleet.json` is the single source of
// truth — the stub (`stub/server.mjs`) reads the same file, so the rendered UI and
// the test expectations can never drift.
import fleetData from './fleet.json' with { type: 'json' }

export type SiteStatus = 'green' | 'amber' | 'red'

export interface SitemapNode {
  id: string
  label: string
  path: string
  children?: SitemapNode[]
}

export interface Site {
  id: string
  name: string
  url: string
  status: SiteStatus
  sitemap: SitemapNode
}

export const FLEET = (fleetData as { sites: Site[] }).sites

export const siteById = (id: string): Site | undefined => FLEET.find((s) => s.id === id)

/** Flatten a sitemap tree into a list (depth-first) — handy for asserting node counts. */
export function flattenSitemap(node: SitemapNode): SitemapNode[] {
  return [node, ...(node.children ?? []).flatMap(flattenSitemap)]
}
