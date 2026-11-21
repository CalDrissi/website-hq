// Unit tests — pure SEO-audit parsing (src/lib/seo-audit.ts).
import { describe, it, expect } from 'vitest';
import { auditHtml, auditRobotsTxt, parseSitemapXml, seoScore, type SeoCheck } from '../seo-audit';

const byId = (checks: SeoCheck[], id: string) => checks.find((c) => c.id === id)!;

const GOOD_HTML = `<!DOCTYPE html><html lang="fr"><head>
<title>Coworking et domiciliation à Agadir | Virtus Business Center</title>
<meta name="description" content="Centre d'affaires à Agadir : coworking, domiciliation d'entreprise, bureaux privés et salles de réunion au meilleur prix.">
<link rel="canonical" href="https://example.com/fr">
<meta property="og:title" content="Coworking à Agadir">
<meta property="og:description" content="Centre d'affaires à Agadir.">
<meta property="og:image" content="https://example.com/og.png">
</head><body><h1>Votre entreprise commence ici</h1></body></html>`;

describe('auditHtml', () => {
  it('passes a well-formed page on every check', () => {
    const checks = auditHtml(GOOD_HTML, 'https://example.com/fr');
    for (const id of ['title', 'description', 'h1', 'canonical', 'og', 'lang']) {
      expect(byId(checks, id).status, id).toBe('pass');
    }
  });

  it('fails missing title / description / h1 / og', () => {
    const checks = auditHtml('<html><head></head><body><p>hi</p></body></html>', 'x');
    expect(byId(checks, 'title').status).toBe('fail');
    expect(byId(checks, 'description').status).toBe('fail');
    expect(byId(checks, 'h1').status).toBe('fail');
    expect(byId(checks, 'og').status).toBe('fail');
    expect(byId(checks, 'canonical').status).toBe('warn');
    expect(byId(checks, 'lang').status).toBe('warn');
  });

  it('warns on multiple h1s and overlong title', () => {
    const html = `<html lang="en"><head><title>${'x'.repeat(80)}</title></head>
      <body><h1>a</h1><h1>b</h1></body></html>`;
    const checks = auditHtml(html, 'x');
    expect(byId(checks, 'h1').status).toBe('warn');
    expect(byId(checks, 'h1').detail).toContain('2');
    expect(byId(checks, 'title').status).toBe('warn');
  });

  it('warns on partially missing Open Graph tags, naming them', () => {
    const html = `<html lang="en"><head><title>A fine page title here</title>
      <meta property="og:title" content="t"></head><body><h1>t</h1></body></html>`;
    const og = byId(auditHtml(html, 'x'), 'og');
    expect(og.status).toBe('warn');
    expect(og.detail).toContain('og:description');
    expect(og.detail).toContain('og:image');
  });

  it('handles single-quoted attributes and property order', () => {
    const html = `<html lang='de'><head><title>Ein ordentlicher Seitentitel</title>
      <meta content='Eine ausreichend lange Beschreibung dieser Seite, mit allem was dazu gehört und noch etwas mehr.' name='description'>
      </head><body><h1>x</h1></body></html>`;
    const checks = auditHtml(html, 'x');
    expect(byId(checks, 'description').status).toBe('pass');
    expect(byId(checks, 'lang').detail).toContain('de');
  });
});

describe('auditRobotsTxt', () => {
  it('finds the sitemap reference', () => {
    const r = auditRobotsTxt('User-agent: *\nAllow: /\n\nSitemap: https://x.com/sitemap.xml\n');
    expect(r.sitemapRef).toBe('https://x.com/sitemap.xml');
    expect(r.disallowAll).toBe(false);
  });
  it('detects a blanket disallow', () => {
    const r = auditRobotsTxt('User-agent: *\nDisallow: /\n');
    expect(r.disallowAll).toBe(true);
  });
  it('does not flag per-bot disallows as blanket', () => {
    const r = auditRobotsTxt('User-agent: BadBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n');
    expect(r.disallowAll).toBe(false);
  });
});

describe('parseSitemapXml', () => {
  it('counts urlset entries', () => {
    const xml = '<?xml version="1.0"?><urlset><url><loc>a</loc></url><url><loc>b</loc></url></urlset>';
    expect(parseSitemapXml(xml)).toEqual({ kind: 'urlset', locCount: 2 });
  });
  it('recognizes a sitemap index', () => {
    const xml = '<sitemapindex><sitemap><loc>a.xml</loc></sitemap></sitemapindex>';
    expect(parseSitemapXml(xml)).toEqual({ kind: 'index', locCount: 1 });
  });
  it('is honest about unknown payloads', () => {
    expect(parseSitemapXml('<html></html>').kind).toBe('unknown');
  });
});

describe('seoScore', () => {
  it('scores pass=1, warn=0.5, fail=0', () => {
    expect(seoScore(['pass', 'pass'])).toBe(100);
    expect(seoScore(['pass', 'fail'])).toBe(50);
    expect(seoScore(['warn', 'warn'])).toBe(50);
    expect(seoScore([])).toBe(0);
  });
});
