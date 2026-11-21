// Unit tests — src/lib/frontmatter.ts (preserving frontmatter edits).
//
// The publish/unpublish commit path rewrites ONE field and must leave every
// other byte of the file untouched — these tests pin that down, plus the two
// real-world publish conventions (status: / draft:) and new-file skeletons.
import { describe, expect, it } from 'vitest';
import {
  parseFrontmatter,
  getFrontmatterField,
  setFrontmatterField,
  getContentStatus,
  setContentStatus,
  getContentCategory,
  buildNewContentFile,
} from '../frontmatter';

const FILE = `---
title: 'Accueil : bienvenue'
status: published
seo:
  description: nested stays untouched
tags: [a, b]
---

# Accueil

Body text stays byte-for-byte. --- not a delimiter here.
`;

describe('parseFrontmatter', () => {
  it('parses top-level fields and keeps the body', () => {
    const p = parseFrontmatter(FILE);
    expect(p.has).toBe(true);
    expect(p.fields['title']).toBe('Accueil : bienvenue');
    expect(p.fields['status']).toBe('published');
    expect(p.fields['tags']).toBe('[a, b]');
    // Indented nested keys are NOT captured as top-level fields.
    expect(p.fields['description']).toBeUndefined();
    expect(p.body).toContain('# Accueil');
  });

  it('handles files without frontmatter', () => {
    const p = parseFrontmatter('# Just a body\n');
    expect(p.has).toBe(false);
    expect(p.body).toBe('# Just a body\n');
    expect(getFrontmatterField('# Just a body\n', 'title')).toBeNull();
  });
});

describe('setFrontmatterField', () => {
  it('replaces ONLY the target line, preserving everything else', () => {
    const next = setFrontmatterField(FILE, 'status', 'draft');
    expect(next).toContain('status: draft');
    // Every other byte is intact.
    expect(next.replace('status: draft', 'status: published')).toBe(FILE);
  });

  it('appends a missing field as the last frontmatter line', () => {
    const next = setFrontmatterField(FILE, 'author', 'Site 1 Owner');
    expect(next).toContain('author: Site 1 Owner\n---');
    expect(next).toContain("title: 'Accueil : bienvenue'"); // untouched
  });

  it('creates a frontmatter block when the file has none', () => {
    const next = setFrontmatterField('# Body only\n', 'status', 'draft');
    expect(next).toBe('---\nstatus: draft\n---\n\n# Body only\n');
  });

  it('quotes values that need it', () => {
    const next = setFrontmatterField('---\na: 1\n---\nbody', 'title', 'Yes: or no?');
    expect(next).toContain("title: 'Yes: or no?'");
  });
});

describe('content status (both real conventions)', () => {
  it('status: field — read + toggle', () => {
    expect(getContentStatus(FILE)).toBe('published');
    const drafted = setContentStatus(FILE, 'draft');
    expect(getContentStatus(drafted)).toBe('draft');
    expect(drafted).toContain('status: draft');
  });

  it('draft: boolean convention is honored on toggle', () => {
    const astro = '---\ntitle: Post\ndraft: true\n---\nbody\n';
    expect(getContentStatus(astro)).toBe('draft');
    const published = setContentStatus(astro, 'published');
    expect(published).toContain('draft: false');
    expect(published).not.toContain('status:'); // keeps the file's OWN convention
    expect(getContentStatus(published)).toBe('published');
  });

  it('no frontmatter / no field = published (in-repo content renders)', () => {
    expect(getContentStatus('# plain\n')).toBe('published');
    expect(getContentStatus('---\ntitle: x\n---\n')).toBe('published');
  });
});

describe('getContentCategory', () => {
  it('reads category: then categories: (first inline item)', () => {
    expect(getContentCategory('---\ncategory: Guides\n---\n')).toBe('Guides');
    expect(getContentCategory('---\ncategories: [Sports, News]\n---\n')).toBe('Sports');
    expect(getContentCategory('---\ntitle: x\n---\n')).toBeNull();
  });
});

describe('buildNewContentFile', () => {
  it('builds frontmatter + H1 skeleton', () => {
    const f = buildNewContentFile({ title: 'New page', status: 'draft' });
    expect(f.startsWith('---\ntitle: New page\nstatus: draft\n---\n\n# New page\n')).toBe(true);
    expect(getContentStatus(f)).toBe('draft');
  });

  it('stamps date/category/body for posts', () => {
    const f = buildNewContentFile({
      title: 'A post',
      status: 'draft',
      date: '2026-11-21',
      category: 'Guides',
      body: 'Draft body.',
    });
    expect(f).toContain('date: 2026-11-21');
    expect(f).toContain('category: Guides');
    expect(f).toContain('Draft body.');
  });
});
