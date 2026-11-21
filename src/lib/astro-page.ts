// Website HQ — Astro PAGE engine for the component-page builder (pure, no deps).
//
// Sibling to md-blocks.ts, for .astro pages instead of markdown. The same law
// holds: ROUND-TRIP INTEGRITY IS SACRED — `serializeAstroPage(parseAstroPage(x))`
// must be BYTE-IDENTICAL to `x` for any input. Every byte of the file lands in
// exactly one bucket and reassembly is a plain concatenation.
//
// A theme page (e.g. astro-site/src/pages/index.astro) is:
//
//   ---frontmatter script---      (locked raw: imports, server JS)
//   <leading raw>                 (e.g. "\n\n<PageLayout>\n  <main …>\n  ")
//   <Hero />                      ─┐
//   <Integration />                │ the ORDERED SECTION LIST — the builder's
//   …                              │ structural blocks (reorder / remove /
//   <CTA />                       ─┘ comment / add)
//   <trailing raw>                (e.g. "\n  </main>\n</PageLayout>\n\n<style…>")
//
// We find the SECTION REGION (the run of top-level self-contained component
// tags inside the layout) and split it into `component` blocks; everything
// before/after that region is kept as locked `raw` blocks, verbatim. Comment
// toggling wraps/unwraps a component in `<!-- … -->` without touching any byte
// of the component's own text.

export type AstroBlockKind = 'frontmatter' | 'component' | 'raw';

export interface AstroBlock {
  kind: AstroBlockKind;
  /** Exact source text of the block (no trailing separator). */
  text: string;
  /** Exact whitespace/newlines that follow this block before the next. */
  sep: string;
  /** Locked blocks (frontmatter, raw HTML/style) are edited as raw text only. */
  locked: boolean;
  /** For `component` blocks: the tag name, e.g. "Hero". */
  name?: string;
  /** For `component` blocks: true when wrapped in an HTML comment (disabled). */
  disabled?: boolean;
}

export interface AstroPage {
  blocks: AstroBlock[];
}

// ---------------------------------------------------------------------------
// Frontmatter
// ---------------------------------------------------------------------------

/** Byte length of the leading `---\n … \n---` script fence (0 when none). */
export function frontmatterScriptLength(content: string): number {
  const open = /^---[ \t]*\r?\n/.exec(content);
  if (!open) return 0;
  const closeRe = /^---[ \t]*(\r?\n|$)/gm;
  closeRe.lastIndex = open[0].length;
  const close = closeRe.exec(content);
  if (!close) return 0;
  return close.index + close[0].length;
}

// ---------------------------------------------------------------------------
// Component-tag scanner
// ---------------------------------------------------------------------------

/**
 * A top-level section component: a capitalised tag that is either self-closing
 * (`<Hero />`) or a balanced open/close pair (`<Hero>…</Hero>`) with the SAME
 * name, nested-aware. Returns the match end index (exclusive) or null.
 *
 * `start` must point at the `<` (optionally `<!--` for a disabled one is handled
 * by the caller). Only components whose body has no further top-level component
 * siblings are treated atomically — the homepage uses self-closing tags, so the
 * common path is the self-closing branch; the paired branch is for robustness.
 */
interface TagMatch {
  name: string;
  /** End of the whole match (after `/>` or after `</Name>`). */
  end: number;
  /** True for a balanced open/close pair. */
  paired: boolean;
  /** For paired tags: the body range (after `>` … before `</Name>`). */
  innerStart?: number;
  innerEnd?: number;
}

function matchComponentTag(s: string, start: number): TagMatch | null {
  // Opening tag: <Name ...attrs...> or <Name ... />
  const openRe = /^<([A-Z][A-Za-z0-9]*)(\s[^<>]*?|\s*)?(\/?)>/;
  const m = openRe.exec(s.slice(start));
  if (!m) return null;
  const name = m[1];
  const selfClosing = m[3] === '/';
  const openEnd = start + m[0].length;
  if (selfClosing) return { name, end: openEnd, paired: false };

  // Paired tag — walk forward counting same-name open/close, nesting-aware.
  const openTag = new RegExp(`<${name}(?:\\s[^<>]*?|\\s*)?(\\/?)>`, 'g');
  const closeTag = new RegExp(`</${name}\\s*>`, 'g');
  let depth = 1;
  let i = openEnd;
  while (i < s.length) {
    openTag.lastIndex = i;
    closeTag.lastIndex = i;
    const nextOpen = openTag.exec(s);
    const nextClose = closeTag.exec(s);
    if (!nextClose) return null; // unbalanced → not a clean component
    if (nextOpen && nextOpen.index < nextClose.index) {
      if (nextOpen[1] !== '/') depth++;
      i = nextOpen.index + nextOpen[0].length;
    } else {
      depth--;
      const end = nextClose.index + nextClose[0].length;
      if (depth === 0) {
        return { name, end, paired: true, innerStart: openEnd, innerEnd: nextClose.index };
      }
      i = end;
    }
  }
  return null;
}

/** True when a `<!-- … -->` comment wraps exactly one component tag + ws. */
function matchDisabledComponent(
  s: string,
  start: number,
): { name: string; end: number } | null {
  if (!s.startsWith('<!--', start)) return null;
  const closeIdx = s.indexOf('-->', start + 4);
  if (closeIdx === -1) return null;
  const inner = s.slice(start + 4, closeIdx);
  const trimmed = inner.replace(/^\s+/, '');
  const lead = inner.length - trimmed.length;
  const tag = matchComponentTag(inner, lead);
  if (!tag) return null;
  // The comment must hold ONLY that tag (plus surrounding whitespace).
  if (inner.slice(tag.end).trim() !== '') return null;
  return { name: tag.name, end: closeIdx + 3 };
}

// ---------------------------------------------------------------------------
// Parse
// ---------------------------------------------------------------------------

const WS_AFTER = /^[ \t]*\r?\n?[ \t]*/;

export function parseAstroPage(content: string): AstroPage {
  const blocks: AstroBlock[] = [];
  const fmLen = frontmatterScriptLength(content);

  if (fmLen > 0) {
    // Frontmatter block; its separator absorbs the whitespace that follows.
    let text = content.slice(0, fmLen);
    let rest = content.slice(fmLen);
    const ws = WS_AFTER.exec(rest);
    const sep = ws ? ws[0] : '';
    blocks.push({ kind: 'frontmatter', text, sep, locked: true });
    return parseBody(content, fmLen + sep.length, blocks);
  }
  return parseBody(content, 0, blocks);
}

function parseBody(content: string, from: number, blocks: AstroBlock[]): AstroPage {
  let i = from;
  let rawStart = from;

  const flushRaw = (upto: number) => {
    if (upto <= rawStart) return;
    blocks.push({ kind: 'raw', text: content.slice(rawStart, upto), sep: '', locked: true });
  };

  while (i < content.length) {
    const ch = content[i];

    if (ch === '<') {
      // Disabled (comment-wrapped) component → one block.
      const dis = matchDisabledComponent(content, i);
      if (dis) {
        flushRaw(i);
        const sep = sepAfter(content, dis.end);
        blocks.push({
          kind: 'component', text: content.slice(i, dis.end), sep,
          locked: false, name: dis.name, disabled: true,
        });
        i = dis.end + sep.length;
        rawStart = i;
        continue;
      }
      if (content[i + 1] !== '/' && content[i + 1] !== '!') {
        const tag = matchComponentTag(content, i);
        if (tag) {
          // A WRAPPER component (its body contains further section components,
          // e.g. <PageLayout>…<Hero/>…</PageLayout>) is NOT an atomic block —
          // we descend: its open tag + closing tag stay raw, its inner section
          // list becomes the editable blocks. A LEAF component (no nested
          // component tags) is one atomic block.
          if (tag.paired && hasNestedComponent(content, tag.innerStart!, tag.innerEnd!)) {
            flushRaw(tag.innerStart!); // open tag joins the preceding raw run
            rawStart = tag.innerStart!;
            // recurse over the body; close tag + after become raw afterwards.
            i = tag.innerStart!;
            // Parse inner region, then continue the outer loop from innerEnd.
            const inner = parseBody(content.slice(0, tag.innerEnd!), tag.innerStart!, []);
            // Re-emit: flush nothing (rawStart already at innerStart), push inner blocks.
            // We instead inline-process to keep offsets simple:
            for (const b of inner.blocks) blocks.push(b);
            rawStart = tag.innerEnd!;
            i = tag.innerEnd!;
            continue;
          }
          flushRaw(i);
          const sep = sepAfter(content, tag.end);
          blocks.push({
            kind: 'component', text: content.slice(i, tag.end), sep,
            locked: false, name: tag.name, disabled: false,
          });
          i = tag.end + sep.length;
          rawStart = i;
          continue;
        }
      }
    }
    i++;
  }
  flushRaw(content.length);
  return { blocks };
}

function sepAfter(content: string, at: number): string {
  const ws = WS_AFTER.exec(content.slice(at));
  return ws ? ws[0] : '';
}

/** Does [from,to) contain any top-level section component tag? */
function hasNestedComponent(content: string, from: number, to: number): boolean {
  let i = from;
  while (i < to) {
    if (content[i] === '<' && content[i + 1] !== '/' && content[i + 1] !== '!') {
      const tag = matchComponentTag(content, i);
      if (tag && tag.end <= to) return true;
    }
    if (content[i] === '<' && content[i + 1] === '!') {
      const dis = matchDisabledComponent(content, i);
      if (dis && dis.end <= to) return true;
    }
    i++;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Serialize — plain concatenation (byte-identical for an unedited parse).
// ---------------------------------------------------------------------------

export function serializeAstroPage(page: AstroPage): string {
  return page.blocks.map((b) => b.text + b.sep).join('');
}

/** The default separator inserted before an ADDED component block. */
export const DEFAULT_COMPONENT_SEP = '\n    ';

// ---------------------------------------------------------------------------
// Section operations — all preserve bytes outside the touched block.
// ---------------------------------------------------------------------------

/** Indices (into page.blocks) of the editable section component blocks. */
export function sectionIndices(page: AstroPage): number[] {
  const out: number[] = [];
  page.blocks.forEach((b, i) => {
    if (b.kind === 'component') out.push(i);
  });
  return out;
}

/** Toggle a component block between enabled and HTML-commented (disabled). */
export function toggleCommentBlock(block: AstroBlock): void {
  if (block.kind !== 'component') return;
  if (block.disabled) {
    const m = /^<!--\s*([\s\S]*?)\s*-->$/.exec(block.text);
    if (m) {
      block.text = m[1];
      block.disabled = false;
    }
  } else {
    block.text = `<!-- ${block.text} -->`;
    block.disabled = true;
  }
}

// ---------------------------------------------------------------------------
// Component discovery — "add a section" picks from components that exist.
// ---------------------------------------------------------------------------

/**
 * The set of component names IMPORTED in the page frontmatter (so "add a
 * section" offers things the page already knows how to render), mapped to the
 * tag the user would insert. We parse `import Name from "...";` lines.
 */
export function importedComponents(content: string): string[] {
  const fmLen = frontmatterScriptLength(content);
  const fm = content.slice(0, fmLen);
  const names: string[] = [];
  const re = /^\s*import\s+([A-Z][A-Za-z0-9]*)\s+from\s+["'][^"']*\.astro["'];?\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(fm)) !== null) names.push(m[1]);
  return names;
}
