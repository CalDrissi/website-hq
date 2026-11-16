/** Crawls `src/pages` into a flat list of route records. */

import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import type { PageMeta, SitemapWarning } from "../types.ts";
import {
  extractSource,
  firstHeading,
  titleFromFrontmatter,
  toPageMeta,
} from "./frontmatter.ts";
import {
  PAGE_EXTENSIONS,
  extOf,
  fileToRoutePath,
  humanize,
  isDynamicRoute,
  routeParams,
  segmentsOf,
} from "../util/path.ts";

export interface RouteRecord {
  /** Normalized route path, may contain dynamic segments. */
  routePath: string;
  /** Source file path, relative to the site root. */
  file: string;
  ext: string;
  isDynamic: boolean;
  /** Param names for dynamic routes, in order. */
  params: string[];
  title: string;
  meta?: PageMeta;
}

export interface RouteCrawlResult {
  routes: RouteRecord[];
  warnings: SitemapWarning[];
}

/** Astro ignores files and directories whose name starts with "_" or ".". */
function isIgnored(name: string): boolean {
  return name.startsWith("_") || name.startsWith(".");
}

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (isIgnored(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await walk(full)));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

/** Derives a page title from source, falling back to a humanized segment. */
function deriveTitle(
  routePath: string,
  fmTitle: string | undefined,
  body: string,
): string {
  if (fmTitle) return fmTitle;
  const heading = firstHeading(body);
  if (heading) return heading;
  const segs = segmentsOf(routePath);
  const last = segs[segs.length - 1];
  if (!last) return "Home";
  // Keep the bracket form readable for dynamic templates.
  if (last.startsWith("[")) return humanize(last.replace(/[[\].]/g, "").replace(/^\.\.\./, ""));
  return humanize(last);
}

/**
 * Crawls the given pages directory and returns one record per route-producing
 * file. Files/dirs prefixed with `_` or `.` are skipped (Astro convention),
 * as are non-page extensions (e.g. API endpoints `.ts`/`.js`).
 */
export async function crawlRoutes(
  siteRoot: string,
  pagesDir: string,
): Promise<RouteCrawlResult> {
  const absPages = join(siteRoot, pagesDir);
  const files = await walk(absPages);
  const routes: RouteRecord[] = [];
  const warnings: SitemapWarning[] = [];
  const seen = new Map<string, string>();

  for (const abs of files.sort()) {
    const ext = extOf(abs);
    if (!PAGE_EXTENSIONS.includes(ext)) continue;

    const relFromRoot = relative(siteRoot, abs).replace(/\\/g, "/");
    const relFromPages = relative(absPages, abs).replace(/\\/g, "/");
    const routePath = fileToRoutePath(relFromPages);

    let raw = "";
    try {
      raw = await readFile(abs, "utf8");
    } catch {
      warnings.push({
        code: "unreadable-file",
        message: `Could not read ${relFromRoot}`,
        file: relFromRoot,
      });
    }

    const { frontmatter, body } = extractSource(raw, ext);
    const title = deriveTitle(routePath, titleFromFrontmatter(frontmatter), body);
    const meta = toPageMeta(frontmatter);

    const existing = seen.get(routePath);
    if (existing) {
      warnings.push({
        code: "duplicate-route",
        message: `Route ${routePath} is produced by both ${existing} and ${relFromRoot}; keeping the first.`,
        file: relFromRoot,
      });
      continue;
    }
    seen.set(routePath, relFromRoot);

    const record: RouteRecord = {
      routePath,
      file: relFromRoot,
      ext,
      isDynamic: isDynamicRoute(routePath),
      params: routeParams(routePath),
      title,
    };
    if (meta) record.meta = meta;
    routes.push(record);
  }

  return { routes, warnings };
}
