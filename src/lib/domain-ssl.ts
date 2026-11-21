// Website HQ — real Domain & SSL status for a site's production hostname via
// the Cloudflare API (Settings → Domain & SSL).
//
// Honesty rules:
//  - The zone lookup walks the hostname up (www.a.example.com → a.example.com
//    → example.com) with GET /zones?name=… using the resolved CF token.
//  - When Cloudflare DENIES the call (token lacks Zone:Read, or the zone lives
//    on another account) we surface the EXACT Cloudflare error — never a guess.
//  - When the zone simply isn't on this account, we say that, with the account
//    id checked.

import type { RuntimeEnv } from './env';
import type { StoredSite } from './store';
import { resolveCloudflareAuth } from './connections';

const API = 'https://api.cloudflare.com/client/v4';
const TIMEOUT_MS = 8_000;

export interface DnsRecordInfo {
  type: string;
  name: string;
  content: string;
  proxied: boolean;
}

export interface CertPackInfo {
  type: string;
  status: string;
  hosts: string[];
  expiresOn: string | null;
}

export type DomainSslResult =
  | {
      ok: true;
      hostname: string;
      zone: { id: string; name: string; status: string; paused: boolean };
      dns: DnsRecordInfo[];
      /** Non-null when the DNS read itself failed/was denied (exact CF error). */
      dnsError: string | null;
      /** null = the cert read itself was denied; `certsError` says why. */
      certs: CertPackInfo[] | null;
      certsError: string | null;
    }
  | { ok: false; hostname: string | null; status: number; error: string; denied?: boolean };

interface CfEnvelope<T> {
  success?: boolean;
  result?: T;
  errors?: Array<{ code?: number; message?: string }>;
}

function cfErrorText(status: number, body: CfEnvelope<unknown> | null): string {
  const first = body?.errors?.[0];
  return first?.message
    ? `Cloudflare: ${first.message}${first.code ? ` (code ${first.code})` : ''}`
    : `Cloudflare API HTTP ${status}`;
}

async function cfGet<T>(token: string, path: string): Promise<
  | { ok: true; result: T }
  | { ok: false; status: number; error: string; denied: boolean }
> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, status: 502, error: `Cloudflare is not reachable: ${(err as Error).message}`, denied: false };
  }
  const body = (await res.json().catch(() => null)) as CfEnvelope<T> | null;
  if (!res.ok || body?.success === false) {
    return {
      ok: false,
      status: res.status,
      error: cfErrorText(res.status, body),
      denied: res.status === 403 || res.status === 401,
    };
  }
  return { ok: true, result: (body?.result ?? null) as T };
}

/** Hostname of the site's production URL, or null. */
export function siteHostname(site: StoredSite): string | null {
  if (!site.url) return null;
  try {
    return new URL(site.url).hostname;
  } catch {
    return null;
  }
}

/** Candidate zone names for a hostname, most specific first (max 3 levels up). */
export function zoneCandidates(hostname: string): string[] {
  const parts = hostname.split('.');
  const out: string[] = [];
  for (let i = 0; i < parts.length - 1 && out.length < 4; i++) {
    out.push(parts.slice(i).join('.'));
  }
  return out;
}

export async function getDomainSsl(env: RuntimeEnv, site: StoredSite): Promise<DomainSslResult> {
  const hostname = siteHostname(site);
  if (!hostname) {
    return { ok: false, hostname: null, status: 422, error: 'No production URL set for this site — nothing to check.' };
  }
  const cf = await resolveCloudflareAuth(env);
  if (!cf.token) {
    return {
      ok: false,
      hostname,
      status: 409,
      error: 'Cloudflare is not connected — add a token in Settings → Connections (/settings).',
    };
  }

  // --- Find the zone on THIS account ---
  let zone: { id: string; name: string; status: string; paused?: boolean } | null = null;
  let lastDenied: { error: string; status: number } | null = null;
  for (const candidate of zoneCandidates(hostname)) {
    const res = await cfGet<Array<{ id: string; name: string; status: string; paused?: boolean }>>(
      cf.token,
      `/zones?name=${encodeURIComponent(candidate)}&account.id=${encodeURIComponent(cf.accountId)}`,
    );
    if (!res.ok) {
      if (res.denied) {
        // Exact Cloudflare denial — the token can't read zones at all.
        return { ok: false, hostname, status: res.status, error: res.error, denied: true };
      }
      lastDenied = { error: res.error, status: res.status };
      continue;
    }
    if (res.result && res.result.length > 0) {
      zone = res.result[0];
      break;
    }
  }
  if (!zone) {
    return {
      ok: false,
      hostname,
      status: 404,
      error: lastDenied
        ? lastDenied.error
        : `No zone for ${hostname} on this Cloudflare account (${cf.accountId.slice(0, 8)}…) — the domain's DNS is managed elsewhere or on another account.`,
    };
  }

  // --- DNS records for the exact hostname (denial surfaced, never hidden) ---
  let dns: DnsRecordInfo[] = [];
  let dnsError: string | null = null;
  const dnsRes = await cfGet<Array<{ type: string; name: string; content: string; proxied?: boolean }>>(
    cf.token,
    `/zones/${zone.id}/dns_records?name=${encodeURIComponent(hostname)}&per_page=10`,
  );
  if (dnsRes.ok && dnsRes.result) {
    dns = dnsRes.result.map((r) => ({
      type: r.type,
      name: r.name,
      content: r.content,
      proxied: r.proxied === true,
    }));
  } else if (!dnsRes.ok) {
    dnsError = dnsRes.error;
  }

  // --- Certificate packs (may be denied separately — SSL read permission) ---
  let certs: CertPackInfo[] | null = null;
  let certsError: string | null = null;
  const certRes = await cfGet<Array<{ type?: string; status?: string; hosts?: string[]; certificates?: Array<{ expires_on?: string }> }>>(
    cf.token,
    `/zones/${zone.id}/ssl/certificate_packs?status=all`,
  );
  if (certRes.ok && certRes.result) {
    certs = certRes.result.map((c) => ({
      type: c.type ?? 'unknown',
      status: c.status ?? 'unknown',
      hosts: c.hosts ?? [],
      expiresOn: c.certificates?.[0]?.expires_on ?? null,
    }));
  } else if (!certRes.ok) {
    certsError = certRes.error;
  }

  return {
    ok: true,
    hostname,
    zone: { id: zone.id, name: zone.name, status: zone.status, paused: zone.paused === true },
    dns,
    dnsError,
    certs,
    certsError,
  };
}
