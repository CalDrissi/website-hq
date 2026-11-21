// Website HQ — honest LIVE previews of managed sites (fleet cards + sidebar).
//
// The preview tile embeds the site's REAL production URL in a sandboxed,
// non-interactive iframe — but only when the site verifiably allows framing.
// Frameability is checked SERVER-SIDE: we fetch the production URL (following
// redirects) and inspect X-Frame-Options and CSP frame-ancestors. The verdict
// is cached in KV (~1h) so fleet renders don't re-probe every site. When
// framing is blocked or the site is unreachable, the UI renders the graceful
// letter-tile fallback with the honest reason — never a broken white box.

import type { RuntimeEnv } from './env';

export interface FrameVerdict {
  /** True = the site can be embedded in an iframe from the HQ origin. */
  ok: boolean;
  /** Honest reason when ok=false (shown subtly under the fallback tile). */
  reason?: string;
  /** ISO timestamp of when the check ran. */
  checkedAt: string;
}

export const FRAME_VERDICT_TTL_SECONDS = 3600; // ~1h
export const FRAME_CHECK_TIMEOUT_MS = 4_000;
export const frameVerdictKey = (slug: string) => `preview:frame:${slug}`;

// ---------------------------------------------------------------------------
// Pure header analysis (unit-tested)
// ---------------------------------------------------------------------------

/** True when a CSP frame-ancestors source token matches the embedding origin. */
function ancestorTokenMatches(token: string, embedOrigin: string): boolean {
  const t = token.trim().replace(/^'(.*)'$/, '$1').toLowerCase();
  if (!t || t === 'none') return false;
  if (t === '*') return true;
  if (t === 'https:') return embedOrigin.startsWith('https://');
  if (t === 'http:') return embedOrigin.startsWith('http://');
  let host: string;
  let scheme: string;
  try {
    const u = new URL(embedOrigin);
    host = u.hostname.toLowerCase();
    scheme = u.protocol.replace(':', '');
  } catch {
    return false;
  }
  // Token may be scheme://host[:port], host, or *.host — compare hosts.
  const m = /^(?:([a-z+.-]+):\/\/)?(\*\.)?([^/:]+)(?::(\d+|\*))?/.exec(t);
  if (!m) return false;
  const [, tScheme, wildcard, tHost] = m;
  if (tScheme && tScheme !== scheme) return false;
  if (wildcard) return host === tHost || host.endsWith(`.${tHost}`);
  return host === tHost;
}

/**
 * Pure verdict from a response's status + framing headers.
 * `embedOrigin` is the HQ origin that would do the embedding.
 */
export function verdictFromHeaders(
  status: number,
  headers: { xfo?: string | null; csp?: string | null },
  embedOrigin: string,
): { ok: boolean; reason?: string } {
  if (status >= 400) {
    return { ok: false, reason: `site responded HTTP ${status}` };
  }
  const xfo = (headers.xfo ?? '').trim().toLowerCase();
  if (xfo.includes('deny') || xfo.includes('sameorigin')) {
    return { ok: false, reason: 'site blocks embedding (X-Frame-Options)' };
  }
  const csp = headers.csp ?? '';
  const fa = /(?:^|;)\s*frame-ancestors([^;]*)/i.exec(csp);
  if (fa) {
    const tokens = fa[1].trim().split(/\s+/).filter(Boolean);
    const allowed = tokens.some((t) => ancestorTokenMatches(t, embedOrigin));
    if (!allowed) {
      return { ok: false, reason: 'site blocks embedding (CSP frame-ancestors)' };
    }
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Live check + KV cache
// ---------------------------------------------------------------------------

/** Live frameability probe of one production URL (GET, redirects followed). */
export async function checkFrameable(url: string, embedOrigin: string): Promise<FrameVerdict> {
  const checkedAt = new Date().toISOString();
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': 'website-hq-preview-check' },
      signal: AbortSignal.timeout(FRAME_CHECK_TIMEOUT_MS),
    });
    const v = verdictFromHeaders(res.status, {
      xfo: res.headers.get('x-frame-options'),
      csp: res.headers.get('content-security-policy'),
    }, embedOrigin);
    return { ...v, checkedAt };
  } catch (err) {
    return { ok: false, reason: `site unreachable (${(err as Error).message})`, checkedAt };
  }
}

/**
 * Frameability verdicts for a set of sites, KV-cached (~1h). Cache misses are
 * probed live in parallel (each individually time-bounded) and written back.
 * Sites without a production URL are skipped (no verdict).
 */
export async function getFramePreviews(
  env: RuntimeEnv,
  sites: Array<{ slug: string; url: string }>,
  embedOrigin: string,
): Promise<Record<string, FrameVerdict>> {
  const out: Record<string, FrameVerdict> = {};
  const misses: Array<{ slug: string; url: string }> = [];

  await Promise.all(
    sites
      .filter((s) => s.url)
      .map(async (s) => {
        try {
          const raw = await env.DATA?.get(frameVerdictKey(s.slug));
          if (raw) {
            out[s.slug] = JSON.parse(raw) as FrameVerdict;
            return;
          }
        } catch {
          /* cache read is best-effort */
        }
        misses.push(s);
      }),
  );

  await Promise.all(
    misses.map(async (s) => {
      const verdict = await checkFrameable(s.url, embedOrigin);
      out[s.slug] = verdict;
      try {
        await env.DATA?.put(frameVerdictKey(s.slug), JSON.stringify(verdict), {
          expirationTtl: FRAME_VERDICT_TTL_SECONDS,
        });
      } catch {
        /* cache write is best-effort */
      }
    }),
  );

  return out;
}

/** Single-site convenience (sidebar thumb). Null when the site has no URL. */
export async function getFramePreview(
  env: RuntimeEnv,
  slug: string,
  url: string,
  embedOrigin: string,
): Promise<FrameVerdict | null> {
  if (!url) return null;
  const map = await getFramePreviews(env, [{ slug, url }], embedOrigin);
  return map[slug] ?? null;
}
