/**
 * Lightweight, zero-dependency frontmatter extraction.
 *
 * Two sources are supported:
 *   1. YAML frontmatter fenced by `---` at the top of .md / .mdx files. A small
 *      hand-rolled parser handles the subset HQ content uses: scalar
 *      `key: value` pairs (strings, booleans, numbers, ISO dates), inline
 *      arrays `[a, b]`, and block arrays (`- item`). It is intentionally not a
 *      full YAML implementation; swap in `gray-matter` if richer parsing is
 *      ever needed.
 *   2. Simple literal consts in an `.astro` frontmatter script, e.g.
 *      `const title = "Pricing";` / `const draft = false;`. Only string and
 *      boolean literals for a fixed whitelist of keys are read — arbitrary JS
 *      is never evaluated.
 *
 * Anything not expressible in these forms is left absent rather than guessed.
 */

import type { LanguageVariant, PageMeta, PageStatus, SeoScore } from "../types.ts";

export interface RawFrontmatter {
  [key: string]: unknown;
}

export interface ParsedSource {
  frontmatter: RawFrontmatter;
  /** The body after the frontmatter block (used to recover an H1 title). */
  body: string;
}

const FENCE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/** Parses a scalar YAML value into a JS primitive. */
function parseScalar(raw: string): unknown {
  const v = raw.trim();
  if (v.length === 0) return "";
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    return v.slice(1, -1);
  }
  if (v === "true") return true;
  if (v === "false") return false;
  if (v === "null" || v === "~") return null;
  if (v.startsWith("[") && v.endsWith("]")) {
    const inner = v.slice(1, -1).trim();
    if (inner.length === 0) return [];
    return inner.split(",").map((item) => parseScalar(item));
  }
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
}

/** Parses the YAML subset described in the module docstring. */
export function parseYamlSubset(block: string): RawFrontmatter {
  const out: RawFrontmatter = {};
  const lines = block.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    i++;
    if (line.trim().length === 0 || line.trimStart().startsWith("#")) continue;
    // Only handle top-level keys (no indentation) plus their block children.
    if (/^\s/.test(line)) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    const rest = line.slice(colon + 1).trim();
    if (rest.length > 0) {
      out[key] = parseScalar(rest);
      continue;
    }
    // Possible block array: subsequent indented "- item" lines.
    const items: unknown[] = [];
    while (i < lines.length) {
      const next = lines[i] ?? "";
      const m = next.match(/^\s+-\s+(.*)$/);
      if (!m) break;
      items.push(parseScalar(m[1] ?? ""));
      i++;
    }
    out[key] = items;
  }
  return out;
}

const ASTRO_CONST_KEYS = new Set([
  "title",
  "status",
  "editor",
  "author",
  "updatedAt",
  "description",
  "order",
]);

/** Extracts a whitelist of simple literal consts from an .astro frontmatter script. */
export function parseAstroConsts(script: string): RawFrontmatter {
  const out: RawFrontmatter = {};
  const strRe =
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(['"`])([\s\S]*?)\2/g;
  for (const m of script.matchAll(strRe)) {
    const key = m[1] ?? "";
    if (ASTRO_CONST_KEYS.has(key)) out[key] = m[3];
  }
  const boolRe = /(?:const|let|var)\s+(draft)\s*=\s*(true|false)\b/g;
  for (const m of script.matchAll(boolRe)) {
    out[m[1] ?? "draft"] = m[2] === "true";
  }
  const numRe = /(?:const|let|var)\s+(order)\s*=\s*(-?\d+(?:\.\d+)?)\b/g;
  for (const m of script.matchAll(numRe)) {
    out[m[1] ?? "order"] = Number(m[2]);
  }
  return out;
}

/**
 * Extracts frontmatter + body from raw file content based on extension.
 * `.md`/`.mdx`/`.markdown` use the YAML fence; `.astro` reads literal consts
 * from its leading `---` script fence.
 */
export function extractSource(raw: string, ext: string): ParsedSource {
  if (ext === ".astro") {
    const m = raw.match(FENCE);
    if (!m) return { frontmatter: {}, body: raw };
    return { frontmatter: parseAstroConsts(m[1] ?? ""), body: raw.slice(m[0].length) };
  }
  const m = raw.match(FENCE);
  if (!m) return { frontmatter: {}, body: raw };
  return { frontmatter: parseYamlSubset(m[1] ?? ""), body: raw.slice(m[0].length) };
}

/** Finds the first markdown H1 ("# Title") in a body, if present. */
export function firstHeading(body: string): string | undefined {
  const m = body.match(/^\s*#\s+(.+?)\s*$/m);
  return m ? m[1] : undefined;
}

const VALID_STATUS = new Set<PageStatus>([
  "published",
  "draft",
  "unpublished-change",
]);
const VALID_SEO = new Set<SeoScore>(["good", "warn", "error"]);

function asString(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

/**
 * Maps a raw frontmatter object onto the normalized {@link PageMeta} shape.
 * Only recognized keys are mapped; unknown keys are ignored. Returns
 * `undefined` when nothing usable was found.
 */
export function toPageMeta(fm: RawFrontmatter): PageMeta | undefined {
  const meta: PageMeta = {};

  const status = asString(fm.status);
  if (status && VALID_STATUS.has(status as PageStatus)) {
    meta.status = status as PageStatus;
  }

  if (typeof fm.draft === "boolean") {
    meta.draft = fm.draft;
    if (!meta.status && fm.draft) meta.status = "draft";
  }

  const langs = fm.languages ?? fm.langs ?? fm.locales;
  if (Array.isArray(langs)) {
    const variants: LanguageVariant[] = [];
    for (const l of langs) {
      if (typeof l === "string" && l.length > 0) {
        variants.push({ code: l.toUpperCase(), enabled: true });
      } else if (l && typeof l === "object") {
        const code = asString((l as Record<string, unknown>).code);
        if (code) {
          const enabled = (l as Record<string, unknown>).enabled;
          variants.push({
            code: code.toUpperCase(),
            enabled: enabled !== false,
          });
        }
      }
    }
    if (variants.length > 0) meta.languages = variants;
  }

  const editor = asString(fm.editor) ?? asString(fm.author);
  if (editor) meta.editor = editor;

  const updatedAt =
    asString(fm.updatedAt) ??
    asString(fm.updated) ??
    asString(fm.pubDate) ??
    asString(fm.date);
  if (updatedAt) meta.updatedAt = updatedAt;

  const description = asString(fm.description);
  if (description) meta.description = description;

  const seo = fm.seo;
  if (typeof seo === "string" && VALID_SEO.has(seo as SeoScore)) {
    meta.seo = { score: seo as SeoScore };
  } else if (seo && typeof seo === "object") {
    const score = asString((seo as Record<string, unknown>).score);
    if (score && VALID_SEO.has(score as SeoScore)) {
      const label = asString((seo as Record<string, unknown>).label);
      meta.seo = label ? { score: score as SeoScore, label } : { score: score as SeoScore };
    }
  }

  if (typeof fm.order === "number") meta.order = fm.order;

  return Object.keys(meta).length > 0 ? meta : undefined;
}

/** Reads the title candidate from frontmatter (title key), if present. */
export function titleFromFrontmatter(fm: RawFrontmatter): string | undefined {
  return asString(fm.title);
}
