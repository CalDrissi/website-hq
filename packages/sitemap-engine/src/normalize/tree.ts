/** Assembles resolved pages into the normalized sitemap tree. */

import type { NodeKind, SitemapNode, SitemapStats } from "../types.ts";
import type { ResolvedPage } from "./resolve.ts";
import { humanize, pathToId, segmentsOf } from "../util/path.ts";

function cleanSegmentLabel(segment: string): string {
  return humanize(segment.replace(/[[\]]/g, "").replace(/^\.\.\./, ""));
}

function parentOf(path: string): string {
  const segs = segmentsOf(path);
  if (segs.length <= 1) return "/";
  return "/" + segs.slice(0, -1).join("/");
}

function newNode(path: string, kind: NodeKind, title: string): SitemapNode {
  return { id: pathToId(path), path, title, kind, children: [] };
}

/**
 * Builds the tree from a flat list of resolved pages. Intermediate path
 * segments with no page of their own become synthetic `group` nodes; paths
 * flagged as collection bases are marked `collection`.
 */
export function assembleTree(
  pages: ResolvedPage[],
  opts: { rootTitle: string; collectionBases: Map<string, string> },
): SitemapNode {
  const root = newNode("/", "root", opts.rootTitle);
  root.source = { type: "synthetic" };
  const index = new Map<string, SitemapNode>([["/", root]]);

  function ensure(path: string): SitemapNode {
    const existing = index.get(path);
    if (existing) return existing;
    const parent = ensure(parentOf(path));
    const segs = segmentsOf(path);
    const last = segs[segs.length - 1] ?? "";
    const node = newNode(path, "group", cleanSegmentLabel(last));
    node.source = { type: "synthetic" };
    parent.children.push(node);
    index.set(path, node);
    return node;
  }

  for (const page of pages) {
    if (page.path === "/") {
      // The home page fills in the root node in place.
      root.title = page.title || root.title;
      if (page.source) root.source = page.source;
      if (page.meta) root.meta = page.meta;
      continue;
    }
    const node = ensure(page.path);
    node.title = page.title;
    node.kind = page.kind;
    if (page.source) node.source = page.source;
    if (page.meta) node.meta = page.meta;
  }

  // Mark collection base nodes (they may have their own landing page or not).
  for (const [basePath, name] of opts.collectionBases) {
    const node = index.get(basePath);
    if (!node) continue;
    node.kind = "collection";
    node.source = { ...(node.source ?? { type: "synthetic" }), collection: name };
  }

  sortTree(root);
  return root;
}

/** Deterministic sibling ordering: explicit `meta.order`, then path. */
function sortTree(node: SitemapNode): void {
  node.children.sort((a, b) => {
    const oa = a.meta?.order ?? Number.POSITIVE_INFINITY;
    const ob = b.meta?.order ?? Number.POSITIVE_INFINITY;
    if (oa !== ob) return oa - ob;
    return a.path.localeCompare(b.path);
  });
  for (const child of node.children) sortTree(child);
}

/** Computes aggregate stats over the assembled tree. */
export function computeStats(
  root: SitemapNode,
  counts: { collections: number; entries: number },
): SitemapStats {
  let pages = 0;
  let dynamicRoutes = 0;
  let maxDepth = 0;

  function visit(node: SitemapNode, depth: number): void {
    if (depth > maxDepth) maxDepth = depth;
    const isHomePage =
      node.kind === "root" && node.source?.type === "page-file";
    if (
      node.kind === "page" ||
      node.kind === "collection" ||
      node.kind === "collection-entry" ||
      isHomePage
    ) {
      pages++;
    }
    if (node.kind === "dynamic") dynamicRoutes++;
    for (const child of node.children) visit(child, depth + 1);
  }
  visit(root, 0);

  return {
    pages,
    collections: counts.collections,
    entries: counts.entries,
    dynamicRoutes,
    maxDepth,
  };
}
