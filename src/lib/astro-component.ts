// Website HQ — per-SECTION content editor for .astro component pages (pure).
//
// Given a section component's SOURCE (astro-site/src/components/Hero.astro), this
// resolves where its editable TEXT lives and exposes it as labelled fields that
// rewrite ONLY the one string literal they back — every other byte is preserved
// (the same byte-safety contract as md-blocks / astro-page). Honest by design:
// if a component's content model isn't one we can safely edit, we say so rather
// than silently showing nothing.
//
// The real theme (virtus-ai-agency) uses two models, detected in order:
//
//   inline-i18n  — the component holds `const T = { en: {...}, fr: {...}, … };`
//                  and interpolates `{t.key}` in the markup. The editable copy
//                  IS the string values of the default-locale (`en`) object.
//                  This covers the large majority of sections (Integration,
//                  WhatWeDo, Vision, Testimonial, Features, WhoWeAre,
//                  OurApproach, FAQ, CTA, …).
//
//   section-fragment — the component calls `section("<frag-id>", { from: to, … })`
//                  loading public/lib-frags/<frag-id>.html, then overrides copy
//                  via the replacement map. The editable copy is the PLAIN-TEXT
//                  replacement values (HTML/class/url swaps are skipped). This
//                  covers the Hero.
//
//   none         — no recognised source → the UI shows an honest "content source
//                  not detected — edit raw" note and the section stays
//                  structural-only.

export type ContentModel = 'inline-i18n' | 'section-fragment' | 'none';

export interface ContentField {
  /** Stable id used to apply edits, e.g. "T.en.heading" or "repl.3". */
  id: string;
  /** Human label for the field, e.g. "heading" or the from-key snippet. */
  label: string;
  /** Current editable text. */
  value: string;
  /** Byte offset range in the source of the literal's INNER text. */
  start: number;
  end: number;
  /** The quote char the literal uses, so re-escaping matches the original. */
  quote: '"' | "'" | '`';
}

export interface ComponentContent {
  model: ContentModel;
  /** The locale whose object is exposed (inline-i18n only). */
  locale?: string;
  /** The fragment id, when section-fragment. */
  fragmentId?: string;
  fields: ContentField[];
  /** Honest note shown to the user when model === 'none'. */
  note?: string;
}

// ---------------------------------------------------------------------------
// String-literal helpers (JS source level)
// ---------------------------------------------------------------------------

/** Unescape a JS string literal body for a given quote char. */
export function unescapeJsString(body: string, quote: '"' | "'" | '`'): string {
  return body.replace(/\\([\s\S])/g, (_m, c: string) => {
    switch (c) {
      case 'n': return '\n';
      case 't': return '\t';
      case 'r': return '\r';
      case '\\': return '\\';
      case '"': return '"';
      case "'": return "'";
      case '`': return '`';
      case '$': return quote === '`' ? '$' : '\\$';
      case '\n': return ''; // line continuation
      default: return c;
    }
  });
}

/** Escape a plain string for insertion back into a JS literal of `quote`. */
export function escapeJsString(value: string, quote: '"' | "'" | '`'): string {
  let out = value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
  if (quote === '`') {
    out = out.replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
  } else {
    out = out.split(quote).join('\\' + quote);
  }
  return out;
}

/**
 * Scan a string literal starting at `s[open]` (a quote char). Returns the inner
 * text range [start,end) (exclusive of quotes) + the quote, honouring escapes.
 * Returns null if not a well-formed single-line-ish literal we can edit.
 */
function scanLiteral(
  s: string,
  open: number,
): { start: number; end: number; quote: '"' | "'" | '`' } | null {
  const q = s[open];
  if (q !== '"' && q !== "'" && q !== '`') return null;
  let i = open + 1;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === q) return { start: open + 1, end: i, quote: q };
    // Only template literals may legally span newlines.
    if (c === '\n' && q !== '`') return null;
    i++;
  }
  return null;
}

// ---------------------------------------------------------------------------
// inline-i18n: `const T = { en: { key: "value", … }, fr: {…}, … };`
// ---------------------------------------------------------------------------

/** Find `const <NAME> = {` and return the index just after the `{`, or -1. */
function findI18nObjectOpen(src: string): { name: string; brace: number } | null {
  const re = /\bconst\s+(T|HERO|COPY|CONTENT)\s*=\s*\{/g;
  const m = re.exec(src);
  if (!m) return null;
  return { name: m[1], brace: m.index + m[0].length - 1 };
}

/** Match the balanced `{…}` starting at `s[open]` (open is the `{`). */
function matchBraces(s: string, open: number): number {
  let depth = 0;
  let i = open;
  while (i < s.length) {
    const c = s[i];
    if (c === '"' || c === "'" || c === '`') {
      const lit = scanLiteral(s, i);
      if (lit) {
        i = lit.end + 1;
        continue;
      }
    }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

/**
 * Within an object body `s[bodyStart..bodyEnd)`, find top-level `key: "value"`
 * entries whose value is a STRING literal. Nested objects/arrays are skipped
 * (their own string values are not top-level here). Returns fields with source
 * offsets relative to `s`.
 */
function scanStringEntries(
  s: string,
  bodyStart: number,
  bodyEnd: number,
  idPrefix: string,
): ContentField[] {
  const fields: ContentField[] = [];
  let i = bodyStart;
  while (i < bodyEnd) {
    const c = s[i];
    // Skip whitespace / commas.
    if (/\s|,/.test(c)) {
      i++;
      continue;
    }
    // A nested object/array value — skip it wholesale (not a top-level string).
    if (c === '{') {
      i = matchBraces(s, i) + 1;
      continue;
    }
    if (c === '[') {
      // skip to matching ]
      let depth = 0;
      while (i < bodyEnd) {
        if (s[i] === '[') depth++;
        else if (s[i] === ']') {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        } else if (s[i] === '"' || s[i] === "'" || s[i] === '`') {
          const lit = scanLiteral(s, i);
          if (lit) {
            i = lit.end;
          }
        }
        i++;
      }
      continue;
    }
    // Parse a key — identifier or quoted.
    let key = '';
    let keyEnd = i;
    if (c === '"' || c === "'") {
      const lit = scanLiteral(s, i);
      if (!lit) {
        i++;
        continue;
      }
      key = s.slice(lit.start, lit.end);
      keyEnd = lit.end + 1;
    } else if (/[A-Za-z0-9_$]/.test(c)) {
      const km = /^[A-Za-z0-9_$]+/.exec(s.slice(i));
      key = km ? km[0] : '';
      keyEnd = i + key.length;
    } else {
      i++;
      continue;
    }
    // Expect `:` then a value.
    let j = keyEnd;
    while (j < bodyEnd && /\s/.test(s[j])) j++;
    if (s[j] !== ':') {
      i = keyEnd;
      continue;
    }
    j++;
    while (j < bodyEnd && /\s/.test(s[j])) j++;
    const vc = s[j];
    if (vc === '"' || vc === "'" || vc === '`') {
      const lit = scanLiteral(s, j);
      if (lit) {
        fields.push({
          id: `${idPrefix}.${key}`,
          label: key,
          value: unescapeJsString(s.slice(lit.start, lit.end), lit.quote),
          start: lit.start,
          end: lit.end,
          quote: lit.quote,
        });
        i = lit.end + 1;
        continue;
      }
      i = j + 1;
      continue;
    }
    if (vc === '{') {
      i = matchBraces(s, j) + 1;
      continue;
    }
    // other value kinds (numbers, identifiers) — skip to next comma/brace
    i = j;
    while (i < bodyEnd && s[i] !== ',' && s[i] !== '}') i++;
  }
  return fields;
}

/**
 * Parse the default-locale object out of an inline-i18n component.
 * `preferLocale` picks which locale's object to expose (default "en", else the
 * first locale key present).
 */
function parseInlineI18n(src: string, preferLocale = 'en'): ComponentContent | null {
  const found = findI18nObjectOpen(src);
  if (!found) return null;
  const rootEnd = matchBraces(src, found.brace);
  if (rootEnd === -1) return null;

  // Locale keys at the top level of T.
  const localeFields = scanLocaleKeys(src, found.brace + 1, rootEnd);
  if (localeFields.length === 0) {
    // Flat object (no locale nesting) — expose its string entries directly.
    const fields = scanStringEntries(src, found.brace + 1, rootEnd, found.name);
    if (fields.length === 0) return null;
    return { model: 'inline-i18n', fields };
  }
  const chosen =
    localeFields.find((l) => l.key === preferLocale) ??
    localeFields.find((l) => l.key === 'en') ??
    localeFields[0];
  const fields = scanStringEntries(
    src,
    chosen.bodyStart,
    chosen.bodyEnd,
    `${found.name}.${chosen.key}`,
  );
  if (fields.length === 0) return null;
  return { model: 'inline-i18n', locale: chosen.key, fields };
}

/** Top-level `localeKey: { … }` entries of the i18n root object. */
function scanLocaleKeys(
  s: string,
  bodyStart: number,
  bodyEnd: number,
): Array<{ key: string; bodyStart: number; bodyEnd: number }> {
  const out: Array<{ key: string; bodyStart: number; bodyEnd: number }> = [];
  let i = bodyStart;
  while (i < bodyEnd) {
    const c = s[i];
    if (/\s|,/.test(c)) {
      i++;
      continue;
    }
    let key = '';
    let keyEnd = i;
    if (c === '"' || c === "'") {
      const lit = scanLiteral(s, i);
      if (!lit) break;
      key = s.slice(lit.start, lit.end);
      keyEnd = lit.end + 1;
    } else if (/[A-Za-z0-9_$-]/.test(c)) {
      const km = /^[A-Za-z0-9_$-]+/.exec(s.slice(i));
      key = km ? km[0] : '';
      keyEnd = i + key.length;
    } else {
      i++;
      continue;
    }
    let j = keyEnd;
    while (j < bodyEnd && /\s/.test(s[j])) j++;
    if (s[j] !== ':') {
      i = keyEnd + 1;
      continue;
    }
    j++;
    while (j < bodyEnd && /\s/.test(s[j])) j++;
    if (s[j] === '{') {
      const close = matchBraces(s, j);
      if (close === -1) break;
      out.push({ key, bodyStart: j + 1, bodyEnd: close });
      i = close + 1;
    } else {
      // non-object value at the root → not locale-nested
      return [];
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// section-fragment: `section("<id>", { "from": "to", … })`
// ---------------------------------------------------------------------------

function parseSectionFragment(src: string): ComponentContent | null {
  const call = /\bsection\(\s*(["'])([^"']+)\1\s*,\s*\{/.exec(src);
  if (!call) return null;
  const fragmentId = call[2];
  const brace = call.index + call[0].length - 1;
  const close = matchBraces(src, brace);
  if (close === -1) return { model: 'section-fragment', fragmentId, fields: [] };

  // Each entry is `"<from>": "<to>"`. We expose the TO value when it's plain
  // text (headline/subcopy/labels), and skip HTML/class/url swaps so a content
  // editor can't break markup.
  const fields: ContentField[] = [];
  let i = brace + 1;
  let n = 0;
  while (i < close) {
    const c = src[i];
    if (/\s|,/.test(c)) {
      i++;
      continue;
    }
    // key literal
    if (c !== '"' && c !== "'" && c !== '`') {
      i++;
      continue;
    }
    const keyLit = scanLiteral(src, i);
    if (!keyLit) {
      i++;
      continue;
    }
    const fromText = unescapeJsString(src.slice(keyLit.start, keyLit.end), keyLit.quote);
    let j = keyLit.end + 1;
    while (j < close && /\s/.test(src[j])) j++;
    if (src[j] !== ':') {
      i = keyLit.end + 1;
      continue;
    }
    j++;
    while (j < close && /\s/.test(src[j])) j++;
    const vq = src[j];
    if (vq === '"' || vq === "'" || vq === '`') {
      const valLit = scanLiteral(src, j);
      if (valLit) {
        const toText = unescapeJsString(src.slice(valLit.start, valLit.end), valLit.quote);
        // Expose only plain-text replacement values (skip HTML / class / asset swaps).
        if (isPlainTextSwap(fromText, toText)) {
          fields.push({
            id: `repl.${n}`,
            label: fromText.length > 40 ? fromText.slice(0, 40) + '…' : fromText,
            value: toText,
            start: valLit.start,
            end: valLit.end,
            quote: valLit.quote,
          });
        }
        n++;
        i = valLit.end + 1;
        continue;
      }
    }
    // value is an identifier/template/expr — skip to next comma at this depth
    i = j;
    while (i < close && src[i] !== ',') {
      if (src[i] === '{' ) i = matchBraces(src, i);
      i++;
    }
  }
  return { model: 'section-fragment', fragmentId, fields };
}

/** A replacement is editable prose when neither side looks like markup/assets. */
function isPlainTextSwap(from: string, to: string): boolean {
  const markupish = (s: string) =>
    /[<>]/.test(s) || /class=|href=|src=|\.svg|\.webp|\.png|\.jpg|\.mp4|style=/i.test(s);
  if (markupish(from) || markupish(to)) return false;
  if (to.trim() === '') return false;
  return true;
}

// ---------------------------------------------------------------------------
// Public: detect + parse a component's editable content
// ---------------------------------------------------------------------------

export function parseComponentContent(src: string, preferLocale = 'en'): ComponentContent {
  const i18n = parseInlineI18n(src, preferLocale);
  if (i18n) return i18n;
  const frag = parseSectionFragment(src);
  if (frag) {
    if (frag.fields.length === 0) {
      return {
        ...frag,
        note:
          `This section loads fragment "${frag.fragmentId}" but its editable text is set ` +
          `through HTML/asset replacements only — edit the component or fragment directly.`,
      };
    }
    return frag;
  }
  return {
    model: 'none',
    fields: [],
    note: 'Content source not detected for this section — edit the component source as raw text.',
  };
}

/**
 * Apply field edits to the component source. `edits` maps field id → new value.
 * Only the backing string literals are rewritten; all other bytes are kept.
 * Offsets are taken from the ORIGINAL parse, so edits are applied right-to-left.
 */
export function applyContentEdits(
  src: string,
  fields: ContentField[],
  edits: Record<string, string>,
): string {
  const touched = fields
    .filter((f) => edits[f.id] !== undefined && edits[f.id] !== f.value)
    .sort((a, b) => b.start - a.start); // right-to-left keeps earlier offsets valid
  let out = src;
  for (const f of touched) {
    const escaped = escapeJsString(edits[f.id], f.quote);
    out = out.slice(0, f.start) + escaped + out.slice(f.end);
  }
  return out;
}

/** Resolve a component's import specifier from the page source, e.g. Hero →
 *  "../components/Hero.astro" (the raw specifier, relative to the page dir). */
export function componentImportPath(pageSource: string, name: string): string | null {
  const re = new RegExp(
    `import\\s+${name}\\s+from\\s+["']([^"']+\\.astro)["']`,
  );
  const m = re.exec(pageSource);
  return m ? m[1] : null;
}

/**
 * Resolve a component's REPO-RELATIVE path from the page's repo path + the
 * import specifier. Only relative specifiers (./ ../) are resolvable to a repo
 * file; bare/aliased imports return null (we can't know their on-disk path).
 *   resolveComponentRepoPath("astro-site/src/pages/index.astro", "../components/Hero.astro")
 *     → "astro-site/src/components/Hero.astro"
 */
export function resolveComponentRepoPath(
  pageRepoPath: string,
  specifier: string,
): string | null {
  if (!specifier.startsWith('.')) return null;
  const dir = pageRepoPath.split('/').slice(0, -1);
  const parts = specifier.split('/');
  const stack = [...dir];
  for (const p of parts) {
    if (p === '.' || p === '') continue;
    if (p === '..') {
      if (stack.length === 0) return null;
      stack.pop();
    } else {
      stack.push(p);
    }
  }
  return stack.join('/');
}
