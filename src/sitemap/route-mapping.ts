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
  /** Page file extensions mapped to routes (default {@link PAGE_EXTENSIONS}). */
  pageExtensions?: string[];
  /**
   * Top-level dirs under the pages dir to skip entirely — e.g. `api` for a
   * Next.js pages router, where `pages/api/**` are endpoints, not pages.
   */
  excludeTopDirs?: string[];
}

/** Per-route metadata collected before assembly. */
interface NodeMeta {
  title: string;
  sourceFile: string | null;
  kind: 'page' | 'entry' | 'group';
  collection?: string;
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
  const pageExts = opts.pageExtensions ?? PAGE_EXTENSIONS;
  const excludeTop = new Set(opts.excludeTopDirs ?? []);

  // --- Routes from src/pages/** ---
  const routePaths = new Map<string, string>(); // routePath -> source file
  let sawPagesDir = false;
  for (const raw of files) {
    const file = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!file.startsWith(pagesDir)) continue;
    sawPagesDir = true;
    const rel = file.slice(pagesDir.length);
    if (hasIgnoredSegment(rel)) continue;
    if (excludeTop.size > 0 && excludeTop.has(rel.split('/')[0])) continue;
    if (!pageExts.includes(extOf(rel))) continue;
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

  return assemble(concrete, opts);
}

/**
 * Shared assembly step: given concrete route nodes, add synthetic group
 * ancestors + a root, order deterministically, and emit the flat Sitemap.
 */
function assemble(
  concrete: Map<string, NodeMeta>,
  opts: Pick<BuildFromFileListOptions, 'siteId' | 'siteName' | 'generatedAt'>,
): Sitemap {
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

// ---------------------------------------------------------------------------
// Multi-layout support: Next.js (pages + app router), plain static HTML.
// ---------------------------------------------------------------------------

/** Source-file extensions the Next.js pages/app routers turn into routes. */
export const NEXT_PAGE_EXTENSIONS = ['.js', '.jsx', '.ts', '.tsx'];

/** Repo layouts {@link buildSitemapAuto} can map to a sitemap. */
export type RepoLayout =
  | 'astro'
  | 'nextjs-app'
  | 'nextjs-pages'
  | 'content-plan'
  | 'static-html';

/** Human label for a detected layout (used by the UI). */
export const REPO_LAYOUT_LABELS: Record<RepoLayout, string> = {
  astro: 'Astro project (src/pages)',
  'nextjs-app': 'Next.js app router (app/**/page.*)',
  'nextjs-pages': 'Next.js pages router (pages/**)',
  'content-plan': 'Content-plan repo (top-level pages/ of page files)',
  'static-html': 'Plain static site (*.html files)',
};

function cleanPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+/, '');
}

/** The Next.js pages-router dir of a repo ("src/pages" preferred), or null. */
function nextPagesDir(files: string[]): string | null {
  for (const dir of ['src/pages', 'pages']) {
    const prefix = dir + '/';
    const hit = files.some((raw) => {
      const f = cleanPath(raw);
      if (!f.startsWith(prefix)) return false;
      const rel = f.slice(prefix.length);
      if (hasIgnoredSegment(rel)) return false;
      if (rel.split('/')[0] === 'api') return false;
      return NEXT_PAGE_EXTENSIONS.includes(extOf(rel));
    });
    if (hit) return dir;
  }
  return null;
}

// Matches app/**/page.{js,jsx,ts,tsx} (or under src/app).
const NEXT_APP_PAGE_RE = /^(?:src\/)?app\/(?:(.*)\/)?page\.(?:js|jsx|ts|tsx)$/;

/**
 * Collect Next.js APP-ROUTER routes: every `page.*` file maps to its directory
 * path. Route groups `(group)` and parallel-route slots `@slot` are dropped
 * from the URL, per Next.js routing semantics. Returns route → source file.
 */
function collectNextAppRoutes(files: string[]): Map<string, string> {
  const routes = new Map<string, string>();
  for (const raw of files) {
    const file = cleanPath(raw);
    const m = NEXT_APP_PAGE_RE.exec(file);
    if (!m) continue;
    const dir = m[1] ?? '';
    if (hasIgnoredSegment(dir)) continue;
    const segs = dir
      .split('/')
      .filter((s) => s.length > 0 && !/^\(.*\)$/.test(s) && !s.startsWith('@'));
    const route = normalizePath('/' + segs.join('/'));
    if (!routes.has(route)) routes.set(route, file);
  }
  return routes;
}

/**
 * Directory segments the static-HTML mapper must never treat as pages:
 * build output, served assets, dependencies and theme fragments. Without this
 * the fallback hoovers every .html in the repo (e.g. public/lib-frags/*).
 */
const STATIC_HTML_EXCLUDED_SEGMENTS = new Set([
  'public',
  'assets',
  'dist',
  'build',
  'node_modules',
  'vendor',
  'lib-frags',
]);

/**
 * Sanity ceiling for the static-HTML fallback: a hand-written static site has
 * at most a few dozen pages. More than this means we're mis-reading build
 * output or a framework repo we failed to recognize — better to return the
 * honest "couldn't recognize this layout" 422 than render garbage.
 */
export const MAX_STATIC_HTML_PAGES = 150;

/** Collect routes for a plain static site: every plausible `*.html` page. */
function collectStaticHtmlRoutes(files: string[]): Map<string, string> {
  const routes = new Map<string, string>();
  for (const raw of files) {
    const file = cleanPath(raw);
    if (hasIgnoredSegment(file)) continue;
    if (file.split('/').some((seg) => STATIC_HTML_EXCLUDED_SEGMENTS.has(seg.toLowerCase())))
      continue;
    if (extOf(file) !== '.html') continue;
    const route = fileToRoutePath(file);
    if (!routes.has(route)) routes.set(route, file);
  }
  return routes;
}

/** Assemble a sitemap from a plain route → source-file map (all kind 'page'). */
function sitemapFromRouteMap(
  routes: Map<string, string>,
  opts: Pick<BuildFromFileListOptions, 'siteId' | 'siteName' | 'generatedAt'>,
): Sitemap {
  const concrete = new Map<string, NodeMeta>();
  for (const [route, file] of routes) {
    concrete.set(route, {
      title: titleForPath(route, opts.siteName),
      sourceFile: file,
      kind: 'page',
    });
  }
  return assemble(concrete, opts);
}

/** True when the repo has ≥1 Astro page file under src/pages. */
function hasAstroPages(files: string[]): boolean {
  return files.some((raw) => {
    const f = cleanPath(raw);
    if (!f.startsWith('src/pages/')) return false;
    const rel = f.slice('src/pages/'.length);
    return !hasIgnoredSegment(rel) && PAGE_EXTENSIONS.includes(extOf(rel));
  });
}

/** True when the repo has ≥1 content-plan page file under top-level pages/. */
function hasContentPlanPages(files: string[]): boolean {
  return files.some((raw) => {
    const f = cleanPath(raw);
    if (!f.startsWith('pages/')) return false;
    const rel = f.slice('pages/'.length);
    return !hasIgnoredSegment(rel) && PAGE_EXTENSIONS.includes(extOf(rel));
  });
}

/** App-framework layouts (detectable at the repo root OR one dir deep). */
function detectAppLayout(files: string[]): RepoLayout | null {
  if (hasAstroPages(files)) return 'astro';
  if (collectNextAppRoutes(files).size > 0) return 'nextjs-app';
  if (nextPagesDir(files)) return 'nextjs-pages';
  return null;
}

/** Top-level dirs never worth scanning as an app root. */
const SUBFOLDER_SKIP = new Set(['node_modules', 'dist', 'build', 'public', 'assets', 'vendor']);

/** Unique scannable top-level directories of a repo file list, sorted. */
function topLevelDirs(files: string[]): string[] {
  const dirs = new Set<string>();
  for (const raw of files) {
    const file = cleanPath(raw);
    const slash = file.indexOf('/');
    if (slash <= 0) continue;
    const dir = file.slice(0, slash);
    if (dir.startsWith('_') || dir.startsWith('.')) continue;
    if (SUBFOLDER_SKIP.has(dir.toLowerCase())) continue;
    dirs.add(dir);
  }
  return [...dirs].sort();
}

/** The sub-list of `files` under `dir/`, with the prefix stripped. */
function filesUnder(files: string[], dir: string): string[] {
  const prefix = dir + '/';
  const out: string[] = [];
  for (const raw of files) {
    const file = cleanPath(raw);
    if (file.startsWith(prefix)) out.push(file.slice(prefix.length));
  }
  return out;
}

export interface RepoLayoutDetection {
  layout: RepoLayout;
  /**
   * Directory the detected app lives in, '' when it is the repo root.
   * E.g. an Astro project whose astro.config + src/pages sit under
   * `astro-site/` detects as { layout: 'astro', root: 'astro-site' }:
   * routes are mapped relative to that dir (still site-relative URLs) and
   * source files keep their full repo-root-relative path for links.
   */
  root: string;
}

/**
 * Detect the repo layout from its file list — priority order:
 *   1. app framework at the repo root (Astro, Next.js app, Next.js pages),
 *   2. content-plan `pages/` at the root,
 *   3. app framework ONE directory level deep (e.g. `astro-site/src/pages`) —
 *      a detected app ALWAYS beats the static-HTML fallback,
 *   4. plain static *.html — only when the page count is plausible
 *      (≤ {@link MAX_STATIC_HTML_PAGES}); otherwise null (callers' 422).
 */
export function detectRepoLayoutDetailed(files: string[]): RepoLayoutDetection | null {
  const rootApp = detectAppLayout(files);
  if (rootApp) return { layout: rootApp, root: '' };
  if (hasContentPlanPages(files)) return { layout: 'content-plan', root: '' };
  for (const dir of topLevelDirs(files)) {
    const sub = detectAppLayout(filesUnder(files, dir));
    if (sub) return { layout: sub, root: dir };
  }
  const staticRoutes = collectStaticHtmlRoutes(files);
  if (staticRoutes.size > 0 && staticRoutes.size <= MAX_STATIC_HTML_PAGES) {
    return { layout: 'static-html', root: '' };
  }
  return null;
}

/** Layout-only view of {@link detectRepoLayoutDetailed} (existing callers). */
export function detectRepoLayout(files: string[]): RepoLayout | null {
  return detectRepoLayoutDetailed(files)?.layout ?? null;
}

export interface AutoSitemapResult {
  sitemap: Sitemap;
  layout: RepoLayout;
  /** Subfolder the app lives in ('' = repo root) — see {@link RepoLayoutDetection}. */
  root: string;
}

/**
 * Build a sitemap from a repo file list, auto-detecting the layout
 * ({@link detectRepoLayout}). Returns null when the repo is unmappable —
 * callers surface the structured 422.
 */
export function buildSitemapAuto(
  files: string[],
  opts: Pick<BuildFromFileListOptions, 'siteId' | 'siteName' | 'generatedAt'>,
): AutoSitemapResult | null {
  const detected = detectRepoLayoutDetailed(files);
  if (!detected) return null;
  const { layout, root } = detected;

  // For a subfolder app, map routes relative to that dir (URLs stay
  // site-relative: astro-site/src/pages/fr/index.astro → "/fr") …
  const scoped = root ? filesUnder(files, root) : files;

  let sitemap: Sitemap | null = null;
  switch (layout) {
    case 'astro':
      sitemap = buildSitemapFromFileList(scoped, opts);
      break;
    case 'nextjs-app':
      sitemap = sitemapFromRouteMap(collectNextAppRoutes(scoped), opts);
      break;
    case 'nextjs-pages': {
      const dir = nextPagesDir(scoped)!;
      sitemap = buildSitemapFromFileList(scoped, {
        ...opts,
        pagesDir: dir,
        contentDir: 'src/content',
        pageExtensions: NEXT_PAGE_EXTENSIONS,
        excludeTopDirs: ['api'],
      });
      break;
    }
    case 'content-plan':
      sitemap = buildSitemapFromFileList(scoped, {
        ...opts,
        pagesDir: 'pages',
        contentDir: 'content',
      });
      break;
    case 'static-html':
      sitemap = sitemapFromRouteMap(collectStaticHtmlRoutes(scoped), opts);
      break;
  }
  if (!sitemap) return null;

  // … while source files stay repo-root-relative so provider links resolve.
  if (root) {
    for (const page of sitemap.pages) {
      if (page.sourceFile) page.sourceFile = `${root}/${page.sourceFile}`;
    }
  }

  return { sitemap, layout, root };
}
