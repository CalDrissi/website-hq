// Unit tests for the multi-layout sitemap mapping (src/sitemap/route-mapping).
// Fixtures are GENERIC (Site 1 style) — no invented brands (no-mock-data rule).
import { describe, it, expect } from 'vitest';
import {
  buildSitemapFromFileList,
  buildSitemapAuto,
  detectRepoLayout,
  detectRepoLayoutDetailed,
  MAX_STATIC_HTML_PAGES,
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

describe('buildSitemapAuto — app project in a subfolder', () => {
  // Generic Site 1 fixture: Astro app under site-app/, locale dirs, plus the
  // kind of public/ html fragments that used to fool the static-html fallback.
  const subfolderAstro = [
    'README.md',
    'site-app/astro.config.mjs',
    'site-app/package.json',
    'site-app/src/pages/index.astro',
    'site-app/src/pages/about.astro',
    'site-app/src/pages/fr/index.astro',
    'site-app/src/pages/fr/about.astro',
    'site-app/src/pages/ma-fr/index.astro',
    'site-app/src/pages/ma-en/index.astro',
    'site-app/public/lib-frags/frag-1.html',
    'site-app/public/lib-frags/frag-2.html',
    'site-app/public/robots.txt',
  ];

  it('detects an Astro app one directory deep', () => {
    expect(detectRepoLayoutDetailed(subfolderAstro)).toEqual({ layout: 'astro', root: 'site-app' });
    expect(detectRepoLayout(subfolderAstro)).toBe('astro');
  });

  it('maps routes site-relative with locale roots, no public/ fragments', () => {
    const res = buildSitemapAuto(subfolderAstro, opts);
    expect(res).not.toBeNull();
    expect(res!.layout).toBe('astro');
    expect(res!.root).toBe('site-app');
    const paths = pathsOf(res!.sitemap);
    expect(paths).toEqual(['/', '/about', '/fr', '/fr/about', '/ma-en', '/ma-fr']);
    expect(paths.some((p) => p.includes('lib-frags') || p.includes('site-app'))).toBe(false);
  });

  it('keeps sourceFile repo-root-relative so provider links resolve', () => {
    const res = buildSitemapAuto(subfolderAstro, opts);
    const home = res!.sitemap.pages.find((p) => p.path === '/');
    const fr = res!.sitemap.pages.find((p) => p.path === '/fr');
    expect(home?.sourceFile).toBe('site-app/src/pages/index.astro');
    expect(fr?.sourceFile).toBe('site-app/src/pages/fr/index.astro');
  });

  it('ALWAYS prefers a subfolder app over the static-html fallback', () => {
    // Loose .html at the root must not win over the detected app.
    expect(detectRepoLayoutDetailed(['legacy.html', ...subfolderAstro])).toEqual({
      layout: 'astro',
      root: 'site-app',
    });
  });

  it('detects a subfolder Next.js app router too', () => {
    expect(detectRepoLayoutDetailed(['web/app/page.tsx', 'web/app/team/page.tsx'])).toEqual({
      layout: 'nextjs-app',
      root: 'web',
    });
    const res = buildSitemapAuto(['web/app/page.tsx', 'web/app/team/page.tsx'], opts);
    expect(pathsOf(res!.sitemap)).toEqual(['/', '/team']);
    expect(res!.sitemap.pages.find((p) => p.path === '/team')?.sourceFile).toBe(
      'web/app/team/page.tsx',
    );
  });

  it('a root app still wins over subfolder scanning (root = "")', () => {
    expect(detectRepoLayoutDetailed(['src/pages/index.astro'])).toEqual({
      layout: 'astro',
      root: '',
    });
  });
});

describe('buildSitemapAuto — static-html sanity', () => {
  it('excludes public/, assets/, dist/, node_modules/ and lib-frags dirs', () => {
    const res = buildSitemapAuto(
      [
        'index.html',
        'contact.html',
        'public/frag.html',
        'assets/widget.html',
        'dist/index.html',
        'node_modules/pkg/docs.html',
        'lib-frags/section-1.html',
        'theme/lib-frags/section-2.html',
      ],
      opts,
    );
    expect(res!.layout).toBe('static-html');
    expect(pathsOf(res!.sitemap)).toEqual(['/', '/contact']);
  });

  it('returns null (422) for an implausible static page count instead of garbage', () => {
    const many = Array.from({ length: MAX_STATIC_HTML_PAGES + 1 }, (_, i) => `page-${i}.html`);
    expect(detectRepoLayout(many)).toBeNull();
    expect(buildSitemapAuto(many, opts)).toBeNull();
  });

  it('still maps a plausible static site', () => {
    const few = Array.from({ length: 20 }, (_, i) => `page-${i}.html`);
    expect(buildSitemapAuto(few, opts)!.layout).toBe('static-html');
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
