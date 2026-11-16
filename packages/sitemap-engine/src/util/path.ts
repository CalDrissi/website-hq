/** Route-path helpers for Astro's file-based routing. */

/** File extensions under src/pages that Astro turns into renderable pages. */
export const PAGE_EXTENSIONS = [".astro", ".md", ".mdx", ".markdown", ".html"];

/** File extensions treated as content-collection entries. */
export const ENTRY_EXTENSIONS = [".md", ".mdx", ".markdown"];

/** Returns the lower-cased extension including the dot, or "" if none. */
export function extOf(file: string): string {
  const base = file.slice(file.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? "" : base.slice(dot).toLowerCase();
}

/** Strips the final extension from a path segment or filename. */
export function stripExt(file: string): string {
  const ext = extOf(file);
  return ext ? file.slice(0, -ext.length) : file;
}

/** Splits a route path into non-empty segments ("/blog/x" => ["blog","x"]). */
export function segmentsOf(routePath: string): string[] {
  return routePath.split("/").filter((s) => s.length > 0);
}

/** True for an Astro dynamic segment such as "[slug]" or "[...slug]". */
export function isDynamicSegment(segment: string): boolean {
  return segment.startsWith("[") && segment.endsWith("]");
}

/** True for a rest/catch-all segment such as "[...slug]". */
export function isRestSegment(segment: string): boolean {
  return segment.startsWith("[...") && segment.endsWith("]");
}

/** Extracts the param name from a dynamic segment ("[...slug]" => "slug"). */
export function paramName(segment: string): string {
  return segment.replace(/^\[\.\.\./, "").replace(/^\[/, "").replace(/\]$/, "");
}

/** True if any segment of the route is dynamic. */
export function isDynamicRoute(routePath: string): boolean {
  return segmentsOf(routePath).some(isDynamicSegment);
}

/** Ordered list of param names in a dynamic route. */
export function routeParams(routePath: string): string[] {
  return segmentsOf(routePath).filter(isDynamicSegment).map(paramName);
}

/**
 * Converts a file path relative to src/pages into its normalized route path.
 * Drops a trailing "index" segment and strips the page extension.
 *
 *   "index.astro"        -> "/"
 *   "pricing.astro"      -> "/pricing"
 *   "blog/index.astro"   -> "/blog"
 *   "blog/[...slug].astro" -> "/blog/[...slug]"
 */
export function fileToRoutePath(relFromPages: string): string {
  const withoutExt = stripExt(relFromPages.replace(/\\/g, "/"));
  const parts = withoutExt.split("/").filter((p) => p.length > 0);
  if (parts[parts.length - 1] === "index") parts.pop();
  return "/" + parts.join("/");
}

/** Normalizes a route path: collapse slashes, drop trailing slash (except root). */
export function normalizePath(routePath: string): string {
  const segs = segmentsOf(routePath);
  return segs.length === 0 ? "/" : "/" + segs.join("/");
}

/** Joins a base route with a slug, normalizing separators ("/blog" + "a/b" => "/blog/a/b"). */
export function joinPath(base: string, slug: string): string {
  return normalizePath(base + "/" + slug);
}

/**
 * Turns a path segment into a display title. Dashes/underscores become spaces
 * and the first letter is capitalized (sentence case), matching the HQ mockup
 * ("free-trial" -> "Free trial", "setup-guide" -> "Setup guide").
 */
export function humanize(segment: string): string {
  const words = segment.replace(/[-_]+/g, " ").trim();
  if (words.length === 0) return "";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Stable, filesystem-safe id for a route path ("/" => "root", "/blog/a" => "blog__a"). */
export function pathToId(routePath: string): string {
  const segs = segmentsOf(routePath);
  if (segs.length === 0) return "root";
  return segs
    .map((s) => s.replace(/[[\].]/g, "").replace(/[^a-zA-Z0-9]+/g, "-"))
    .join("__");
}
