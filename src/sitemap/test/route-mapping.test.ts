// Unit tests for the multi-layout sitemap mapping (src/sitemap/route-mapping).
// Fixtures are GENERIC (Site 1 style) — no invented brands (no-mock-data rule).
import { describe, it, expect } from 'vitest';
import {
  buildSitemapFromFileList,
  buildSitemapAuto,
  detectRepoLayout,
} from '../route-mapping';

const opts = { siteId: 'site-1', siteName: 'Site 1', generatedAt: '2026-01-01T00:00:00.000Z' };

function pathsOf(sitemap: { pages: Array<{ path: string }> }): string[] {
  return sitemap.pages.map((p) => p.path);
}

describe('detectRepoLayout', () => {
  it('detects an Astro project first', () => {
    expect(detectRepoLayout(['src/pages/index.astro', 'package.json'])).toBe('astro');
  });

  it('detects the Next.js app router', () => {
    expect(detectRepoLayout(['app/page.tsx', 'app/about/page.tsx', 'package.json'])).toBe(
      'nextjs-app',
    );
    expect(detectRepoLayout(['src/app/page.tsx'])).toBe('nextjs-app');
  });

  it('detects the Next.js pages router', () => {
    expect(detectRepoLayout(['pages/index.tsx', 'pages/blog/[slug].tsx'])).toBe('nextjs-pages');
    expect(detectRepoLayout(['src/pages/index.tsx'])).toBe('nextjs-pages');
  });

  it('detects a content-plan repo (top-level pages/ of .md files)', () => {
    expect(detectRepoLayout(['pages/01-home.md', 'briefs/notes.md'])).toBe('content-plan');
  });

  it('detects a plain static site', () => {
    expect(detectRepoLayout(['index.html', 'about/index.html'])).toBe('static-html');
  });

  it('returns null for an unmappable repo (callers keep their 422)', () => {
    expect(detectRepoLayout(['README.md', 'lib/util.ts'])).toBeNull();
    expect(detectRepoLayout([])).toBeNull();
  });

  it('prefers Astro over static html when both exist', () => {
    expect(detectRepoLayout(['src/pages/index.astro', 'public/legacy.html'])).toBe('astro');
  });
});

describe('buildSitemapAuto — Next.js pages router', () => {
  it('maps js/jsx/ts/tsx files including dynamic segments', () => {
    const res = buildSitemapAuto(
      [
        'pages/index.tsx',
        'pages/about.jsx',
        'pages/blog/index.ts',
        'pages/blog/[slug].tsx',
        'pages/docs/[...path].js',
        'package.json',
      ],
      opts,
    );
    expect(res).not.toBeNull();
    expect(res!.layout).toBe('nextjs-pages');
    const paths = pathsOf(res!.sitemap);
    expect(paths).toContain('/');
    expect(paths).toContain('/about');
    expect(paths).toContain('/blog');
    expect(paths).toContain('/blog/[slug]');
    expect(paths).toContain('/docs/[...path]');
  });

  it('excludes pages/api/** and _-prefixed files', () => {
    const res = buildSitemapAuto(
      ['pages/index.tsx', 'pages/api/hello.ts', 'pages/_app.tsx', 'pages/_document.tsx'],
      opts,
    );
    const paths = pathsOf(res!.sitemap);
    expect(paths).not.toContain('/api/hello');
    expect(paths).not.toContain('/_app');
    expect(paths).toEqual(['/']);
  });

  it('keeps the source file on each node', () => {
    const res = buildSitemapAuto(['pages/about.tsx'], opts);
    const about = res!.sitemap.pages.find((p) => p.path === '/about');
    expect(about?.sourceFile).toBe('pages/about.tsx');
  });
});

describe('buildSitemapAuto — Next.js app router', () => {
  it('maps page.* files to their directory route', () => {
    const res = buildSitemapAuto(
      [
        'app/page.tsx',
        'app/about/page.tsx',
        'app/blog/[slug]/page.tsx',
        'app/layout.tsx',
        'app/api/route.ts',
        'package.json',
      ],
      opts,
    );
    expect(res!.layout).toBe('nextjs-app');
    const paths = pathsOf(res!.sitemap);
    expect(paths).toEqual(['/', '/about', '/blog', '/blog/[slug]']);
    // layout.tsx / route.ts are not pages.
    const sources = res!.sitemap.pages.map((p) => p.sourceFile).filter(Boolean);
    expect(sources).not.toContain('app/layout.tsx');
    expect(sources).not.toContain('app/api/route.ts');
  });

  it('drops route groups "(group)" and @slots from the URL', () => {
    const res = buildSitemapAuto(
      ['app/(marketing)/pricing/page.tsx', 'app/(marketing)/page.tsx'],
      opts,
    );
    const paths = pathsOf(res!.sitemap);
    expect(paths).toContain('/pricing');
    expect(paths).toContain('/');
    expect(paths.some((p) => p.includes('('))).toBe(false);
  });

  it('supports src/app', () => {
    const res = buildSitemapAuto(['src/app/page.tsx', 'src/app/team/page.tsx'], opts);
    expect(res!.layout).toBe('nextjs-app');
    expect(pathsOf(res!.sitemap)).toEqual(['/', '/team']);
  });
});

describe('buildSitemapAuto — plain static html', () => {
  it('maps every *.html file, index.html to its directory route', () => {
    const res = buildSitemapAuto(
      ['index.html', 'about.html', 'docs/index.html', 'docs/setup.html', 'styles/site.css'],
      opts,
    );
    expect(res!.layout).toBe('static-html');
    expect(pathsOf(res!.sitemap)).toEqual(['/', '/about', '/docs', '/docs/setup']);
  });

  it('skips dot/underscore-prefixed paths', () => {
    const res = buildSitemapAuto(['index.html', '_drafts/old.html', '.backup/x.html'], opts);
    expect(pathsOf(res!.sitemap)).toEqual(['/']);
  });
});

describe('buildSitemapAuto — existing layouts still work', () => {
  it('Astro src/pages + content collections', () => {
    const res = buildSitemapAuto(
      ['src/pages/index.astro', 'src/pages/blog/[...slug].astro', 'src/content/blog/post-1.md'],
      opts,
    );
    expect(res!.layout).toBe('astro');
    expect(pathsOf(res!.sitemap)).toContain('/blog/post-1');
  });

  it('content-plan pages/ of markdown', () => {
    const res = buildSitemapAuto(['pages/01-home.md', 'pages/02-services.md'], opts);
    expect(res!.layout).toBe('content-plan');
    expect(pathsOf(res!.sitemap)).toContain('/01-home');
  });

  it('returns null for an unmappable repo', () => {
    expect(buildSitemapAuto(['README.md', 'notes/todo.txt'], opts)).toBeNull();
  });
});

describe('buildSitemapFromFileList — new options', () => {
  it('pageExtensions overrides the extension allowlist', () => {
    const sitemap = buildSitemapFromFileList(['src/pages/index.tsx', 'src/pages/a.astro'], {
      ...opts,
      pageExtensions: ['.tsx'],
    });
    expect(pathsOf(sitemap!)).toEqual(['/']);
  });

  it('excludeTopDirs skips a subtree', () => {
    const sitemap = buildSitemapFromFileList(
      ['src/pages/index.astro', 'src/pages/api/x.astro'],
      { ...opts, excludeTopDirs: ['api'] },
    );
    expect(pathsOf(sitemap!)).toEqual(['/']);
  });
});
