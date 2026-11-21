// Website HQ — markdown block engine for the page builder (pure, no deps).
//
// ROUND-TRIP INTEGRITY IS SACRED: `reassemble(splitBlocks(content))` must be
// BYTE-IDENTICAL to `content` for any input. The design guarantees it by
// construction — every byte of the file lands in exactly one bucket:
//
//   prefix       : the frontmatter block (if any) + leading blank lines, raw
//   block.text   : the block's exact source lines (minus its final newline)
//   block.sep    : that final newline + the blank-line run that follows
//
// and reassembly is a plain concatenation. Splitting NEVER rewrites bytes —
// block "kinds" only decide how the UI edits/renders a chunk. Constructs
// without safe structured editing (code fences, raw HTML, hr) are LOCKED:
// still editable, but as raw text, never auto-reformatted.
//
// The same module renders the sanitized client-side preview (all source is
// HTML-escaped first; only generated tags are emitted; only http(s)/relative
// link targets survive). The preview is a preview — not the live site.

export type BlockKind = 'heading' | 'paragraph' | 'list' | 'table' | 'code' | 'html' | 'hr';

export interface MdBlock {
  kind: BlockKind;
  /** Exact source text of the block (no trailing newline). */
  text: string;
  /** Exact whitespace that follows: the block's final newline + blank lines. */
  sep: string;
  /** True = no safe structured semantics; edit as raw text only. */
  locked: boolean;
}

export interface SplitResult {
  /** Exact bytes before the first block: frontmatter + leading blank lines. */
  prefix: string;
  blocks: MdBlock[];
}

// ---------------------------------------------------------------------------
// Line helpers
// ---------------------------------------------------------------------------

/** Split into lines KEEPING each line's terminator (last line may lack one). */
function linesOf(content: string): string[] {
  return content.length === 0 ? [] : (content.match(/[^\n]*\n|[^\n]+/g) ?? []);
}

const isBlank = (line: string) => /^[ \t]*\r?\n?$/.test(line);
const isAtxHeading = (line: string) => /^ {0,3}#{1,6}([ \t]|\r?\n|$)/.test(line);
const isHr = (line: string) => /^ {0,3}((-[ \t]*){3,}|(\*[ \t]*){3,}|(_[ \t]*){3,})\r?\n?$/.test(line);
const isTableLine = (line: string) => /^ {0,3}\|/.test(line);
const isListLine = (line: string) => /^ {0,5}([-*+]|\d{1,9}[.)])[ \t]/.test(line);
const isIndented = (line: string) => /^( {2,}|\t)\S/.test(line);
const isHtmlStart = (line: string) => /^ {0,3}</.test(line);

/** Fence opener: ``` or ~~~ (3+). Returns the fence char + length, or null. */
function fenceOpen(line: string): { char: string; len: number } | null {
  const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
  if (!m) return null;
  return { char: m[1][0], len: m[1].length };
}

function fenceCloses(line: string, open: { char: string; len: number }): boolean {
  const m = /^ {0,3}(`{3,}|~{3,})[ \t]*\r?\n?$/.exec(line);
  return m !== null && m[1][0] === open.char && m[1].length >= open.len;
}

// ---------------------------------------------------------------------------
// Frontmatter prefix — same delimiters frontmatter.ts honors.
// ---------------------------------------------------------------------------

/** Byte length of the leading `--- … ---` frontmatter block (0 when none). */
export function frontmatterPrefixLength(content: string): number {
  const open = /^---\r?\n/.exec(content);
  if (!open) return 0;
  const closeRe = /^---[ \t]*(\r?\n|$)/gm;
  closeRe.lastIndex = open[0].length;
  const close = closeRe.exec(content);
  if (!close) return 0;
  return close.index + close[0].length;
}

// ---------------------------------------------------------------------------
// Split
// ---------------------------------------------------------------------------

export function splitBlocks(content: string): SplitResult {
  let prefix = content.slice(0, frontmatterPrefixLength(content));
  const body = content.slice(prefix.length);
  const lines = linesOf(body);
  let i = 0;

  // Leading blank lines belong to the prefix (exact bytes).
  while (i < lines.length && isBlank(lines[i])) prefix += lines[i++];

  const blocks: MdBlock[] = [];
  while (i < lines.length) {
    const start = i;
    const line = lines[i];
    let kind: BlockKind;
    let locked = false;

    const fence = fenceOpen(line);
    if (fence) {
      // Code fence: consume to the closing fence (or EOF) — blank lines inside
      // the fence are PART of the block, never separators.
      i++;
      while (i < lines.length && !fenceCloses(lines[i], fence)) i++;
      if (i < lines.length) i++; // include the closing fence line
      kind = 'code';
      locked = true;
    } else if (isAtxHeading(line)) {
      i++;
      kind = 'heading';
    } else if (isHr(line)) {
      i++;
      kind = 'hr';
      locked = true;
    } else if (isTableLine(line)) {
      while (i < lines.length && isTableLine(lines[i])) i++;
      kind = 'table';
    } else if (isListLine(line)) {
      // A list run: list items + their indented continuation lines. Ends at a
      // blank line or a non-indented non-list line (bytes stay exact either way).
      while (i < lines.length && !isBlank(lines[i]) && (isListLine(lines[i]) || isIndented(lines[i]))) i++;
      kind = 'list';
    } else if (isHtmlStart(line)) {
      while (i < lines.length && !isBlank(lines[i])) i++;
      kind = 'html';
      locked = true;
    } else {
      // Paragraph: consume until a blank line or an unambiguous block opener.
      // A lone `---`/`===` after text is a SETEXT heading underline and stays
      // inside the paragraph (never re-parsed as an hr or frontmatter).
      i++;
      while (
        i < lines.length &&
        !isBlank(lines[i]) &&
        !fenceOpen(lines[i]) &&
        !isAtxHeading(lines[i]) &&
        !isListLine(lines[i]) &&
        !isTableLine(lines[i])
      ) {
        i++;
      }
      kind = 'paragraph';
    }

    let text = lines.slice(start, i).join('');
    let sep = '';
    const nl = /\r?\n$/.exec(text);
    if (nl) {
      sep = nl[0];
      text = text.slice(0, text.length - nl[0].length);
    }
    while (i < lines.length && isBlank(lines[i])) sep += lines[i++];
    blocks.push({ kind, text, sep, locked });
  }

  return { prefix, blocks };
}

// ---------------------------------------------------------------------------
// Reassemble — plain concatenation (byte-identical for an unedited split).
// ---------------------------------------------------------------------------

export function reassemble(result: SplitResult): string {
  return result.prefix + result.blocks.map((b) => b.text + b.sep).join('');
}

/** The default separator for NEW/moved blocks ("\n\n" = one blank line). */
export const DEFAULT_SEP = '\n\n';

/** Short label for the block stack, e.g. the heading text or a text snippet. */
export function blockLabel(block: MdBlock): string {
  const firstLine = block.text.split(/\r?\n/, 1)[0] ?? '';
  switch (block.kind) {
    case 'heading': {
      return firstLine.replace(/^ {0,3}#{1,6}[ \t]*/, '').replace(/[ \t]+#+[ \t]*$/, '') || 'Heading';
    }
    case 'code': {
      const lang = firstLine.replace(/^ {0,3}(`{3,}|~{3,})[ \t]*/, '').trim();
      return lang ? `Code (${lang})` : 'Code';
    }
    case 'table': {
      const cells = firstLine.split('|').map((c) => c.trim()).filter(Boolean);
      return cells.length ? `Table: ${cells.slice(0, 3).join(' · ')}` : 'Table';
    }
    case 'list': {
      const item = firstLine.replace(/^ {0,5}([-*+]|\d{1,9}[.)])[ \t]+/, '');
      return item ? `List: ${item}` : 'List';
    }
    case 'hr':
      return 'Divider';
    case 'html':
      return 'HTML (raw)';
    default: {
      const t = firstLine.trim();
      return t.length > 42 ? `${t.slice(0, 42)}…` : t || 'Paragraph';
    }
  }
}

// ---------------------------------------------------------------------------
// Sanitized preview rendering (escape-first; generated tags only).
// ---------------------------------------------------------------------------

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Only http(s), site-relative, or fragment link targets survive. */
function safeHref(url: string): string | null {
  const t = url.trim();
  if (/^https?:\/\//i.test(t) || t.startsWith('/') || t.startsWith('#')) return t;
  return null;
}

/** Inline markdown on ALREADY-ESCAPED text: code, bold, italic, links, images. */
function inline(escaped: string): string {
  let out = escaped;
  // Code spans first so their content is never further transformed.
  out = out.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  // Images render as an honest placeholder (the preview never loads remote assets).
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]*)[^)]*\)/g, (_m, alt) => `<em class="pv-img">[image${alt ? `: ${alt}` : ''}]</em>`);
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (_m, label, url) => {
    const href = safeHref(String(url));
    return href ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer" target="_blank">${label}</a>` : String(label);
  });
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/(^|[\s(])_([^_\n]+)_/g, '$1<em>$2</em>');
  return out;
}

function renderHeading(text: string): string {
  const m = /^ {0,3}(#{1,6})[ \t]*/.exec(text);
  const level = m ? m[1].length : 1;
  const body = text.replace(/^ {0,3}#{1,6}[ \t]*/, '').replace(/[ \t]+#+[ \t]*$/, '');
  return `<h${level}>${inline(escapeHtml(body))}</h${level}>`;
}

function renderTable(text: string): string {
  const rows = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const cellsOf = (line: string) =>
    line.replace(/^ {0,3}\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim());
  const isSepRow = (line: string) => /^[ \t|:\-]+$/.test(line) && line.includes('-');
  let html = '<table>';
  let headerDone = false;
  for (let r = 0; r < rows.length; r++) {
    if (isSepRow(rows[r])) {
      headerDone = true;
      continue;
    }
    const tag = !headerDone && r === 0 && rows.some(isSepRow) ? 'th' : 'td';
    html += `<tr>${cellsOf(rows[r]).map((c) => `<${tag}>${inline(escapeHtml(c))}</${tag}>`).join('')}</tr>`;
  }
  return `${html}</table>`;
}

function renderList(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const ordered = /^ {0,5}\d{1,9}[.)]/.test(lines[0] ?? '');
  const tag = ordered ? 'ol' : 'ul';
  const items = lines.map((l) => {
    const indent = (/^ */.exec(l) ?? [''])[0].length;
    const item = l.replace(/^ {0,5}([-*+]|\d{1,9}[.)])[ \t]+/, '').trim();
    const nested = indent >= 2 ? ' class="pv-nested"' : '';
    return `<li${nested}>${inline(escapeHtml(item))}</li>`;
  });
  return `<${tag}>${items.join('')}</${tag}>`;
}

function renderCode(text: string): string {
  const lines = text.split(/\r?\n/);
  // Drop the opening fence; drop the closing fence when present.
  let inner = lines.slice(1);
  if (inner.length > 0 && /^ {0,3}(`{3,}|~{3,})[ \t]*$/.test(inner[inner.length - 1])) {
    inner = inner.slice(0, -1);
  }
  return `<pre><code>${escapeHtml(inner.join('\n'))}</code></pre>`;
}

function renderParagraph(text: string): string {
  const lines = text.split(/\r?\n/);
  // Setext heading: content lines + a final ===/--- underline.
  if (lines.length >= 2 && /^ {0,3}(=+|-+)[ \t]*$/.test(lines[lines.length - 1])) {
    const level = lines[lines.length - 1].trim().startsWith('=') ? 1 : 2;
    const body = lines.slice(0, -1).join(' ');
    return `<h${level}>${inline(escapeHtml(body))}</h${level}>`;
  }
  return `<p>${lines.map((l) => inline(escapeHtml(l))).join('<br/>')}</p>`;
}

/** Sanitized HTML preview of ONE block. */
export function renderBlockHtml(block: MdBlock): string {
  switch (block.kind) {
    case 'heading':
      return renderHeading(block.text);
    case 'table':
      return renderTable(block.text);
    case 'list':
      return renderList(block.text);
    case 'code':
      return renderCode(block.text);
    case 'hr':
      return '<hr/>';
    case 'html':
      // Raw HTML is NEVER injected — shown as escaped source, honestly labeled.
      return `<pre class="pv-raw-html"><code>${escapeHtml(block.text)}</code></pre>`;
    default:
      return renderParagraph(block.text);
  }
}

/** Sanitized HTML preview of the whole document body. */
export function renderPreviewHtml(blocks: MdBlock[]): string {
  return blocks.map((b) => renderBlockHtml(b)).join('\n');
}
