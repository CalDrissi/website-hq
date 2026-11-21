// Unit tests — src/lib/content-naming.ts (new page/post path generation).
// Fixtures use generic repo shapes (Site 1 style content-plan, plain Astro) —
// never invented brands.
import { describe, expect, it } from 'vitest';
import { newPagePath, newPostPath, slugifyTitle } from '../content-naming';

const CONTENT_PLAN = [
  'pages/01-accueil.md',
  'pages/02-services.md',
  'pages/10-contact.md',
  'content/notes.md',
  'README.md',
];

const ASTRO = ['src/pages/index.astro', 'src/pages/about.md', 'src/content/blog/first.md', 'package.json'];

describe('slugifyTitle', () => {
  it('slugifies with accents folded', () => {
    expect(slugifyTitle('Domiciliation à Agadir!')).toBe('domiciliation-a-agadir');
    expect(slugifyTitle('  Hello   World ')).toBe('hello-world');
  });
});

describe('newPagePath', () => {
  it('content-plan repo: continues the NN- numbering', () => {
    const r = newPagePath(CONTENT_PLAN, 'Tarifs');
    expect(r).toEqual({ ok: true, path: 'pages/11-tarifs.md' });
  });

  it('content-plan repo without numbering: plain slug', () => {
    const r = newPagePath(['pages/accueil.md'], 'Tarifs');
    expect(r).toEqual({ ok: true, path: 'pages/tarifs.md' });
  });

  it('dedupes an existing path', () => {
    const r = newPagePath(['pages/tarifs.md'], 'Tarifs');
    expect(r).toEqual({ ok: true, path: 'pages/tarifs-2.md' });
  });

  it('astro repo: src/pages/<slug>.md', () => {
    const r = newPagePath(ASTRO, 'New Page');
    expect(r).toEqual({ ok: true, path: 'src/pages/new-page.md' });
  });

  it('refuses Next.js repos honestly (a .md commit would not render)', () => {
    const r = newPagePath(['app/page.tsx', 'app/about/page.tsx', 'package.json'], 'X page');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('Next.js');
  });

  it('refuses an empty/unsluggable title', () => {
    expect(newPagePath(CONTENT_PLAN, '!!!').ok).toBe(false);
  });
});

describe('newPostPath', () => {
  it('follows the directory existing posts live in', () => {
    const r = newPostPath(ASTRO, 'Second Post', ['src/content/blog/first.md']);
    expect(r).toEqual({ ok: true, path: 'src/content/blog/second-post.md' });
  });

  it('astro repo with no posts yet: src/content/blog default', () => {
    const r = newPostPath(ASTRO, 'First Post', []);
    expect(r).toEqual({ ok: true, path: 'src/content/blog/first-post.md' });
  });

  it('content-plan repo with no posts: content/blog default', () => {
    const r = newPostPath(CONTENT_PLAN, 'First Post', []);
    expect(r).toEqual({ ok: true, path: 'content/blog/first-post.md' });
  });

  it('refuses when the repo has nowhere a post would render from', () => {
    const r = newPostPath(['index.html'], 'Post', []);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('no blog collection');
  });
});
