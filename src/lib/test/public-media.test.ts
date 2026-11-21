// Unit tests for the PUBLIC media surface:
//  - publicMediaName (src/lib/media.ts): the strict traversal guard the
//    /m/[site]/[...file] route enforces
//  - isPublic (src/lib/public-paths.ts): the middleware allowlist — the only
//    paths reachable without a session.
import { describe, it, expect } from 'vitest';
import { publicMediaName, publicMediaUrl } from '../media';
import { isPublic } from '../public-paths';

describe('publicMediaName (traversal guard)', () => {
  it('accepts exactly sanitized filenames with allowlisted extensions', () => {
    expect(publicMediaName('hero.webp')).toBe('hero.webp');
    expect(publicMediaName('logo-2.svg')).toBe('logo-2.svg');
    expect(publicMediaName('doc_v1.pdf')).toBe('doc_v1.pdf');
  });

  it('rejects path traversal in every form', () => {
    expect(publicMediaName('../other-site/hero.webp')).toBeNull();
    expect(publicMediaName('..%2fhero.webp')).toBeNull();
    expect(publicMediaName('a/../hero.webp')).toBeNull();
    expect(publicMediaName('..')).toBeNull();
    expect(publicMediaName('sites/other/hero.webp')).toBeNull();
    expect(publicMediaName('\\windows\\path.png')).toBeNull();
    expect(publicMediaName('..hero.png')).toBeNull(); // contains '..'
  });

  it('rejects anything that is not its own sanitized form', () => {
    expect(publicMediaName('Hero.WEBP')).toBeNull(); // uploads are lowercased
    expect(publicMediaName('my photo.png')).toBeNull(); // spaces never stored
    expect(publicMediaName('script.php')).toBeNull(); // extension not allowlisted
    expect(publicMediaName('noextension')).toBeNull();
    expect(publicMediaName('')).toBeNull();
  });

  it('publicMediaUrl builds the /m/ route with encoding', () => {
    expect(publicMediaUrl('site-1', 'hero.webp')).toBe('/m/site-1/hero.webp');
  });
});

describe('isPublic (middleware allowlist)', () => {
  it('allows the public media route shape only', () => {
    expect(isPublic('/m/site-1/hero.webp')).toBe(true);
    expect(isPublic('/m/site-1/some_file-2.png')).toBe(true);
    // No nested segments — traversal can't even reach the route.
    expect(isPublic('/m/site-1/a/b.png')).toBe(false);
    expect(isPublic('/m/site-1/../other/hero.webp')).toBe(false);
    expect(isPublic('/m/site-1/')).toBe(false);
    expect(isPublic('/m/site-1')).toBe(false);
    expect(isPublic('/m/')).toBe(false);
    expect(isPublic('/m/UPPER/hero.webp')).toBe(false); // slugs are lowercase
  });

  it('keeps the existing public surface and nothing else', () => {
    expect(isPublic('/login')).toBe(true);
    expect(isPublic('/api/login')).toBe(true);
    expect(isPublic('/api/public/site-1/lead')).toBe(true);
    expect(isPublic('/api/public/site-1/order')).toBe(true);
    expect(isPublic('/_astro/x.css')).toBe(true);

    expect(isPublic('/')).toBe(false);
    expect(isPublic('/settings')).toBe(false);
    expect(isPublic('/notifications')).toBe(false);
    expect(isPublic('/api/users')).toBe(false);
    expect(isPublic('/api/notifications')).toBe(false);
    expect(isPublic('/api/sites/site-1/media/hero.webp')).toBe(false); // admin URL stays gated
    expect(isPublic('/api/public/site-1/anything-else')).toBe(false);
  });
});
