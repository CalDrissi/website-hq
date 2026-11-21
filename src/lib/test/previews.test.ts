// Unit tests — homepage screenshot previews (R2 metadata/serving logic).
import { describe, expect, it } from 'vitest';
import {
  isValidPreviewSlug,
  previewImageKey,
  previewMetaKey,
  previewSrc,
  parsePreviewMeta,
  previewAgeLabel,
  isPreviewStale,
  shotFromMeta,
  getPreviewShots,
  PREVIEW_STALE_MS,
} from '../previews';
import type { RuntimeEnv } from '../env';

const NOW = Date.parse('2026-11-21T12:00:00Z');

const META = {
  capturedAt: '2026-11-21T10:00:00Z',
  url: 'https://site-1.example',
  width: 1280,
  height: 800,
};

describe('isValidPreviewSlug', () => {
  it('accepts roster-shaped slugs', () => {
    expect(isValidPreviewSlug('site-1')).toBe(true);
    expect(isValidPreviewSlug('a')).toBe(true);
  });

  it('rejects traversal, uppercase, and empty slugs', () => {
    expect(isValidPreviewSlug('')).toBe(false);
    expect(isValidPreviewSlug('../etc')).toBe(false);
    expect(isValidPreviewSlug('Site 1')).toBe(false);
    expect(isValidPreviewSlug('-leading')).toBe(false);
    expect(isValidPreviewSlug('a'.repeat(65))).toBe(false);
  });
});

describe('preview keys + src', () => {
  it('builds the R2 keys and the auth-gated serving path', () => {
    expect(previewImageKey('site-1')).toBe('previews/site-1.png');
    expect(previewMetaKey('site-1')).toBe('previews/site-1.json');
    expect(previewSrc('site-1')).toBe('/api/previews/site-1.png');
  });
});

describe('parsePreviewMeta', () => {
  it('parses valid metadata', () => {
    expect(parsePreviewMeta(JSON.stringify(META))).toEqual(META);
  });

  it('rejects malformed JSON and non-objects', () => {
    expect(parsePreviewMeta('not json')).toBeNull();
    expect(parsePreviewMeta('null')).toBeNull();
    expect(parsePreviewMeta('"str"')).toBeNull();
  });

  it('rejects missing/invalid fields', () => {
    expect(parsePreviewMeta(JSON.stringify({ ...META, capturedAt: 'nope' }))).toBeNull();
    expect(parsePreviewMeta(JSON.stringify({ ...META, url: 'ftp://x' }))).toBeNull();
    expect(parsePreviewMeta(JSON.stringify({ ...META, width: 0 }))).toBeNull();
    expect(parsePreviewMeta(JSON.stringify({ ...META, height: 'tall' }))).toBeNull();
  });
});

describe('previewAgeLabel', () => {
  it('buckets ages honestly', () => {
    expect(previewAgeLabel('2026-11-21T11:59:40Z', NOW)).toBe('just now');
    expect(previewAgeLabel('2026-11-21T11:55:00Z', NOW)).toBe('5m ago');
    expect(previewAgeLabel('2026-11-21T09:00:00Z', NOW)).toBe('3h ago');
    expect(previewAgeLabel('2026-11-17T12:00:00Z', NOW)).toBe('4d ago');
  });

  it('never goes negative on clock skew', () => {
    expect(previewAgeLabel('2026-11-21T12:05:00Z', NOW)).toBe('just now');
  });

  it('returns null for an unparseable timestamp', () => {
    expect(previewAgeLabel('garbage', NOW)).toBeNull();
  });
});

describe('isPreviewStale', () => {
  it('flags captures older than 7 days (boundary exact)', () => {
    expect(isPreviewStale(META.capturedAt, NOW)).toBe(false);
    const exactly7d = new Date(NOW - PREVIEW_STALE_MS).toISOString();
    expect(isPreviewStale(exactly7d, NOW)).toBe(false);
    const over7d = new Date(NOW - PREVIEW_STALE_MS - 1000).toISOString();
    expect(isPreviewStale(over7d, NOW)).toBe(true);
  });

  it('treats unparseable timestamps as stale', () => {
    expect(isPreviewStale('garbage', NOW)).toBe(true);
  });
});

describe('shotFromMeta', () => {
  it('builds the tile-ready shot', () => {
    expect(shotFromMeta('site-1', META, NOW)).toEqual({
      src: '/api/previews/site-1.png',
      capturedAt: META.capturedAt,
      ageLabel: '2h ago',
      stale: false,
    });
  });

  it('marks old captures stale', () => {
    const old = { ...META, capturedAt: '2026-11-01T10:00:00Z' };
    expect(shotFromMeta('site-1', old, NOW)?.stale).toBe(true);
  });

  it('returns null for null meta', () => {
    expect(shotFromMeta('site-1', null, NOW)).toBeNull();
  });
});

// Minimal R2 stub: only `get` is used by getPreviewShots.
function r2Stub(objects: Record<string, string>) {
  return {
    get: async (key: string) =>
      key in objects ? { text: async () => objects[key] } : null,
  };
}

describe('getPreviewShots', () => {
  it('returns shots only for sites with valid stored metadata', async () => {
    const env = {
      MEDIA: r2Stub({
        'previews/site-1.json': JSON.stringify(META),
        'previews/site-2.json': 'corrupted {',
      }),
    } as unknown as RuntimeEnv;
    const shots = await getPreviewShots(env, ['site-1', 'site-2', 'site-3'], NOW);
    expect(Object.keys(shots)).toEqual(['site-1']);
    expect(shots['site-1'].src).toBe('/api/previews/site-1.png');
    expect(shots['site-1'].ageLabel).toBe('2h ago');
  });

  it('skips invalid slugs and survives R2 read errors', async () => {
    const env = {
      MEDIA: {
        get: async (key: string) => {
          if (key.includes('boom')) throw new Error('r2 down');
          return { text: async () => JSON.stringify(META) };
        },
      },
    } as unknown as RuntimeEnv;
    const shots = await getPreviewShots(env, ['../evil', 'boom', 'site-1'], NOW);
    expect(Object.keys(shots)).toEqual(['site-1']);
  });

  it('is empty without a MEDIA binding (honest fallback)', async () => {
    const shots = await getPreviewShots({} as RuntimeEnv, ['site-1'], NOW);
    expect(shots).toEqual({});
  });
});
