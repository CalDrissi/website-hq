/**
 * Sitemap JSON contract — the shape the `sitemap-engine` agent must emit.
 *
 * NOTE: sitemap-engine has not published its contract yet (bare scaffold at the
 * time of writing). This file is the agreed stub. If sitemap-engine needs a
 * different shape, coordinate the change through the orchestrator rather than
 * forking two contracts.
 */

export type PageStatus = 'published' | 'draft' | 'unpublished-change';

/** SEO health, mirroring the dot (green/amber/red) used in the pages mockup. */
export type SeoScore = 'good' | 'warn' | 'poor';

export interface SitemapPage {
  /** Stable id, unique within a sitemap. */
  id: string;
  /** Human title, e.g. "Pricing". */
  title: string;
  /** Route/slug, e.g. "/pricing" ("/" for home). */
  path: string;
  status: PageStatus;
  /** Uppercase locale codes, e.g. ["EN","FR","DE","NL"]. */
  languages: string[];
  /** id of the parent page; null/absent = a root (e.g. home). */
  parentId?: string | null;

  /**
   * Repo-relative path of the file this page/entry came from (e.g.
   * "src/pages/pricing.astro" or "content/blog/post.md"). null/absent for
   * synthetic group nodes that only exist to connect the tree.
   */
  sourceFile?: string | null;
  /** What produced this node: a page file, a content-collection entry, or a synthetic group. */
  kind?: 'page' | 'entry' | 'group';
  /** For kind "entry": the content collection it belongs to (e.g. "blog"). */
  collection?: string;

  // Optional metadata surfaced in the page-info panel.
  lastEditedBy?: string;
  /** ISO 8601 timestamp. */
  lastEditedAt?: string;
  seoScore?: SeoScore;
  wordCount?: number;
  metaTitle?: string;
  metaDescription?: string;
}

export interface Sitemap {
  siteId: string;
  siteName: string;
  /** ISO 8601 timestamp of when the engine generated this snapshot. */
  generatedAt: string;
  /** Flat list; tree structure is derived from `parentId`. */
  pages: SitemapPage[];
}

/** Direction the tree grows. TB = top→bottom (default), LR = left→right. */
export type LayoutDirection = 'TB' | 'LR';
