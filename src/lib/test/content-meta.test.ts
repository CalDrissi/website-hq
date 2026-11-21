// Unit tests — src/lib/content-meta.ts (pure frontmatter → meta parsing) and
// src/lib/site-health.ts + src/lib/domain-ssl.ts pure grading helpers.
import { describe, expect, it } from 'vitest';
import { parseContentMeta, contentMetaCacheKey } from '../content-meta';
import { gradeDeployStatus, gradeCommitAge, relTime } from '../site-health';
import { zoneCandidates } from '../domain-ssl';

describe('parseContentMeta', () => {
  it('extracts status/title/category/date/description presence', () => {
    const meta = parseContentMeta(
      '---\ntitle: A guide\nstatus: draft\ncategory: Guides\ndate: 2026-11-01\ndescription: SEO text\n---\nbody',
    );
    expect(meta).toEqual({
      status: 'draft',
      title: 'A guide',
      category: 'Guides',
      date: '2026-11-01',
      author: null,
      hasDescription: true,
    });
  });

  it('defaults: published, no category, no description', () => {
    const meta = parseContentMeta('# bare file\n');
    expect(meta.status).toBe('published');
    expect(meta.category).toBeNull();
    expect(meta.hasDescription).toBe(false);
  });

  it('cache key is per-site and versioned', () => {
    expect(contentMetaCacheKey('site-1')).toBe('contentmeta:v1:site-1');
  });
});

describe('site-health grading (pure)', () => {
  it('grades deploy statuses honestly', () => {
    expect(gradeDeployStatus('live')).toBe('ok');
    expect(gradeDeployStatus('deployed')).toBe('ok');
    expect(gradeDeployStatus('failed')).toBe('err');
    expect(gradeDeployStatus('building')).toBe('warn');
    expect(gradeDeployStatus('none')).toBe('warn');
    expect(gradeDeployStatus(undefined)).toBe('warn');
  });

  it('grades commit age (fresh ok, stale is a nudge not an outage)', () => {
    expect(gradeCommitAge(0)).toBe('ok');
    expect(gradeCommitAge(14)).toBe('ok');
    expect(gradeCommitAge(15)).toBe('warn');
    expect(gradeCommitAge(400)).toBe('warn');
  });

  it('relTime renders human ages', () => {
    const now = Date.parse('2026-11-21T12:00:00Z');
    expect(relTime('2026-11-21T11:59:40Z', now)).toBe('just now');
    expect(relTime('2026-11-21T11:22:00Z', now)).toBe('38 min ago');
    expect(relTime('2026-11-20T12:00:00Z', now)).toBe('24 h ago');
    expect(relTime('2026-11-10T12:00:00Z', now)).toBe('11 days ago');
    expect(relTime(undefined, now)).toBeNull();
    expect(relTime('not-a-date', now)).toBeNull();
  });
});

describe('domain-ssl zone candidates (pure)', () => {
  it('walks the hostname up, most specific first', () => {
    expect(zoneCandidates('www.a.example.com')).toEqual([
      'www.a.example.com',
      'a.example.com',
      'example.com',
    ]);
    expect(zoneCandidates('example.com')).toEqual(['example.com']);
  });
});
