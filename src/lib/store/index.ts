// Website HQ — fleet persistence store.
//
// Backed by Workers KV (binding `DATA`). The account API token lacks D1
// permissions (every /d1 API call returns 10000 Authentication error), so the
// real fleet roster + tags are persisted in KV instead. This module is the
// single source of truth the UI + API routes read/write — no mock data: every
// site here is a row a user actually created.
//
// Storage shape:
//   KV key "sites"           -> JSON array of StoredSite (the whole roster)
// We keep the whole roster under one key; for a self-hosted HQ fleet (tens of
// sites, single writer) this is simple and consistent. Swap to per-key or D1
// later without changing the exported API.

import type { KVNamespace } from '@cloudflare/workers-types';

/** The validated Git repo a managed site's source lives in. */
export interface StoredRepo {
  /** 'github' | 'gitlab'. */
  provider: 'github' | 'gitlab';
  /** `owner/repo` (GitHub) or full namespace path (GitLab). */
  fullName: string;
  /** Default branch reported by the provider. */
  branch: string;
  /** Web URL of the repo. */
  url: string;
  /** True when the repo is private. */
  private: boolean;
  /** Short SHA of the latest commit on the default branch, when known. */
  lastCommit?: string;
}

/** The validated Cloudflare project a managed site deploys to. */
export interface StoredCloudflare {
  /** 'pages' | 'worker'. */
  kind: 'pages' | 'worker';
  /** Cloudflare project/service id (Pages id, or the worker's script name). */
  projectId: string;
  /** Cloudflare project/service name. */
  name: string;
  /** Latest deploy state (normalized), e.g. 'live' | 'building' | 'none'. */
  status: string;
  /** ISO timestamp of when `status` was last fetched from Cloudflare. */
  fetchedAt?: string;
  /** ISO timestamp of the latest deploy reported by Cloudflare, when known. */
  lastDeployAt?: string;
  /** Cached visits/day (avg requests/day from CF GraphQL analytics). */
  visitsPerDay?: number;
  /** Honest reason when analytics is unavailable (shown instead of a number). */
  analyticsNote?: string;
}

export interface StoredSite {
  /** URL-safe slug; also the per-site dashboard route segment + stable id. */
  slug: string;
  /** Display name. */
  name: string;
  /** Primary domain/url. */
  url: string;
  /** User-assigned tags. */
  tags: string[];
  /** ISO creation timestamp. */
  createdAt: string;
  /** Validated Git repo connection (required for a fully managed site). */
  repo?: StoredRepo;
  /** Validated Cloudflare project connection (required for a managed site). */
  cloudflare?: StoredCloudflare;
  /**
   * Optional Stacki (page editor) URL for this site. When set, the dashboard
   * shows "Edit in Stacki ↗" as an external link; when absent the button is
   * honestly hidden — there is no faked integration.
   */
  stackiUrl?: string;
}

const SITES_KEY = 'sites';

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

/** Read the full roster. Returns [] when empty or no binding (true empty state). */
export async function listSites(kv: KVNamespace | undefined): Promise<StoredSite[]> {
  if (!kv) return [];
  const raw = await kv.get(SITES_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as StoredSite[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalize);
  } catch {
    return [];
  }
}

export async function getSiteBySlug(
  kv: KVNamespace | undefined,
  slug: string,
): Promise<StoredSite | null> {
  const all = await listSites(kv);
  return all.find((s) => s.slug === slug) ?? null;
}

function normalize(s: Partial<StoredSite>): StoredSite {
  return {
    slug: String(s.slug ?? ''),
    name: String(s.name ?? ''),
    url: String(s.url ?? ''),
    tags: Array.isArray(s.tags) ? s.tags.map(String) : [],
    createdAt: String(s.createdAt ?? new Date().toISOString()),
    repo: s.repo,
    cloudflare: s.cloudflare,
    ...(s.stackiUrl ? { stackiUrl: String(s.stackiUrl) } : {}),
  };
}

async function writeAll(kv: KVNamespace, sites: StoredSite[]): Promise<void> {
  await kv.put(SITES_KEY, JSON.stringify(sites));
}

export interface CreateSiteInput {
  name: string;
  url: string;
}

export class StoreError extends Error {}

/**
 * Create a site. Derives a unique slug from the name (or url host). Throws
 * StoreError for invalid input or a duplicate. Persists to KV and returns the
 * stored row.
 */
export async function createSite(
  kv: KVNamespace | undefined,
  input: CreateSiteInput,
): Promise<StoredSite> {
  if (!kv) throw new StoreError('Persistence is not configured (no DATA binding).');
  const name = (input.name ?? '').trim();
  const url = (input.url ?? '').trim();
  if (!name) throw new StoreError('Name is required.');
  if (!url) throw new StoreError('URL is required.');

  const sites = await listSites(kv);

  // Derive a base slug from the name; fall back to the url host.
  let base = slugify(name);
  if (!base) {
    try {
      base = slugify(new URL(url.includes('://') ? url : `https://${url}`).hostname);
    } catch {
      base = '';
    }
  }
  if (!base) base = 'site';

  // Ensure uniqueness.
  let slug = base;
  let n = 2;
  const taken = new Set(sites.map((s) => s.slug));
  while (taken.has(slug)) {
    slug = `${base}-${n++}`;
  }

  const site: StoredSite = {
    slug,
    name,
    url,
    tags: [],
    createdAt: new Date().toISOString(),
  };
  sites.push(site);
  await writeAll(kv, sites);
  return site;
}

export interface CreateConnectedSiteInput {
  name: string;
  url: string;
  repo: StoredRepo;
  cloudflare: StoredCloudflare;
}

/**
 * Create a FULLY CONNECTED site — the real onboarding path. Both a validated
 * Git repo and a validated Cloudflare project are REQUIRED; a site cannot be
 * persisted without them. The caller (the onboarding API) is responsible for
 * validating those connections against the real provider APIs before calling
 * this; here we enforce their presence as a last-line guard and persist.
 */
export async function createConnectedSite(
  kv: KVNamespace | undefined,
  input: CreateConnectedSiteInput,
): Promise<StoredSite> {
  if (!kv) throw new StoreError('Persistence is not configured (no DATA binding).');
  const name = (input.name ?? '').trim();
  const url = (input.url ?? '').trim();
  if (!name) throw new StoreError('Name is required.');
  if (!input.repo || !input.repo.fullName) {
    throw new StoreError('A validated Git repo connection is required.');
  }
  if (!input.cloudflare || !input.cloudflare.projectId) {
    throw new StoreError('A validated Cloudflare project connection is required.');
  }

  const sites = await listSites(kv);

  // Derive a base slug from the name; fall back to the repo name, then url host.
  let base = slugify(name);
  if (!base) base = slugify(input.repo.fullName.split('/').pop() ?? '');
  if (!base && url) {
    try {
      base = slugify(new URL(url.includes('://') ? url : `https://${url}`).hostname);
    } catch {
      base = '';
    }
  }
  if (!base) base = 'site';

  let slug = base;
  let n = 2;
  const taken = new Set(sites.map((s) => s.slug));
  while (taken.has(slug)) {
    slug = `${base}-${n++}`;
  }

  const site: StoredSite = {
    slug,
    name,
    // The site's PRODUCTION url as entered by the user. Never fall back to the
    // repo URL — an empty url is the honest state until the user provides one.
    url,
    tags: [],
    createdAt: new Date().toISOString(),
    repo: input.repo,
    cloudflare: input.cloudflare,
  };
  sites.push(site);
  await writeAll(kv, sites);
  return site;
}

/** Add a tag to a site (idempotent, case-insensitive dedupe). Persists + returns the row. */
export async function addTag(
  kv: KVNamespace | undefined,
  slug: string,
  tag: string,
): Promise<StoredSite> {
  if (!kv) throw new StoreError('Persistence is not configured (no DATA binding).');
  const clean = (tag ?? '').trim();
  if (!clean) throw new StoreError('Tag is required.');
  if (clean.length > 40) throw new StoreError('Tag is too long.');

  const sites = await listSites(kv);
  const idx = sites.findIndex((s) => s.slug === slug);
  if (idx === -1) throw new StoreError('Site not found.');

  const exists = sites[idx].tags.some((t) => t.toLowerCase() === clean.toLowerCase());
  if (!exists) {
    sites[idx].tags.push(clean);
    await writeAll(kv, sites);
  }
  return sites[idx];
}

/**
 * Remove a tag. With a `slug`, removes it from that site only; with no slug,
 * removes it from EVERY site (fleet-wide delete from the sidebar). Idempotent;
 * case-insensitive match. Throws StoreError for bad input / unknown site.
 */
export async function removeTag(
  kv: KVNamespace | undefined,
  slug: string | undefined,
  tag: string,
): Promise<void> {
  if (!kv) throw new StoreError('Persistence is not configured (no DATA binding).');
  const clean = (tag ?? '').trim();
  if (!clean) throw new StoreError('Tag is required.');

  const sites = await listSites(kv);
  const lower = clean.toLowerCase();
  let changed = false;

  if (slug) {
    const idx = sites.findIndex((s) => s.slug === slug);
    if (idx === -1) throw new StoreError('Site not found.');
    const before = sites[idx].tags.length;
    sites[idx].tags = sites[idx].tags.filter((t) => t.toLowerCase() !== lower);
    changed = sites[idx].tags.length !== before;
  } else {
    for (const s of sites) {
      const before = s.tags.length;
      s.tags = s.tags.filter((t) => t.toLowerCase() !== lower);
      if (s.tags.length !== before) changed = true;
    }
  }

  if (changed) await writeAll(kv, sites);
}

/** All distinct tags across the fleet, sorted. */
export async function listTags(kv: KVNamespace | undefined): Promise<string[]> {
  const sites = await listSites(kv);
  const set = new Set<string>();
  for (const s of sites) for (const t of s.tags) set.add(t);
  return [...set].sort((a, b) => a.localeCompare(b));
}

export interface SiteEditInput {
  /** New display name (must be non-empty when provided). */
  name?: string;
  /** New production URL ("" clears it — honest empty state). */
  url?: string;
  /** Stacki editor URL for this site ("" clears it — hides the button). */
  stackiUrl?: string;
}

/**
 * Edit a site's display name / production URL (slug stays stable — it is the
 * route id). Throws StoreError for unknown slug or an empty name.
 */
export async function updateSiteBySlug(
  kv: KVNamespace | undefined,
  slug: string,
  patch: SiteEditInput,
): Promise<StoredSite> {
  if (!kv) throw new StoreError('Persistence is not configured (no DATA binding).');
  const sites = await listSites(kv);
  const idx = sites.findIndex((s) => s.slug === slug);
  if (idx === -1) throw new StoreError('Site not found.');

  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw new StoreError('Name is required.');
    if (name.length > 120) throw new StoreError('Name is too long.');
    sites[idx].name = name;
  }
  if (patch.url !== undefined) {
    const raw = patch.url.trim();
    if (raw) {
      const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      try {
        // Validate it parses as a URL before storing.
        new URL(normalized);
      } catch {
        throw new StoreError('Production URL is not a valid URL.');
      }
      sites[idx].url = normalized;
    } else {
      sites[idx].url = '';
    }
  }
  if (patch.stackiUrl !== undefined) {
    const raw = patch.stackiUrl.trim();
    if (raw) {
      const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      try {
        new URL(normalized);
      } catch {
        throw new StoreError('Stacki URL is not a valid URL.');
      }
      sites[idx].stackiUrl = normalized;
    } else {
      delete sites[idx].stackiUrl;
    }
  }

  await writeAll(kv, sites);
  return sites[idx];
}

/**
 * Remove a site from the HQ roster (KV only — the Git repo and the Cloudflare
 * project are left untouched). Throws StoreError for an unknown slug.
 */
export async function deleteSiteBySlug(
  kv: KVNamespace | undefined,
  slug: string,
): Promise<void> {
  if (!kv) throw new StoreError('Persistence is not configured (no DATA binding).');
  const sites = await listSites(kv);
  const idx = sites.findIndex((s) => s.slug === slug);
  if (idx === -1) throw new StoreError('Site not found.');
  sites.splice(idx, 1);
  await writeAll(kv, sites);
}

/**
 * Update the stored "last commit" snapshot on a site's repo connection —
 * called after the HQ editor lands a content commit so the dashboard shows the
 * fresh short SHA. Throws for unknown slug / no repo connected.
 */
export async function setRepoLastCommit(
  kv: KVNamespace | undefined,
  slug: string,
  shortSha: string,
): Promise<StoredSite> {
  if (!kv) throw new StoreError('Persistence is not configured (no DATA binding).');
  const clean = (shortSha ?? '').trim();
  if (!clean) throw new StoreError('Commit SHA is required.');
  const sites = await listSites(kv);
  const idx = sites.findIndex((s) => s.slug === slug);
  if (idx === -1) throw new StoreError('Site not found.');
  const repo = sites[idx].repo;
  if (!repo) throw new StoreError('Site has no Git repo connected.');
  repo.lastCommit = clean;
  await writeAll(kv, sites);
  return sites[idx];
}

/**
 * Update the stored Cloudflare status snapshot for a site (used by the
 * "Refresh status" action on the Deploys screen). Throws for unknown slug or
 * when the site has no Cloudflare connection.
 */
export async function setCloudflareStatus(
  kv: KVNamespace | undefined,
  slug: string,
  status: string,
  lastDeployAt?: string,
): Promise<StoredSite> {
  if (!kv) throw new StoreError('Persistence is not configured (no DATA binding).');
  const sites = await listSites(kv);
  const idx = sites.findIndex((s) => s.slug === slug);
  if (idx === -1) throw new StoreError('Site not found.');
  const cf = sites[idx].cloudflare;
  if (!cf) throw new StoreError('Site has no Cloudflare project connected.');
  cf.status = status;
  cf.fetchedAt = new Date().toISOString();
  if (lastDeployAt) cf.lastDeployAt = lastDeployAt;
  await writeAll(kv, sites);
  return sites[idx];
}

/** One snapshot update for setCloudflareStatuses. Omitted fields stay as-is. */
export interface CloudflareSnapshotUpdate {
  slug: string;
  status: string;
  fetchedAt: string;
  /** Latest deploy timestamp (ISO); omitted = keep the stored value. */
  lastDeployAt?: string;
  /**
   * Analytics outcome: a number sets visitsPerDay (and clears the note); a
   * note string explains WHY analytics is unavailable (and clears the number);
   * omitted = keep the stored values (e.g. the fetch missed its time budget).
   */
  analytics?: { visitsPerDay: number } | { note: string };
}

/**
 * Bulk update Cloudflare status snapshots in a SINGLE read-modify-write — used
 * by the fleet-page freshness refresh so parallel per-site writes can't race
 * each other. Unknown slugs / sites without a CF connection are skipped.
 */
export async function setCloudflareStatuses(
  kv: KVNamespace | undefined,
  updates: CloudflareSnapshotUpdate[],
): Promise<void> {
  if (!kv || updates.length === 0) return;
  const sites = await listSites(kv);
  let changed = false;
  for (const u of updates) {
    const site = sites.find((s) => s.slug === u.slug);
    if (!site?.cloudflare) continue;
    site.cloudflare.status = u.status;
    site.cloudflare.fetchedAt = u.fetchedAt;
    if (u.lastDeployAt) site.cloudflare.lastDeployAt = u.lastDeployAt;
    if (u.analytics) {
      if ('visitsPerDay' in u.analytics) {
        site.cloudflare.visitsPerDay = u.analytics.visitsPerDay;
        delete site.cloudflare.analyticsNote;
      } else {
        site.cloudflare.analyticsNote = u.analytics.note;
        delete site.cloudflare.visitsPerDay;
      }
    }
    changed = true;
  }
  if (changed) await writeAll(kv, sites);
}
