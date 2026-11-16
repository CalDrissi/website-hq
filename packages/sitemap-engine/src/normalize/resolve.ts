/**
 * Turns the raw crawl output (static routes, dynamic route templates, content
 * collections) into a flat list of concrete, reachable pages ready for tree
 * assembly. Collection entries are expanded against the dynamic route that
 * renders them; dynamic routes with no collection become placeholder nodes.
 */

import type { NodeKind, NodeSource, PageMeta, SitemapWarning } from "../types.ts";
import type { RouteRecord } from "../crawl/routes.ts";
import type { Collection } from "../crawl/collections.ts";
import {
  isDynamicSegment,
  joinPath,
  normalizePath,
  segmentsOf,
} from "../util/path.ts";

export interface ResolvedPage {
  path: string;
  title: string;
  kind: NodeKind;
  source?: NodeSource;
  meta?: PageMeta;
}

export interface ResolveResult {
  pages: ResolvedPage[];
  /** route-base-path -> collection name, for marking collection group nodes. */
  collectionBases: Map<string, string>;
  warnings: SitemapWarning[];
}

/** The leading static segments of a route, up to its first dynamic segment. */
function staticPrefix(routePath: string): string[] {
  const segs = segmentsOf(routePath);
  const out: string[] = [];
  for (const s of segs) {
    if (isDynamicSegment(s)) break;
    out.push(s);
  }
  return out;
}

/**
 * A dynamic route `r` renders collection `c` when `r`'s static prefix is
 * exactly `[c]` and every segment after it is dynamic — i.e. `/c/[slug]` or
 * `/c/[...slug]`. This is the on-disk convention Astro sites use to page a
 * collection.
 */
function routeRendersCollection(route: RouteRecord, collectionName: string): boolean {
  if (!route.isDynamic) return false;
  const prefix = staticPrefix(route.routePath);
  if (prefix.length !== 1 || prefix[0] !== collectionName) return false;
  const segs = segmentsOf(route.routePath);
  return segs.slice(1).every(isDynamicSegment);
}

export function resolveRoutes(
  routes: RouteRecord[],
  collections: Collection[],
  options: { includeDrafts: boolean },
): ResolveResult {
  const pages: ResolvedPage[] = [];
  const warnings: SitemapWarning[] = [];
  const collectionBases = new Map<string, string>();

  // Match each collection to the dynamic route that renders it.
  const routeForCollection = new Map<string, RouteRecord>();
  const consumedDynamicRoutes = new Set<string>();
  for (const collection of collections) {
    const match = routes.find((r) => routeRendersCollection(r, collection.name));
    if (match) {
      routeForCollection.set(collection.name, match);
      consumedDynamicRoutes.add(match.routePath);
      collectionBases.set(normalizePath("/" + collection.name), collection.name);
    } else if (collection.entries.length > 0) {
      warnings.push({
        code: "unmapped-collection",
        message: `Collection "${collection.name}" has no dynamic route (expected src/pages/${collection.name}/[...].astro); its entries are not reachable and were omitted.`,
        collection: collection.name,
      });
    }
  }

  // Static routes map 1:1 to concrete pages.
  for (const route of routes) {
    if (route.isDynamic) continue;
    const page: ResolvedPage = {
      path: route.routePath,
      title: route.title,
      kind: "page",
      source: { type: "page-file", file: route.file },
    };
    if (route.meta) page.meta = route.meta;
    pages.push(page);
  }

  // Expand each mapped collection's entries against its route's base path.
  for (const collection of collections) {
    const route = routeForCollection.get(collection.name);
    if (!route) continue;
    const base = normalizePath("/" + staticPrefix(route.routePath).join("/"));
    for (const entry of collection.entries) {
      if (entry.draft && !options.includeDrafts) continue;
      const page: ResolvedPage = {
        path: joinPath(base, entry.slug),
        title: entry.title,
        kind: "collection-entry",
        source: {
          type: "collection-entry",
          file: entry.file,
          collection: collection.name,
          routeTemplate: route.routePath,
        },
      };
      if (entry.meta) page.meta = entry.meta;
      pages.push(page);
    }
  }

  // Dynamic routes that no collection consumed become placeholder nodes so the
  // diagram can still show that a parameterized route exists.
  for (const route of routes) {
    if (!route.isDynamic) continue;
    if (consumedDynamicRoutes.has(route.routePath)) continue;
    pages.push({
      path: route.routePath,
      title: route.title,
      kind: "dynamic",
      source: { type: "page-file", file: route.file },
    });
  }

  return { pages, collectionBases, warnings };
}
