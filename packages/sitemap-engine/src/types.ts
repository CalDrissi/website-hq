/**
 * Public type surface for the Website HQ sitemap engine.
 *
 * The engine crawls an Astro site's file-based routes (`src/pages`) and its
 * content collections (`src/content`) and emits a normalized tree whose nodes
 * are pages (`path` / `title` / `children`). Everything the HQ sitemap diagram
 * and page-info panel render is derived from a {@link SitemapTree}.
 */

/** What a node represents in the route tree. */
export type NodeKind =
  | "root" // the site root, path "/"
  | "group" // a path segment with children but no page file of its own
  | "page" // a concrete page backed by a file in src/pages
  | "collection" // a group whose children come from a content collection
  | "collection-entry" // a page produced by expanding a collection entry
  | "dynamic"; // an unexpanded dynamic route template, e.g. /tags/[tag]

/** Publication state shown on the HQ Pages table. */
export type PageStatus = "published" | "draft" | "unpublished-change";

/** SEO health shown as the dot indicator on the Pages table. */
export type SeoScore = "good" | "warn" | "error";

/** A localization variant of a page. */
export interface LanguageVariant {
  /** Upper-case locale code, e.g. "EN", "FR". */
  code: string;
  /** Whether this locale is published/enabled for the page. */
  enabled: boolean;
}

/**
 * Optional, best-effort metadata attached to a node. Fields are only populated
 * when the source makes them available (YAML frontmatter on markdown entries,
 * or simple literal consts in an `.astro` frontmatter script). Anything the
 * engine cannot read from source is left `undefined` — it is never guessed;
 * richer status/editor/SEO data is expected to come from HQ's D1 layer later.
 */
export interface PageMeta {
  status?: PageStatus;
  draft?: boolean;
  languages?: LanguageVariant[];
  /** Last editor / author display name. */
  editor?: string;
  /** ISO date string of the last update, as written in source. */
  updatedAt?: string;
  description?: string;
  seo?: { score: SeoScore; label?: string };
  /** Explicit ordering hint; lower sorts first among siblings. */
  order?: number;
}

/** Where a node came from, for traceability back to source. */
export interface NodeSource {
  type: "page-file" | "collection-entry" | "synthetic";
  /** Path to the source file, relative to the site root. */
  file?: string;
  /** Owning content collection name, when applicable. */
  collection?: string;
  /** The dynamic route template that produced this node, e.g. "/blog/[...slug]". */
  routeTemplate?: string;
}

/** A single node in the normalized sitemap tree. */
export interface SitemapNode {
  /** Stable id derived from the route path (root => "root"). */
  id: string;
  /** Normalized route path, e.g. "/", "/pricing", "/blog/getting-started". */
  path: string;
  /** Human-readable title. */
  title: string;
  kind: NodeKind;
  source?: NodeSource;
  meta?: PageMeta;
  /** Child nodes, pre-sorted for deterministic rendering. */
  children: SitemapNode[];
}

/** Aggregate counts for the whole tree. */
export interface SitemapStats {
  /** Concrete, reachable pages (page + collection-entry nodes). */
  pages: number;
  /** Number of content collections discovered. */
  collections: number;
  /** Number of collection entries discovered (including drafts). */
  entries: number;
  /** Unexpanded dynamic route templates. */
  dynamicRoutes: number;
  /** Deepest node depth below root (root = 0). */
  maxDepth: number;
}

/** A non-fatal issue encountered while crawling. */
export interface SitemapWarning {
  code:
    | "unmapped-collection"
    | "empty-collection"
    | "duplicate-route"
    | "unreadable-file";
  message: string;
  file?: string;
  collection?: string;
}

/** The full engine output. */
export interface SitemapTree {
  /** ISO timestamp supplied via {@link BuildOptions.now}; `null` when not provided (keeps output deterministic). */
  generatedAt: string | null;
  site: {
    /** Absolute path of the crawled Astro project. */
    root: string;
    name?: string;
    baseUrl?: string;
  };
  /** The root node (path "/"). */
  node: SitemapNode;
  stats: SitemapStats;
  warnings: SitemapWarning[];
}

/** Options for {@link buildSitemap}. */
export interface BuildOptions {
  /** Absolute or cwd-relative path to the Astro project root. */
  siteRoot: string;
  /** Pages directory relative to siteRoot. Default: "src/pages". */
  pagesDir?: string;
  /** Content directory relative to siteRoot. Default: "src/content". */
  contentDir?: string;
  /** Display name for the site. */
  siteName?: string;
  /** Public base URL, recorded on the output for the consumer's convenience. */
  baseUrl?: string;
  /**
   * Timestamp to stamp onto the output. Omit for deterministic output
   * (`generatedAt: null`); pass `new Date().toISOString()` at the call site
   * when a real timestamp is wanted.
   */
  now?: string | null;
  /** Include entries/pages marked `draft: true`. Default: true. */
  includeDrafts?: boolean;
}
