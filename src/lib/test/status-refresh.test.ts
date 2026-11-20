// Unit tests for deploy-status freshness helpers (src/lib/status-refresh.ts).
// Generic Site 1/Site 2 fixtures — no invented brands.
import { describe, it, expect } from 'vitest';
import { isStatusStale, pickStalest, checkedAgoLabel, STATUS_STALE_AFTER_MS } from '../status-refresh';
import type { StoredSite } from '../store';

const NOW = Date.parse('2026-01-01T12:00:00.000Z');

function site(slug: string, fetchedAt?: string): StoredSite {
  return {
    slug,
    name: `Site ${slug}`,
    url: '',
    tags: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    cloudflare: { kind: 'worker', projectId: slug, name: slug, status: 'live', fetchedAt },
  };
}

describe('isStatusStale', () => {
  it('false for a site without a Cloudflare connection', () => {
    const s = site('site-1');
    delete (s as any).cloudflare;
    expect(isStatusStale(s, NOW)).toBe(false);
  });

  it('true when fetchedAt is missing or unparseable', () => {
    expect(isStatusStale(site('site-1'), NOW)).toBe(true);
    expect(isStatusStale(site('site-1', 'not-a-date'), NOW)).toBe(true);
  });

  it('true only past the 10-minute threshold', () => {
    const fresh = new Date(NOW - 5 * 60_000).toISOString();
    const stale = new Date(NOW - STATUS_STALE_AFTER_MS - 1000).toISOString();
    expect(isStatusStale(site('site-1', fresh), NOW)).toBe(false);
    expect(isStatusStale(site('site-1', stale), NOW)).toBe(true);
  });
});

describe('pickStalest', () => {
  it('returns at most 5, oldest first, never-fetched before everything', () => {
    const mins = (m: number) => new Date(NOW - m * 60_000).toISOString();
    const sites = [
      site('site-1', mins(11)),
      site('site-2', mins(60)),
      site('site-3'), // never fetched — stalest
      site('site-4', mins(30)),
      site('site-5', mins(12)),
      site('site-6', mins(45)),
      site('site-7', mins(5)), // fresh — excluded
    ];
    const picked = pickStalest(sites, NOW);
    expect(picked).toHaveLength(5);
    expect(picked.map((s) => s.slug)).toEqual(['site-3', 'site-2', 'site-6', 'site-4', 'site-5']);
  });
});

describe('checkedAgoLabel', () => {
  it('renders minutes, hours, days — and honest fallbacks', () => {
    const mins = (m: number) => new Date(NOW - m * 60_000).toISOString();
    expect(checkedAgoLabel(undefined, NOW)).toBe('not checked yet');
    expect(checkedAgoLabel('garbage', NOW)).toBe('not checked yet');
    expect(checkedAgoLabel(mins(0), NOW)).toBe('checked just now');
    expect(checkedAgoLabel(mins(3), NOW)).toBe('checked 3m ago');
    expect(checkedAgoLabel(mins(120), NOW)).toBe('checked 2h ago');
    expect(checkedAgoLabel(mins(60 * 48), NOW)).toBe('checked 2d ago');
  });
});
