// Website HQ — Pricing & plans data source.
//
// The Pricing screen renders ONLY real pricing data found in the connected
// repo — never sample plans. Two pure helpers (unit-tested):
//   - findPricingFiles(tree)  → pricing-shaped files in the repo listing
//     (pricing/prices/plans/tarifs in the name, or a pricing/ dir)
//   - parsePricingMarkdown(content) → plan rows out of GFM tables (the shape
//     the vbc content repo uses: | Formule | Prix HT | Inclus |), grouped by
//     the nearest heading, with "most chosen"-style badges detected.
// JSON pricing files are parsed too (arrays of {name, price, …}).

export interface PricingPlan {
  name: string;
  price: string;
  detail?: string;
  /** True when the row is marked as the featured plan ("Le plus choisi", "Most popular"). */
  highlighted?: boolean;
}

export interface PricingSection {
  /** Nearest heading above the table, markdown stripped. Null = no heading. */
  heading: string | null;
  plans: PricingPlan[];
}

export interface ParsedPricing {
  sections: PricingSection[];
  /** Currency tokens seen in prices, most frequent first (e.g. ["DH", "€"]). */
  currencyHints: string[];
}

const PRICING_NAME_RE = /(pricing|prices?|plans?|tarifs?|preise)/i;
const PRICING_EXT_RE = /\.(md|mdx|json|ya?ml|ts|js)$/i;

/**
 * Find pricing-shaped files in a repo listing (pure). Ranked: content-ish
 * files (.md/.mdx/.json) before code, shorter paths first.
 */
export function findPricingFiles(files: string[]): string[] {
  const hits = files
    .map((f) => f.replace(/^\/+/, ''))
    .filter((f) => {
      if (f.includes('node_modules/')) return false;
      if (!PRICING_EXT_RE.test(f)) return false;
      const base = f.split('/').pop() ?? '';
      if (PRICING_NAME_RE.test(base)) return true;
      return /(^|\/)pricing\//i.test(f);
    });
  const rank = (f: string) => {
    const ext = f.split('.').pop()?.toLowerCase() ?? '';
    const extRank = ext === 'md' || ext === 'mdx' ? 0 : ext === 'json' ? 1 : ext.startsWith('y') ? 2 : 3;
    return extRank * 1000 + f.split('/').length;
  };
  return hits.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** Strip markdown emphasis/inline-code/links from a table cell. */
function stripMd(cell: string): string {
  return cell
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .trim();
}

const FEATURED_RE = /le plus (?:choisi|populaire)|most (?:popular|chosen)|populaire|recommended/i;
const PRICE_HEADER_RE = /prix|price|tarif|amount|cost|preis|montant/i;

const CURRENCY_TOKEN_RE = /(?:\b(?:MAD|EUR|USD|GBP|DH|CHF)\b|[€$£])/g;

/**
 * Parse pricing plans out of a markdown document's GFM tables (pure).
 * A table is a pricing table when one of its header cells names a price
 * column. Rows map: first column = plan name (featured badge detected),
 * price column = price, remaining columns joined = detail.
 */
export function parsePricingMarkdown(content: string): ParsedPricing {
  const lines = content.split(/\r?\n/);
  const sections: PricingSection[] = [];
  const currencyCount = new Map<string, number>();

  let currentHeading: string | null = null;
  let i = 0;

  const isTableRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
  const splitRow = (l: string) =>
    l
      .trim()
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((c) => c.trim());
  // A GFM separator row: only pipes, colons, dashes and spaces, with dashes present.
  const isSeparator = (l: string) => /^[\s|:-]+$/.test(l) && /-{3,}/.test(l);

  let inCodeFence = false;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence;
      i++;
      continue;
    }
    if (inCodeFence) {
      i++;
      continue;
    }

    const h = line.match(/^#{1,6}\s+(.*)$/);
    if (h) {
      currentHeading = stripMd(h[1]).replace(/\s*→.*$/, '').trim() || null;
      i++;
      continue;
    }

    if (isTableRow(line) && i + 1 < lines.length && isSeparator(lines[i + 1]) && isTableRow(lines[i + 1])) {
      const headers = splitRow(line).map(stripMd);
      const priceCol = headers.findIndex((hc) => PRICE_HEADER_RE.test(hc));
      i += 2; // skip header + separator
      if (priceCol === -1) {
        // Not a pricing table — skip its body.
        while (i < lines.length && isTableRow(lines[i])) i++;
        continue;
      }
      const plans: PricingPlan[] = [];
      while (i < lines.length && isTableRow(lines[i])) {
        const cells = splitRow(lines[i]);
        i++;
        if (cells.length < 2) continue;
        const rawName = cells[0] ?? '';
        const name = stripMd(rawName).replace(/\s*·.*$/, '').trim();
        const price = stripMd(cells[priceCol] ?? '');
        if (!name || !price) continue;
        const detail = cells
          .map((c, idx) => (idx === 0 || idx === priceCol ? '' : stripMd(c)))
          .filter(Boolean)
          .join(' — ');
        const highlighted = FEATURED_RE.test(rawName);
        plans.push({ name, price, ...(detail ? { detail } : {}), ...(highlighted ? { highlighted: true } : {}) });
        for (const tok of price.match(CURRENCY_TOKEN_RE) ?? []) {
          currencyCount.set(tok, (currencyCount.get(tok) ?? 0) + 1);
        }
      }
      if (plans.length > 0) sections.push({ heading: currentHeading, plans });
      continue;
    }

    i++;
  }

  const currencyHints = [...currencyCount.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  return { sections, currencyHints };
}

/**
 * Parse a JSON pricing file (pure): accepts a top-level array of plan objects
 * or an object with a `plans` array. Plan objects need a name-ish and a
 * price-ish field; anything else → empty result (honest "couldn't parse").
 */
export function parsePricingJson(content: string): ParsedPricing {
  const empty: ParsedPricing = { sections: [], currencyHints: [] };
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    return empty;
  }
  const arr = Array.isArray(data)
    ? data
    : typeof data === 'object' && data !== null && Array.isArray((data as Record<string, unknown>).plans)
      ? ((data as Record<string, unknown>).plans as unknown[])
      : null;
  if (!arr) return empty;

  const plans: PricingPlan[] = [];
  const currencyCount = new Map<string, number>();
  for (const raw of arr) {
    if (typeof raw !== 'object' || raw === null) continue;
    const o = raw as Record<string, unknown>;
    const name = typeof o.name === 'string' ? o.name : typeof o.title === 'string' ? o.title : '';
    const priceRaw = o.price ?? o.amount ?? o.cost;
    const price =
      typeof priceRaw === 'string' ? priceRaw : typeof priceRaw === 'number' ? String(priceRaw) : '';
    if (!name || !price) continue;
    const currency = typeof o.currency === 'string' ? o.currency : '';
    const detail =
      typeof o.description === 'string' ? o.description : typeof o.detail === 'string' ? o.detail : '';
    const priceLabel = currency ? `${price} ${currency}` : price;
    plans.push({
      name,
      price: priceLabel,
      ...(detail ? { detail } : {}),
      ...(o.popular === true || o.highlighted === true ? { highlighted: true } : {}),
    });
    for (const tok of priceLabel.match(CURRENCY_TOKEN_RE) ?? []) {
      currencyCount.set(tok, (currencyCount.get(tok) ?? 0) + 1);
    }
  }
  if (plans.length === 0) return empty;
  return {
    sections: [{ heading: null, plans }],
    currencyHints: [...currencyCount.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t),
  };
}

/** Dispatch by extension. Unknown/opaque formats → empty (honest state). */
export function parsePricingFile(path: string, content: string): ParsedPricing {
  if (/\.(md|mdx)$/i.test(path)) return parsePricingMarkdown(content);
  if (/\.json$/i.test(path)) return parsePricingJson(content);
  return { sections: [], currencyHints: [] };
}
