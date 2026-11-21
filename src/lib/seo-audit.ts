// Website HQ — REAL SEO audit of a managed site.
//
// Two honest sources, clearly labeled on the screen:
//   1. LIVE site fetches — the production homepage's actual HTML (title, meta
//      description, H1 count, canonical, Open Graph, lang), plus real GETs of
//      /robots.txt and /sitemap.xml (fallback /sitemap-index.xml).
//   2. The connected REPO — per-page frontmatter (title/description presence)
//      via the existing content-meta scan; fixes commit through the content
//      API (403-honest with the read-only token).
//
// The HTML/robots/sitemap parsing is pure and unit-tested; network results are
// never invented — a failed fetch renders as the real error.

export type CheckStatus = 'pass' | 'warn' | 'fail';

export interface SeoCheck {
  id: string;
  label: string;
  status: CheckStatus;
  /** What we actually found (honest evidence). */
  detail: string;
  /** What to do about it, when not a pass. */
  fix?: string;
}

// ---------------------------------------------------------------------------
// Pure HTML checks (exported for tests)
// ---------------------------------------------------------------------------

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? (m[2] ?? m[3] ?? '') : null;
}

function findMeta(html: string, kind: 'name' | 'property', value: string): string | null {
  const metaRe = /<meta\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = metaRe.exec(html))) {
    const tag = m[0];
    const k = attr(tag, kind);
    if (k && k.toLowerCase() === value.toLowerCase()) {
      return attr(tag, 'content') ?? '';
    }
  }
  return null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

/** Audit one fetched HTML document. Pure — unit-tested. */
export function auditHtml(html: string, pageUrl: string): SeoCheck[] {
  const checks: SeoCheck[] = [];

  // <title>
  const titleM = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleM ? decodeEntities(titleM[1].trim()) : null;
  if (!title) {
    checks.push({ id: 'title', label: 'Title tag', status: 'fail', detail: 'No <title> found.', fix: 'Add a unique, descriptive <title> (50–60 characters).' });
  } else if (title.length < 10 || title.length > 70) {
    checks.push({ id: 'title', label: 'Title tag', status: 'warn', detail: `"${title}" (${title.length} chars).`, fix: title.length < 10 ? 'Too short — aim for 50–60 characters.' : 'Too long — search engines truncate past ~60 characters.' });
  } else {
    checks.push({ id: 'title', label: 'Title tag', status: 'pass', detail: `"${title}" (${title.length} chars).` });
  }

  // meta description
  const desc = findMeta(html, 'name', 'description');
  if (desc === null || desc.trim() === '') {
    checks.push({ id: 'description', label: 'Meta description', status: 'fail', detail: 'No meta description found.', fix: 'Add a meta description (70–160 characters) summarizing the page.' });
  } else {
    const d = decodeEntities(desc.trim());
    if (d.length < 50 || d.length > 170) {
      checks.push({ id: 'description', label: 'Meta description', status: 'warn', detail: `${d.length} chars: "${d.slice(0, 90)}${d.length > 90 ? '…' : ''}"`, fix: d.length < 50 ? 'Too short — aim for 70–160 characters.' : 'Too long — search engines truncate past ~160 characters.' });
    } else {
      checks.push({ id: 'description', label: 'Meta description', status: 'pass', detail: `${d.length} chars: "${d.slice(0, 90)}${d.length > 90 ? '…' : ''}"` });
    }
  }

  // H1 count
  const h1s = html.match(/<h1[\s>]/gi) ?? [];
  if (h1s.length === 0) {
    checks.push({ id: 'h1', label: 'H1 heading', status: 'fail', detail: 'No <h1> on the page.', fix: 'Add exactly one <h1> stating the page topic.' });
  } else if (h1s.length > 1) {
    checks.push({ id: 'h1', label: 'H1 heading', status: 'warn', detail: `${h1s.length} <h1> elements found.`, fix: 'Keep a single <h1>; demote the rest to <h2>.' });
  } else {
    checks.push({ id: 'h1', label: 'H1 heading', status: 'pass', detail: 'Exactly one <h1>.' });
  }

  // canonical
  const linkRe = /<link\b[^>]*>/gi;
  let canonical: string | null = null;
  let lm: RegExpExecArray | null;
  while ((lm = linkRe.exec(html))) {
    const rel = attr(lm[0], 'rel');
    if (rel && rel.toLowerCase().split(/\s+/).includes('canonical')) {
      canonical = attr(lm[0], 'href');
      break;
    }
  }
  if (!canonical) {
    checks.push({ id: 'canonical', label: 'Canonical URL', status: 'warn', detail: 'No rel=canonical link.', fix: 'Add <link rel="canonical"> so duplicate URLs consolidate ranking signals.' });
  } else {
    checks.push({ id: 'canonical', label: 'Canonical URL', status: 'pass', detail: canonical });
  }

  // Open Graph
  const ogTitle = findMeta(html, 'property', 'og:title');
  const ogImage = findMeta(html, 'property', 'og:image');
  const ogDesc = findMeta(html, 'property', 'og:description');
  const missing = [
    !ogTitle ? 'og:title' : null,
    !ogDesc ? 'og:description' : null,
    !ogImage ? 'og:image' : null,
  ].filter(Boolean) as string[];
  if (missing.length === 3) {
    checks.push({ id: 'og', label: 'Open Graph tags', status: 'fail', detail: 'No og:title / og:description / og:image.', fix: 'Add Open Graph tags so shares render a proper card.' });
  } else if (missing.length > 0) {
    checks.push({ id: 'og', label: 'Open Graph tags', status: 'warn', detail: `Missing ${missing.join(', ')}.`, fix: `Add the missing ${missing.join(', ')} tag${missing.length > 1 ? 's' : ''}.` });
  } else {
    checks.push({ id: 'og', label: 'Open Graph tags', status: 'pass', detail: `og:title, og:description and og:image present (image: ${ogImage}).` });
  }

  // lang attribute
  const htmlTag = /<html\b[^>]*>/i.exec(html);
  const lang = htmlTag ? attr(htmlTag[0], 'lang') : null;
  if (!lang) {
    checks.push({ id: 'lang', label: 'HTML lang', status: 'warn', detail: 'No lang attribute on <html>.', fix: 'Set <html lang="…"> for accessibility and language targeting.' });
  } else {
    checks.push({ id: 'lang', label: 'HTML lang', status: 'pass', detail: `lang="${lang}".` });
  }

  void pageUrl;
  return checks;
}

/** Parse robots.txt — pure. */
export function auditRobotsTxt(text: string): { sitemapRef: string | null; disallowAll: boolean } {
  let sitemapRef: string | null = null;
  let agent = '';
  let disallowAll = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'sitemap' && !sitemapRef) sitemapRef = value;
    else if (key === 'user-agent') agent = value;
    else if (key === 'disallow' && agent === '*' && value === '/') disallowAll = true;
  }
  return { sitemapRef, disallowAll };
}

/** Count sitemap entries — pure. urlset → page URLs; sitemapindex → child sitemaps. */
export function parseSitemapXml(xml: string): { kind: 'urlset' | 'index' | 'unknown'; locCount: number } {
  const locCount = (xml.match(/<loc>/g) ?? []).length;
  if (/<sitemapindex[\s>]/i.test(xml)) return { kind: 'index', locCount };
  if (/<urlset[\s>]/i.test(xml)) return { kind: 'urlset', locCount };
  return { kind: 'unknown', locCount };
}

// ---------------------------------------------------------------------------
// Live fetches
// ---------------------------------------------------------------------------

const FETCH_TIMEOUT_MS = 12_000;
const UA = 'website-hq-seo-audit';

export interface LiveHomeAudit {
  fetched: boolean;
  url: string;
  finalUrl?: string;
  httpStatus?: number;
  checks: SeoCheck[];
  error?: string;
}

export interface LiveFileAudit {
  fetched: boolean;
  url: string;
  httpStatus?: number;
  present: boolean;
  detail: string;
  status: CheckStatus;
  fix?: string;
}

export interface LiveSeoAudit {
  home: LiveHomeAudit;
  robots: LiveFileAudit;
  sitemap: LiveFileAudit & { urlCount?: number; kind?: 'urlset' | 'index' | 'unknown' };
}

async function get(url: string): Promise<Response> {
  return fetch(url, {
    headers: { 'User-Agent': UA, Accept: '*/*' },
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
}

/** Run the real live-site audit (homepage + robots.txt + sitemap). */
export async function auditLiveSite(siteUrl: string): Promise<LiveSeoAudit> {
  const origin = siteUrl.replace(/\/+$/, '');

  // --- homepage ---
  let home: LiveHomeAudit;
  try {
    const res = await get(origin + '/');
    const html = await res.text();
    if (!res.ok) {
      home = {
        fetched: true, url: origin + '/', finalUrl: res.url, httpStatus: res.status, checks: [],
        error: `Homepage returned HTTP ${res.status}.`,
      };
    } else {
      home = {
        fetched: true,
        url: origin + '/',
        finalUrl: res.url,
        httpStatus: res.status,
        checks: auditHtml(html, res.url),
      };
    }
  } catch (err) {
    home = { fetched: false, url: origin + '/', checks: [], error: `Could not fetch the homepage: ${(err as Error).message}` };
  }

  // --- robots.txt ---
  let robots: LiveFileAudit;
  try {
    const res = await get(origin + '/robots.txt');
    if (res.ok) {
      const parsed = auditRobotsTxt(await res.text());
      if (parsed.disallowAll) {
        robots = { fetched: true, url: origin + '/robots.txt', httpStatus: res.status, present: true, status: 'fail', detail: 'robots.txt DISALLOWS all crawling (User-agent: * / Disallow: /).', fix: 'Remove the blanket Disallow so search engines can crawl the site.' };
      } else if (!parsed.sitemapRef) {
        robots = { fetched: true, url: origin + '/robots.txt', httpStatus: res.status, present: true, status: 'warn', detail: 'robots.txt present but lists no Sitemap: line.', fix: 'Add "Sitemap: <url>" so crawlers find the sitemap.' };
      } else {
        robots = { fetched: true, url: origin + '/robots.txt', httpStatus: res.status, present: true, status: 'pass', detail: `Present; sitemap ref → ${parsed.sitemapRef}` };
      }
    } else {
      robots = { fetched: true, url: origin + '/robots.txt', httpStatus: res.status, present: false, status: 'warn', detail: `GET /robots.txt → HTTP ${res.status}.`, fix: 'Serve a robots.txt with a Sitemap: line.' };
    }
  } catch (err) {
    robots = { fetched: false, url: origin + '/robots.txt', present: false, status: 'warn', detail: `robots.txt fetch failed: ${(err as Error).message}` };
  }

  // --- sitemap.xml (fallback sitemap-index.xml) ---
  let sitemap: LiveSeoAudit['sitemap'] = {
    fetched: false, url: origin + '/sitemap.xml', present: false, status: 'fail',
    detail: 'Not checked.',
  };
  for (const path of ['/sitemap.xml', '/sitemap-index.xml']) {
    try {
      const res = await get(origin + path);
      if (res.ok) {
        const parsed = parseSitemapXml(await res.text());
        sitemap = {
          fetched: true, url: origin + path, httpStatus: res.status, present: true, status: 'pass',
          detail:
            parsed.kind === 'index'
              ? `Sitemap index with ${parsed.locCount} child sitemap${parsed.locCount === 1 ? '' : 's'}.`
              : `${parsed.locCount} URL${parsed.locCount === 1 ? '' : 's'} listed.`,
          urlCount: parsed.locCount,
          kind: parsed.kind,
        };
        break;
      }
      sitemap = { fetched: true, url: origin + path, httpStatus: res.status, present: false, status: 'fail', detail: `GET ${path} → HTTP ${res.status}.`, fix: 'Generate and serve a sitemap (e.g. @astrojs/sitemap).' };
    } catch (err) {
      sitemap = { fetched: false, url: origin + path, present: false, status: 'fail', detail: `Sitemap fetch failed: ${(err as Error).message}` };
    }
  }

  return { home, robots, sitemap };
}

/** Overall score: passed / total across a set of checks (0–100, honest). */
export function seoScore(statuses: CheckStatus[]): number {
  if (statuses.length === 0) return 0;
  const points = statuses.reduce((n, s) => n + (s === 'pass' ? 1 : s === 'warn' ? 0.5 : 0), 0);
  return Math.round((points / statuses.length) * 100);
}
