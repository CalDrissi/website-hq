/**
 * @website-hq/sitemap-engine
 *
 * Crawl an Astro site's file-based routes and content collections and emit a
 * normalized sitemap tree (nodes = pages with path/title/children) for the
 * Website HQ sitemap diagram and page-info panel to render.
 */

export { buildSitemap } from "./build.ts";

export type {
  BuildOptions,
  LanguageVariant,
  NodeKind,
  NodeSource,
  PageMeta,
  PageStatus,
  SeoScore,
  SitemapNode,
  SitemapStats,
  SitemapTree,
  SitemapWarning,
} from "./types.ts";

// Lower-level building blocks, exported for consumers that want to compose
// their own pipeline (e.g. crawl once, re-normalize with different options).
export { crawlRoutes } from "./crawl/routes.ts";
export type { RouteRecord, RouteCrawlResult } from "./crawl/routes.ts";
export { crawlCollections } from "./crawl/collections.ts";
export type {
  Collection,
  CollectionEntry,
  CollectionCrawlResult,
} from "./crawl/collections.ts";
export { resolveRoutes } from "./normalize/resolve.ts";
export type { ResolvedPage, ResolveResult } from "./normalize/resolve.ts";
export { assembleTree, computeStats } from "./normalize/tree.ts";
