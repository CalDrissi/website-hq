/** Top-level orchestration: crawl -> resolve -> assemble -> stats. */

import { resolve as resolvePath } from "node:path";
import type { BuildOptions, SitemapTree, SitemapWarning } from "./types.ts";
import { crawlRoutes } from "./crawl/routes.ts";
import { crawlCollections } from "./crawl/collections.ts";
import { resolveRoutes } from "./normalize/resolve.ts";
import { assembleTree, computeStats } from "./normalize/tree.ts";

const DEFAULT_PAGES_DIR = "src/pages";
const DEFAULT_CONTENT_DIR = "src/content";

/**
 * Crawls an Astro project's routes and content collections and returns a
 * normalized {@link SitemapTree}. Pure read-only filesystem access; the result
 * is deterministic for a given source tree (pass {@link BuildOptions.now} to
 * stamp a timestamp).
 */
export async function buildSitemap(options: BuildOptions): Promise<SitemapTree> {
  const siteRoot = resolvePath(options.siteRoot);
  const pagesDir = options.pagesDir ?? DEFAULT_PAGES_DIR;
  const contentDir = options.contentDir ?? DEFAULT_CONTENT_DIR;
  const includeDrafts = options.includeDrafts ?? true;

  const [routeResult, collectionResult] = await Promise.all([
    crawlRoutes(siteRoot, pagesDir),
    crawlCollections(siteRoot, contentDir),
  ]);

  const resolved = resolveRoutes(routeResult.routes, collectionResult.collections, {
    includeDrafts,
  });

  const rootTitle = options.siteName ?? "Home";
  const node = assembleTree(resolved.pages, {
    rootTitle,
    collectionBases: resolved.collectionBases,
  });

  const entryCount = collectionResult.collections.reduce(
    (sum, c) => sum + c.entries.length,
    0,
  );
  const stats = computeStats(node, {
    collections: collectionResult.collections.length,
    entries: entryCount,
  });

  const warnings: SitemapWarning[] = [
    ...routeResult.warnings,
    ...collectionResult.warnings,
    ...resolved.warnings,
  ];

  const site: SitemapTree["site"] = { root: siteRoot };
  if (options.siteName) site.name = options.siteName;
  if (options.baseUrl) site.baseUrl = options.baseUrl;

  return {
    generatedAt: options.now ?? null,
    site,
    node,
    stats,
    warnings,
  };
}
