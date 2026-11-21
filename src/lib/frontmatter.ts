// Website HQ — minimal, PRESERVING frontmatter editing (pure, no deps).
//
// Content commits must never mangle a file: these helpers parse the top
// `--- … ---` YAML block just enough to read/replace ONE top-level scalar
// field, leaving every other byte of the file (ordering, comments, nested
// blocks, the body) untouched. This is intentionally NOT a YAML parser —
// a full parse/re-serialize round-trip would reformat user files.

export interface ParsedFrontmatter {
  /** True when the file starts with a `---` frontmatter block. */
  has: boolean;
  /** Raw frontmatter text between the delimiters (no `---` lines). */
  raw: string;
  /** Everything after the closing `---` (or the whole file when none). */
  body: string;
  /** Top-level scalar fields (`key: value` at column 0). Values are trimmed
   *  and unquoted; nested/indented structures are not captured. */
  fields: Record<string, string>;
}

const OPEN_RE = /^---\r?\n/;

/** Find the closing `---` line. Returns [contentStart, closeLineStart, bodyStart] or null. */
function findClose(content: string): { fmStart: number; fmEnd: number; bodyStart: number } | null {
  const open = OPEN_RE.exec(content);
  if (!open) return null;
  const fmStart = open[0].length;
  const closeRe = /^---[ \t]*(\r?\n|$)/gm;
  closeRe.lastIndex = fmStart;
  const close = closeRe.exec(content);
  if (!close) return null;
  return { fmStart, fmEnd: close.index, bodyStart: close.index + close[0].length };
}

function unquote(v: string): string {
  const t = v.trim();
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    return t.slice(1, -1);
  }
  return t;
}

export function parseFrontmatter(content: string): ParsedFrontmatter {
  const pos = findClose(content);
  if (!pos) return { has: false, raw: '', body: content, fields: {} };
  const raw = content.slice(pos.fmStart, pos.fmEnd);
  const fields: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    // Top-level `key: value` only — indented lines belong to nested structures.
    const m = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1];
    if (!(key in fields)) fields[key] = unquote(m[2]);
  }
  return { has: true, raw, body: content.slice(pos.bodyStart), fields };
}

/** Read one top-level frontmatter field (unquoted, trimmed). Null when absent. */
export function getFrontmatterField(content: string, key: string): string | null {
  const parsed = parseFrontmatter(content);
  return key in parsed.fields ? parsed.fields[key] : null;
}

/** Quote a value for YAML when it needs it (keeps simple values bare). */
function yamlValue(value: string): string {
  if (value === '') return "''";
  if (/^[A-Za-z0-9 _./-]+$/.test(value) && !/^\s|\s$/.test(value)) return value;
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Set ONE top-level frontmatter field, preserving everything else byte-for-byte:
 * - existing top-level `key:` line → only that line's value is replaced;
 * - key absent but frontmatter exists → appended as the last frontmatter line;
 * - no frontmatter at all → a new block is prepended, body untouched.
 */
export function setFrontmatterField(content: string, key: string, value: string): string {
  const pos = findClose(content);
  const newLine = `${key}: ${yamlValue(value)}`;

  if (!pos) {
    return `---\n${newLine}\n---\n\n${content}`;
  }

  const fm = content.slice(pos.fmStart, pos.fmEnd);
  const lineRe = new RegExp(`^(${key.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')})\\s*:.*$`, 'm');
  let nextFm: string;
  if (lineRe.test(fm)) {
    nextFm = fm.replace(lineRe, newLine);
  } else {
    // Append as the last line of the block, respecting a trailing newline.
    nextFm = fm.endsWith('\n') || fm === '' ? `${fm}${newLine}\n` : `${fm}\n${newLine}\n`;
  }
  return content.slice(0, pos.fmStart) + nextFm + content.slice(pos.fmEnd);
}

// ---------------------------------------------------------------------------
// Publish state — the two conventions real Astro content uses:
//   status: published|draft     (content-plan repos)
//   draft: true|false           (Astro content collections)
// ---------------------------------------------------------------------------

export type ContentStatus = 'published' | 'draft';

const DRAFTY = /^(draft|unpublished|private|hidden)$/i;

/**
 * Publish state of a content file from its frontmatter. A file with no
 * frontmatter (or no status/draft field) counts as PUBLISHED — it is in the
 * repo and rendered; "draft" must be opted into.
 */
export function getContentStatus(content: string): ContentStatus {
  const { fields } = parseFrontmatter(content);
  if (/^true$/i.test(fields['draft'] ?? '')) return 'draft';
  if (DRAFTY.test(fields['status'] ?? '')) return 'draft';
  return 'published';
}

/**
 * Toggle publish state, honoring the file's OWN convention: a file using
 * `draft:` keeps using it; otherwise `status:` is set (created if needed).
 */
export function setContentStatus(content: string, status: ContentStatus): string {
  const { fields } = parseFrontmatter(content);
  if ('draft' in fields) {
    return setFrontmatterField(content, 'draft', status === 'draft' ? 'true' : 'false');
  }
  return setFrontmatterField(content, 'status', status);
}

/** Category of a post: `category:` first, else the first `categories:` item. */
export function getContentCategory(content: string): string | null {
  const { fields } = parseFrontmatter(content);
  const single = fields['category'];
  if (single) return unquote(single);
  const list = fields['categories'];
  if (list) {
    // Inline list `[a, b]` or a plain scalar. Block lists (indented `- a`)
    // aren't captured by the top-level field scan — acceptable minimalism.
    const inner = list.startsWith('[') && list.endsWith(']') ? list.slice(1, -1) : list;
    const first = inner.split(',')[0]?.trim();
    return first ? unquote(first) : null;
  }
  return null;
}

/** Skeleton for a NEW content file created from the HQ (frontmatter + body). */
export function buildNewContentFile(opts: {
  title: string;
  status: ContentStatus;
  /** ISO date (YYYY-MM-DD) to stamp, e.g. for posts. */
  date?: string;
  category?: string;
  body?: string;
}): string {
  const lines = [`title: ${yamlValue(opts.title)}`, `status: ${opts.status}`];
  if (opts.date) lines.push(`date: ${opts.date}`);
  if (opts.category) lines.push(`category: ${yamlValue(opts.category)}`);
  const body = (opts.body ?? '').replace(/\r\n/g, '\n');
  return `---\n${lines.join('\n')}\n---\n\n# ${opts.title}\n${body ? `\n${body}\n` : ''}`;
}
