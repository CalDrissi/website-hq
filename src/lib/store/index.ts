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

/** All distinct tags across the fleet, sorted. */
export async function listTags(kv: KVNamespace | undefined): Promise<string[]> {
  const sites = await listSites(kv);
  const set = new Set<string>();
  for (const s of sites) for (const t of s.tags) set.add(t);
  return [...set].sort((a, b) => a.localeCompare(b));
}
