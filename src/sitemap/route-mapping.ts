/**
 * Pure path→route mapping, ported from `packages/sitemap-engine` so the
 * Cloudflare Worker can build a real sitemap from a Git provider's repo tree
 * (file path list) at request time. The engine itself crawls the local
 * filesystem (node:fs) and cannot run on Workers; everything here is pure
 * string work with no Node APIs.
 *
 * Source of the ported helpers: packages/sitemap-engine/src/util/path.ts and
 * the resolve/assemble logic in packages/sitemap-engine/src/normalize/*.
 * Output is the flat `Sitemap` contract the sitemap diagram island consumes
 * (src/sitemap/types.ts): pages with `parentId` links, tree derived client-side.
 */

import type { Sitemap, SitemapPage } from './types';

/** File extensions under src/pages that Astro turns into renderable pages. */
export const PAGE_EXTENSIONS = ['.astro', '.md', '.mdx', '.markdown', '.html'];

/** File extensions treated as content-collection entries. */
export const ENTRY_EXTENSIONS = ['.md', '.mdx', '.markdown'];

/** Returns the lower-cased extension including the dot, or "" if none. */
export function extOf(file: string): string {
  const base = file.slice(file.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot).toLowerCase();
}

/** Strips the final extension from a path segment or filename. */
export function stripExt(file: string): string {
  const ext = extOf(file);
  return ext ? file.slice(0, -ext.length) : file;
}

/** Splits a route path into non-empty segments ("/blog/x" => ["blog","x"]). */
export function segmentsOf(routePath: string): string[] {
  return routePath.split('/').filter((s) => s.length > 0);
}

/** True for an Astro dynamic segment such as "[slug]" or "[...slug]". */
export function isDynamicSegment(segment: string): boolean {
  return segment.startsWith('[') && segment.endsWith(']');
}

/**
 * Converts a file path relative to src/pages into its normalized route path.
 * Drops a trailing "index" segment and strips the page extension.
 */
export function fileToRoutePath(relFromPages: string): string {
  const withoutExt = stripExt(relFromPages.replace(/\\/g, '/'));
  const parts = withoutExt.split('/').filter((p) => p.length > 0);
  if (parts[parts.length - 1] === 'index') parts.pop();
  return '/' + parts.join('/');
}

/** Normalizes a route path: collapse slashes, drop trailing slash (except root). */
export function normalizePath(routePath: string): string {
  const segs = segmentsOf(routePath);
  return segs.length === 0 ? '/' : '/' + segs.join('/');
}

/** Joins a base route with a slug ("/blog" + "a/b" => "/blog/a/b"). */
export function joinPath(base: string, slug: string): string {
  return normalizePath(base + '/' + slug);
}

/** "free-trial" -> "Free trial" (sentence case, dashes/underscores to spaces). */
export function humanize(segment: string): string {
  const words = segment.replace(/[-_]+/g, ' ').trim();
  if (words.length === 0) return '';
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Stable id for a route path ("/" => "root", "/blog/a" => "blog__a"). */
export function pathToId(routePath: string): string {
  const segs = segmentsOf(routePath);
  if (segs.length === 0) return 'root';
  return segs
    .map((s) => s.replace(/[[\].]/g, '').replace(/[^a-zA-Z0-9]+/g, '-'))
    .join('__');
}

/** Astro ignores files and directories whose name starts with "_" or ".". */
function hasIgnoredSegment(relPath: string): boolean {
  return relPath
    .split('/')
    .some((seg) => seg.startsWith('_') || seg.startsWith('.'));
}

/** The leading static segments of a route, up to its first dynamic segment. */
function staticPrefix(routePath: string): string[] {
  const out: string[] = [];
  for (const s of segmentsOf(routePath)) {
    if (isDynamicSegment(s)) break;
    out.push(s);
  }
  return out;
}

/**
 * A dynamic route renders collection `name` when its static prefix is exactly
 * `[name]` and every segment after it is dynamic — i.e. `/name/[slug]` or
 * `/name/[...slug]` (the convention Astro sites use to page a collection).
 */
function routeRendersCollection(routePath: string, collectionName: string): boolean {
  const segs = segmentsOf(routePath);
  if (!segs.some(isDynamicSegment)) return false;
  const prefix = staticPrefix(routePath);
  if (prefix.length !== 1 || prefix[0] !== collectionName) return false;
  return segs.slice(1).every(isDynamicSegment);
}

/** Title for a route derived from its last path segment (no file contents). */
function titleForPath(routePath: string, rootTitle: string): string {
  const segs = segmentsOf(routePath);
  const last = segs[segs.length - 1];
  if (!last) return rootTitle || 'Home';
  if (last.startsWith('['))
    return humanize(last.replace(/[[\].]/g, '').replace(/^\.\.\./, ''));
  // Strip a leading ordering prefix ("01-accueil" -> "Accueil").
  return humanize(last.replace(/^\d+[-_]/, ''));
}

export interface BuildFromFileListOptions {
  /** Site slug — becomes `siteId`. */
  siteId: string;
  /** Display name — becomes `siteName` + the root node title. */
  siteName: string;
  /** ISO timestamp for `generatedAt` (defaults to now). */
  generatedAt?: string;
  /** Pages dir prefix inside the repo (default "src/pages"). */
  pagesDir?: string;
  /** Content collections dir prefix (default "src/content"). */
  contentDir?: string;
}

/**
 * Build the flat sitemap the diagram island consumes from a repo's file list
 * (blob paths relative to the repo root, e.g. from the GitLab/GitHub tree API).
 *
 * - `src/pages/**` page files → routes via {@link fileToRoutePath}.
 * - `src/content/<collection>/<entry>.md[x]` entries are expanded against the
 *   dynamic route that renders them (e.g. `/blog/[...slug]`), mirroring
 *   sitemap-engine's resolve step.
 * - Intermediate path segments without a page of their own become synthetic
 *   group nodes so the tree is fully connected.
 *
 * Returns null when the file list contains no Astro pages dir at all — the
 * caller should surface a structured "not an Astro project" error.
 */
export function buildSitemapFromFileList(
  files: string[],
  opts: BuildFromFileListOptions,
): Sitemap | null {
  const pagesDir = (opts.pagesDir ?? 'src/pages').replace(/\/+$/, '') + '/';
  const contentDir = (opts.contentDir ?? 'src/content').replace(/\/+$/, '') + '/';

  // --- Routes from src/pages/** ---
  const routePaths = new Map<string, string>(); // routePath -> source file
  let sawPagesDir = false;
  for (const raw of files) {
    const file = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!file.startsWith(pagesDir)) continue;
    sawPagesDir = true;
    const rel = file.slice(pagesDir.length);
    if (hasIgnoredSegment(rel)) continue;
    if (!PAGE_EXTENSIONS.includes(extOf(rel))) continue;
    const routePath = fileToRoutePath(rel);
    if (!routePaths.has(routePath)) routePaths.set(routePath, file);
  }

  if (!sawPagesDir) return null;

  // --- Content collections from src/content/<name>/** ---
  const collections = new Map<string, Array<{ slug: string; file: string }>>(); // name -> entries
  for (const raw of files) {
    const file = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!file.startsWith(contentDir)) continue;
    const rel = file.slice(contentDir.length);
    if (hasIgnoredSegment(rel)) continue;
    const slash = rel.indexOf('/');
    if (slash <= 0) continue; // top-level config files, not entries
    if (!ENTRY_EXTENSIONS.includes(extOf(rel))) continue;
    const name = rel.slice(0, slash);
    const slug = stripExt(rel.slice(slash + 1));
    const list = collections.get(name) ?? [];
    list.push({ slug, file });
    collections.set(name, list);
  }

  const allRoutes = [...routePaths.keys()];
  const staticRoutes = allRoutes.filter((r) => !segmentsOf(r).some(isDynamicSegment));
  const dynamicRoutes = allRoutes.filter((r) => segmentsOf(r).some(isDynamicSegment));

  // Concrete page paths: static routes + collection entries expanded against
  // the dynamic route that renders them.
  interface NodeMeta {
    title: string;
    sourceFile: string | null;
    kind: 'page' | 'entry' | 'group';
    collection?: string;
  }
  const concrete = new Map<string, NodeMeta>(); // path -> meta
  for (const r of staticRoutes) {
    concrete.set(r, {
      title: titleForPath(r, opts.siteName),
      sourceFile: routePaths.get(r) ?? null,
      kind: 'page',
    });
  }

  const consumedDynamic = new Set<string>();
  for (const [name, entries] of collections) {
    const route = dynamicRoutes.find((r) => routeRendersCollection(r, name));
    if (!route) continue; // entries unreachable without a rendering route — omit
    consumedDynamic.add(route);
    const base = normalizePath('/' + staticPrefix(route).join('/'));
    for (const { slug, file } of [...entries].sort((a, b) => a.slug.localeCompare(b.slug))) {
      const p = joinPath(base, slug);
      if (!concrete.has(p)) {
        concrete.set(p, {
          title: humanize(slug.split('/').pop() ?? slug),
          sourceFile: file,
          kind: 'entry',
          collection: name,
        });
      }
    }
  }

  // Unconsumed dynamic routes stay visible as parameterized placeholders.
  for (const r of dynamicRoutes) {
    if (consumedDynamic.has(r)) continue;
    if (!concrete.has(r)) {
      concrete.set(r, {
        title: titleForPath(r, opts.siteName),
        sourceFile: routePaths.get(r) ?? null,
        kind: 'page',
      });
    }
  }

  // Ensure every ancestor exists (synthetic group nodes) + a root.
  const paths = new Map<string, NodeMeta>(concrete);
  if (!paths.has('/')) {
    paths.set('/', { title: opts.siteName || 'Home', sourceFile: null, kind: 'group' });
  }
  for (const p of [...concrete.keys()]) {
    let segs = segmentsOf(p);
    while (segs.length > 1) {
      segs = segs.slice(0, -1);
      const parent = '/' + segs.join('/');
      if (!paths.has(parent)) {
        paths.set(parent, {
          title: humanize(segs[segs.length - 1]),
          sourceFile: null,
          kind: 'group',
        });
      }
    }
  }

  // Deterministic order: root first, then by path.
  const ordered = [...paths.keys()].sort((a, b) =>
    a === '/' ? -1 : b === '/' ? 1 : a.localeCompare(b),
  );

  const pages: SitemapPage[] = ordered.map((p) => {
    const segs = segmentsOf(p);
    const parentPath = segs.length === 0 ? null : segs.length === 1 ? '/' : '/' + segs.slice(0, -1).join('/');
    const meta = paths.get(p);
    return {
      id: pathToId(p),
      title: p === '/' ? (opts.siteName || 'Home') : meta?.title ?? titleForPath(p, opts.siteName),
      path: p,
      status: 'published',
      languages: [],
      parentId: parentPath ? pathToId(parentPath) : null,
      sourceFile: meta?.sourceFile ?? null,
      kind: meta?.kind ?? 'group',
      ...(meta?.collection ? { collection: meta.collection } : {}),
    };
  });

  return {
    siteId: opts.siteId,
    siteName: opts.siteName,
    generatedAt: opts.generatedAt ?? new Date().toISOString(),
    pages,
  };
}
