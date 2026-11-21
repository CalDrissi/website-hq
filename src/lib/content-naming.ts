// Website HQ — where does a NEW page / post file go in a connected repo?
//
// Pure functions over the repo's live file list (listRepoTree): the generated
// path must fit the repo's DETECTED layout (src/sitemap/route-mapping.ts) so
// the created file actually renders. Layouts where a committed .md file would
// NOT become a page (Next.js, static HTML) are refused with the honest reason
// instead of committing a dead file.

import { detectRepoLayoutDetailed } from '../sitemap/route-mapping';

export type NewPathResult =
  | { ok: true; path: string }
  | { ok: false; reason: string };

/** URL/file-safe slug from a human title. */
export function slugifyTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function clean(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+/, '');
}

/** Dedupe a candidate path against existing files (slug, slug-2, slug-3 …). */
function dedupe(path: string, existing: Set<string>): string {
  if (!existing.has(path)) return path;
  const dot = path.lastIndexOf('.');
  const stem = path.slice(0, dot);
  const ext = path.slice(dot);
  for (let n = 2; n < 100; n++) {
    const candidate = `${stem}-${n}${ext}`;
    if (!existing.has(candidate)) return candidate;
  }
  return `${stem}-${Date.now()}${ext}`;
}

/**
 * Path for a NEW page, fitting the detected repo layout:
 * - content-plan (top-level pages/ of .md): follows the repo's own `NN-slug.md`
 *   numbering when present (next number), else plain `pages/slug.md`.
 * - astro: `src/pages/slug.md` (Astro renders .md pages under src/pages).
 * - nextjs/static layouts: refused honestly — a committed .md is not a page there.
 */
export function newPagePath(files: string[], title: string): NewPathResult {
  const slug = slugifyTitle(title);
  if (!slug) return { ok: false, reason: 'Title must contain at least one letter or number.' };
  const cleaned = files.map(clean);
  const existing = new Set(cleaned);
  const detected = detectRepoLayoutDetailed(cleaned);
  const layout = detected?.layout ?? null;
  // App may live in a subfolder (e.g. astro-site/) — new files go under it.
  const root = detected?.root ? `${detected.root}/` : '';

  if (layout === 'content-plan') {
    // Respect the repo's own ordering convention (e.g. pages/01-accueil.md).
    const nums = cleaned
      .map((f) => /^pages\/(\d+)-[^/]+$/.exec(f))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => parseInt(m[1], 10));
    if (nums.length > 0) {
      const next = Math.max(...nums) + 1;
      const width = Math.max(2, String(next).length);
      return { ok: true, path: dedupe(`pages/${String(next).padStart(width, '0')}-${slug}.md`, existing) };
    }
    return { ok: true, path: dedupe(`pages/${slug}.md`, existing) };
  }
  if (layout === 'astro') {
    return { ok: true, path: dedupe(`${root}src/pages/${slug}.md`, existing) };
  }
  if (layout === 'nextjs-app' || layout === 'nextjs-pages') {
    return {
      ok: false,
      reason:
        'This repo is a Next.js project — a committed Markdown file would not become a page. Create the page in the repo itself.',
    };
  }
  if (layout === 'static-html') {
    return { ok: true, path: dedupe(`${slug}.html`, existing) };
  }
  return { ok: false, reason: 'The repo layout is not recognized — cannot place a new page.' };
}

/**
 * Path for a NEW post. Priority:
 * 1. the directory existing posts actually live in (most common one);
 * 2. layout default: astro → src/content/blog/, content-plan → content/blog/;
 * 3. refused honestly when the repo has no place a post would render from.
 */
export function newPostPath(
  files: string[],
  title: string,
  existingPostFiles: string[] = [],
): NewPathResult {
  const slug = slugifyTitle(title);
  if (!slug) return { ok: false, reason: 'Title must contain at least one letter or number.' };
  const cleaned = files.map(clean);
  const existing = new Set(cleaned);

  // 1. Where do this repo's posts already live?
  const dirCounts = new Map<string, number>();
  for (const f of existingPostFiles.map(clean)) {
    const dir = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '';
    if (dir) dirCounts.set(dir, (dirCounts.get(dir) ?? 0) + 1);
  }
  const topDir = [...dirCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (topDir) return { ok: true, path: dedupe(`${topDir}/${slug}.md`, existing) };

  // 2. Layout default (app may live in a subfolder — see newPagePath).
  const detected = detectRepoLayoutDetailed(cleaned);
  const layout = detected?.layout ?? null;
  const root = detected?.root ? `${detected.root}/` : '';
  if (layout === 'astro') {
    return { ok: true, path: dedupe(`${root}src/content/blog/${slug}.md`, existing) };
  }
  if (layout === 'content-plan') {
    return { ok: true, path: dedupe(`content/blog/${slug}.md`, existing) };
  }
  return {
    ok: false,
    reason:
      'This repo has no blog collection (no existing posts and no content dir) — a committed post file would not render anywhere.',
  };
}
