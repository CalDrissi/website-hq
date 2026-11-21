// Website HQ — Markets & languages data source.
//
// Renders ONLY what is really there, from two honest sources:
//   1. The connected repo tree — locale-shaped layouts we can detect:
//        src/pages/<code>/…        (Astro per-locale routes)
//        content/markets/<code>.*  (market overlay files)
//        locales/<code>.* or src/locales/<code>.* (translation bundles)
//        src/i18n/* or astro i18n config files    (evidence only)
//   2. The LIVE production site — homepage hreflang alternates + HEAD probes
//      of locale paths (/fr, /en, …).
// When neither source shows locales, the screen shows a true empty state.

export interface RepoLocale {
  /** Lowercased locale code, e.g. "fr", "en", "fr-fr". */
  code: string;
  /** Repo evidence for this locale (first matching path). */
  evidence: string;
  /** Number of page-ish files under the locale dir, when derivable. */
  pageCount?: number;
}

/** ISO-639-1 codes we accept as locale dir/file names (plus code-REGION). */
const LOCALE_CODE_RE = /^[a-z]{2}(?:[-_][a-z]{2})?$/i;

// Common two-letter words that are NOT locales but show up as dir names.
const NOT_LOCALES = new Set(['js', 'ts', 'ui', 'db', 'md', 'io', 'qa', 'ci']);

function isLocaleCode(s: string): boolean {
  return LOCALE_CODE_RE.test(s) && !NOT_LOCALES.has(s.toLowerCase());
}

const PAGE_EXT_RE = /\.(astro|md|mdx|html|tsx|jsx|vue|svelte)$/i;

/**
 * Detect locale structure from a repo file listing (pure). Dedupes by code;
 * counts pages under per-locale route dirs.
 */
export function detectRepoLocales(files: string[]): RepoLocale[] {
  const found = new Map<string, RepoLocale>();
  const pageCounts = new Map<string, number>();

  const add = (codeRaw: string, evidence: string) => {
    const code = codeRaw.toLowerCase().replace('_', '-');
    if (!found.has(code)) found.set(code, { code, evidence });
  };

  for (const raw of files) {
    const f = raw.replace(/^\/+/, '');

    // Astro/Next per-locale route dirs: src/pages/fr/…, app/fr/…, pages/fr/…
    const routeDir = f.match(/^(?:src\/pages|app|pages)\/([^/]+)\/(.+)$/);
    if (routeDir && isLocaleCode(routeDir[1])) {
      add(routeDir[1], f);
      if (PAGE_EXT_RE.test(routeDir[2])) {
        const code = routeDir[1].toLowerCase().replace('_', '-');
        pageCounts.set(code, (pageCounts.get(code) ?? 0) + 1);
      }
      continue;
    }

    // Market overlay files: content/markets/fr.ts, src/content/markets/de.json …
    const market = f.match(/^(?:src\/)?content\/markets\/([^/.]+)\.[a-z]+$/i);
    if (market && isLocaleCode(market[1])) {
      add(market[1], f);
      continue;
    }

    // Translation bundles: locales/fr.json, src/locales/fr/…, i18n/fr.yml …
    const bundle = f.match(/^(?:src\/)?(?:locales|i18n|translations)\/([^/.]+)(?:\.[a-z]+|\/)/i);
    if (bundle && isLocaleCode(bundle[1])) {
      add(bundle[1], f);
      continue;
    }

    // Per-locale content collections: src/content/<collection>/fr/…
    const coll = f.match(/^src\/content\/[^/]+\/([^/]+)\/.+$/);
    if (coll && isLocaleCode(coll[1])) {
      add(coll[1], f);
      continue;
    }
  }

  const out = [...found.values()];
  for (const loc of out) {
    const count = pageCounts.get(loc.code);
    if (count) loc.pageCount = count;
  }
  return out.sort((a, b) => a.code.localeCompare(b.code));
}

/** True when the repo has i18n config evidence (astro.config i18n, i18n dirs). */
export function hasI18nConfig(files: string[]): string | null {
  for (const raw of files) {
    const f = raw.replace(/^\/+/, '');
    if (/^(?:src\/)?i18n\//i.test(f)) return f;
    if (/^(?:src\/)?(?:i18n|locales)\.(?:ts|js|json|ya?ml)$/i.test(f)) return f;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Live-site probing
// ---------------------------------------------------------------------------

export interface HreflangLink {
  lang: string;
  href: string;
}

/** Parse <link rel="alternate" hreflang="…" href="…"> tags out of HTML (pure). */
export function parseHreflang(html: string): HreflangLink[] {
  const out: HreflangLink[] = [];
  const linkRe = /<link\b[^>]*>/gi;
  for (const m of html.match(linkRe) ?? []) {
    if (!/rel\s*=\s*["']?alternate["']?/i.test(m)) continue;
    const lang = m.match(/hreflang\s*=\s*["']([^"']+)["']/i)?.[1];
    const href = m.match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
    if (lang && href) out.push({ lang: lang.toLowerCase(), href });
  }
  return out;
}

/** Extract <html lang="…"> (pure). */
export function parseHtmlLang(html: string): string | null {
  return html.match(/<html\b[^>]*\blang\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? null;
}

export interface LiveLocale {
  /** hreflang code ("fr", "en", "x-default") or probed path code. */
  lang: string;
  /** Absolute URL this locale lives at. */
  url: string;
  /** Path component, e.g. "/fr". */
  path: string;
  /** HTTP status of a direct probe (0 = probe failed). */
  httpStatus: number;
  /** True when the locale was announced via hreflang on the homepage. */
  inHreflang: boolean;
}

export interface LiveMarketAudit {
  fetched: boolean;
  error?: string;
  /** Final URL of the homepage after redirects. */
  finalUrl?: string;
  /** Where "/" redirects to (path), when it does — the de-facto default market. */
  rootRedirectsTo?: string;
  htmlLang?: string | null;
  hreflang: HreflangLink[];
  /** True when hreflang includes x-default. */
  hasXDefault: boolean;
  locales: LiveLocale[];
}

/** Locale paths we probe even when hreflang doesn't announce them. */
export const PROBE_CODES = ['en', 'fr', 'de', 'es', 'it', 'nl', 'pt', 'ar'];

/**
 * Audit the LIVE site's market/locale reality: fetch the homepage (following
 * redirects), read hreflang + <html lang>, then HEAD-probe each hreflang URL
 * plus the common /xx paths. Real fetches only; errors are surfaced, never
 * swallowed into fake rows.
 */
export async function auditLiveMarkets(siteUrl: string): Promise<LiveMarketAudit> {
  const empty: LiveMarketAudit = { fetched: false, hreflang: [], hasXDefault: false, locales: [] };
  let origin: string;
  try {
    origin = new URL(siteUrl.includes('://') ? siteUrl : `https://${siteUrl}`).origin;
  } catch {
    return { ...empty, error: `Invalid site URL: ${siteUrl}` };
  }

  // 1. Where does "/" go? (no-follow probe for the redirect target)
  let rootRedirectsTo: string | undefined;
  try {
    const head = await fetch(origin + '/', {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    const loc = head.headers.get('location');
    if (head.status >= 300 && head.status < 400 && loc) {
      try {
        rootRedirectsTo = new URL(loc, origin).pathname;
      } catch {
        rootRedirectsTo = loc;
      }
    }
  } catch {
    /* root probe is best-effort; the full GET below reports real errors */
  }

  // 2. Homepage HTML (follow redirects) for hreflang + lang.
  let html = '';
  let finalUrl: string | undefined;
  try {
    const res = await fetch(origin + '/', {
      redirect: 'follow',
      signal: AbortSignal.timeout(15_000),
      headers: { accept: 'text/html', 'user-agent': 'website-hq-markets-audit' },
    });
    finalUrl = res.url;
    if (!res.ok) {
      return { ...empty, error: `Homepage fetch returned HTTP ${res.status}.`, rootRedirectsTo, finalUrl };
    }
    html = await res.text();
  } catch (err) {
    return { ...empty, error: `Homepage fetch failed: ${(err as Error).message}`, rootRedirectsTo };
  }

  const hreflang = parseHreflang(html);
  const htmlLang = parseHtmlLang(html);
  const hasXDefault = hreflang.some((h) => h.lang === 'x-default');

  // 3. Probe locale paths: every hreflang URL + common /xx codes.
  const targets = new Map<string, { lang: string; url: string; inHreflang: boolean }>();
  for (const h of hreflang) {
    if (h.lang === 'x-default') continue;
    try {
      const u = new URL(h.href, origin);
      targets.set(u.pathname, { lang: h.lang, url: u.toString(), inHreflang: true });
    } catch {
      /* skip malformed hreflang href */
    }
  }
  for (const code of PROBE_CODES) {
    const path = `/${code}`;
    if (!targets.has(path)) {
      targets.set(path, { lang: code, url: origin + path, inHreflang: false });
    }
  }

  const locales: LiveLocale[] = await Promise.all(
    [...targets.entries()].map(async ([path, t]) => {
      let httpStatus = 0;
      try {
        const res = await fetch(t.url, {
          method: 'HEAD',
          redirect: 'manual',
          signal: AbortSignal.timeout(10_000),
        });
        httpStatus = res.status;
      } catch {
        httpStatus = 0;
      }
      return { lang: t.lang, url: t.url, path, httpStatus, inHreflang: t.inHreflang };
    }),
  );

  // Keep rows that are real: announced via hreflang OR responding 2xx/3xx.
  const real = locales
    .filter((l) => l.inHreflang || (l.httpStatus >= 200 && l.httpStatus < 400))
    .sort((a, b) => a.path.localeCompare(b.path));

  return {
    fetched: true,
    finalUrl,
    rootRedirectsTo,
    htmlLang,
    hreflang,
    hasXDefault,
    locales: real,
  };
}
