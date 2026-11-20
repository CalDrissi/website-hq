// Unit tests for the fleet-card real-data pipeline:
//  - visitsLabel / deployAgoLabel (src/data/sites.ts) — card label formatting
//  - loadSitesFromKV — honest labels (WHY-strings, never a bare "—")
//  - setCloudflareStatuses — analytics/last-deploy snapshot caching semantics
//  - analyticsNoteFor — short honest notes for failed analytics fetches
// Generic Site 1/Site 2 fixtures — no invented brands.
import { describe, it, expect } from 'vitest';
import { visitsLabel, deployAgoLabel, loadSitesFromKV } from '../../data/sites';
import { analyticsNoteFor } from '../status-refresh';
import { setCloudflareStatuses, type StoredSite } from '../store';

const NOW = Date.parse('2026-01-01T12:00:00.000Z');

function fakeKV(seed?: StoredSite[]) {
  const store = new Map<string, string>();
  if (seed) store.set('sites', JSON.stringify(seed));
  return {
    get: async (k: string) => store.get(k) ?? null,
    put: async (k: string, v: string) => void store.set(k, v),
    delete: async (k: string) => void store.delete(k),
    _store: store,
  } as any;
}

function workerSite(slug: string, cf?: Partial<StoredSite['cloudflare']>): StoredSite {
  return {
    slug,
    name: `Site ${slug}`,
    url: '',
    tags: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    cloudflare: { kind: 'worker', projectId: slug, name: slug, status: 'live', ...cf },
  };
}

describe('visitsLabel', () => {
  it('formats per-day counts honestly', () => {
    expect(visitsLabel(0)).toBe('0/day');
    expect(visitsLabel(735)).toBe('735/day');
    expect(visitsLabel(1800)).toBe('1.8k/day');
    expect(visitsLabel(2000)).toBe('2k/day');
    expect(visitsLabel(120000)).toBe('120k/day');
  });
});

describe('deployAgoLabel', () => {
  const mins = (m: number) => new Date(NOW - m * 60_000).toISOString();
  it('renders relative time and honest fallbacks', () => {
    expect(deployAgoLabel(mins(0), NOW)).toBe('just now');
    expect(deployAgoLabel(mins(5), NOW)).toBe('5m ago');
    expect(deployAgoLabel(mins(180), NOW)).toBe('3h ago');
    expect(deployAgoLabel(mins(60 * 50), NOW)).toBe('2d ago');
    expect(deployAgoLabel('garbage', NOW)).toBe('no deploy data');
  });
});

describe('loadSitesFromKV card labels', () => {
  it('shows real cached visits/day + last deploy', async () => {
    const recent = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
    const kv = fakeKV([
      workerSite('site-1', { visitsPerDay: 735, lastDeployAt: recent }),
    ]);
    const [site] = await loadSitesFromKV(kv);
    expect(site.visitsPerDay).toBe('735/day');
    expect(site.lastDeploy).toBe('2h ago');
  });

  it('says WHY when data is unavailable — never a bare dash', async () => {
    const noCf: StoredSite = {
      slug: 'site-2',
      name: 'Site site-2',
      url: '',
      tags: [],
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const kv = fakeKV([
      noCf,
      workerSite('site-3', { analyticsNote: 'analytics: token lacks Analytics:Read' }),
      workerSite('site-4'),
    ]);
    const [s2, s3, s4] = await loadSitesFromKV(kv);
    expect(s2.visitsPerDay).toBe('no CF project');
    expect(s2.lastDeploy).toBe('not deployed');
    expect(s3.visitsPerDay).toBe('analytics: token lacks Analytics:Read');
    expect(s4.visitsPerDay).toBe('analytics not fetched yet');
    expect(s4.lastDeploy).toBe('no deploy data');
    for (const s of [s2, s3, s4]) {
      expect(s.visitsPerDay).not.toBe('—');
      expect(s.lastDeploy).not.toBe('—');
    }
  });
});

describe('setCloudflareStatuses snapshot caching', () => {
  it('stores visits/day + lastDeployAt and clears a previous note', async () => {
    const kv = fakeKV([workerSite('site-1', { analyticsNote: 'analytics unavailable' })]);
    await setCloudflareStatuses(kv, [
      {
        slug: 'site-1',
        status: 'live',
        fetchedAt: '2026-01-01T12:00:00.000Z',
        lastDeployAt: '2026-01-01T11:00:00.000Z',
        analytics: { visitsPerDay: 42 },
      },
    ]);
    const stored = JSON.parse(kv._store.get('sites'))[0].cloudflare;
    expect(stored.visitsPerDay).toBe(42);
    expect(stored.lastDeployAt).toBe('2026-01-01T11:00:00.000Z');
    expect(stored.analyticsNote).toBeUndefined();
  });

  it('a failure note replaces the number; omitted fields stay as-is', async () => {
    const kv = fakeKV([
      workerSite('site-1', { visitsPerDay: 42, lastDeployAt: '2026-01-01T11:00:00.000Z' }),
    ]);
    // Failure → note replaces the number.
    await setCloudflareStatuses(kv, [
      {
        slug: 'site-1',
        status: 'live',
        fetchedAt: '2026-01-01T12:10:00.000Z',
        analytics: { note: 'analytics: no CF token' },
      },
    ]);
    let stored = JSON.parse(kv._store.get('sites'))[0].cloudflare;
    expect(stored.visitsPerDay).toBeUndefined();
    expect(stored.analyticsNote).toBe('analytics: no CF token');
    expect(stored.lastDeployAt).toBe('2026-01-01T11:00:00.000Z'); // untouched

    // Timeout (analytics omitted) → stored analytics state untouched.
    await setCloudflareStatuses(kv, [
      { slug: 'site-1', status: 'live', fetchedAt: '2026-01-01T12:20:00.000Z' },
    ]);
    stored = JSON.parse(kv._store.get('sites'))[0].cloudflare;
    expect(stored.analyticsNote).toBe('analytics: no CF token');
  });
});

describe('analyticsNoteFor', () => {
  it('maps failure kinds onto short honest notes', () => {
    expect(analyticsNoteFor({ needsToken: true })).toBe('analytics: no CF token');
    expect(analyticsNoteFor({ needsScope: true })).toBe('analytics: token lacks Analytics:Read');
    expect(analyticsNoteFor({})).toBe('analytics unavailable');
  });
});
