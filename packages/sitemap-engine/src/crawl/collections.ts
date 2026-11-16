/** Crawls `src/content` into content collections and their entries. */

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
  ENTRY_EXTENSIONS,
  extOf,
  humanize,
  stripExt,
} from "../util/path.ts";

export interface CollectionEntry {
  /** Slug relative to the collection root, e.g. "getting-started" or "news/launch". */
  slug: string;
  /** Source file path, relative to the site root. */
  file: string;
  title: string;
  draft: boolean;
  meta?: PageMeta;
}

export interface Collection {
  /** Collection name (directory under src/content). */
  name: string;
  entries: CollectionEntry[];
}

export interface CollectionCrawlResult {
  collections: Collection[];
  warnings: SitemapWarning[];
}

/** Config files that live in src/content but are not collections. */
const CONFIG_BASENAMES = new Set(["config", "content.config"]);

function isIgnored(name: string): boolean {
  return name.startsWith("_") || name.startsWith(".");
}

async function walkEntries(dir: string, base: string): Promise<string[]> {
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
      out.push(...(await walkEntries(full, base)));
    } else if (entry.isFile() && ENTRY_EXTENSIONS.includes(extOf(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

/** Derives an entry slug from its path relative to the collection root. */
function entrySlug(relFromCollection: string): string {
  const noExt = stripExt(relFromCollection.replace(/\\/g, "/"));
  const parts = noExt.split("/").filter((p) => p.length > 0);
  if (parts[parts.length - 1] === "index" && parts.length > 1) parts.pop();
  return parts.join("/");
}

/**
 * Crawls the content directory. Each immediate subdirectory is treated as a
 * collection (matching how Astro content collections physically live on disk);
 * `config.ts` / `content.config.ts` are skipped. Markdown/MDX entries are read
 * for frontmatter so titles and metadata can flow into the tree.
 */
export async function crawlCollections(
  siteRoot: string,
  contentDir: string,
): Promise<CollectionCrawlResult> {
  const absContent = join(siteRoot, contentDir);
  const collections: Collection[] = [];
  const warnings: SitemapWarning[] = [];

  let dirents;
  try {
    dirents = await readdir(absContent, { withFileTypes: true });
  } catch {
    return { collections, warnings };
  }

  for (const dirent of dirents.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!dirent.isDirectory()) continue;
    if (isIgnored(dirent.name)) continue;
    if (CONFIG_BASENAMES.has(stripExt(dirent.name))) continue;

    const collectionRoot = join(absContent, dirent.name);
    const files = (await walkEntries(collectionRoot, collectionRoot)).sort();
    const entries: CollectionEntry[] = [];

    for (const abs of files) {
      const relFromRoot = relative(siteRoot, abs).replace(/\\/g, "/");
      const relFromCollection = relative(collectionRoot, abs);
      const ext = extOf(abs);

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
      const slug = String(frontmatter.slug ?? entrySlug(relFromCollection));
      const title =
        titleFromFrontmatter(frontmatter) ??
        firstHeading(body) ??
        humanize(slug.split("/").pop() ?? slug);
      const meta = toPageMeta(frontmatter);
      const draft = meta?.draft === true;

      const entry: CollectionEntry = { slug, file: relFromRoot, title, draft };
      if (meta) entry.meta = meta;
      entries.push(entry);
    }

    if (entries.length === 0) {
      warnings.push({
        code: "empty-collection",
        message: `Collection "${dirent.name}" has no readable entries.`,
        collection: dirent.name,
      });
    }

    collections.push({ name: dirent.name, entries });
  }

  return { collections, warnings };
}
