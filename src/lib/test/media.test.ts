// Unit tests — R2 media-library pure helpers (src/lib/media.ts).
import { describe, it, expect } from 'vitest';
import {
  mediaPrefix,
  fileExtension,
  isImageFile,
  sanitizeMediaFilename,
  mediaContentType,
  validateUpload,
  formatBytes,
  MEDIA_MAX_BYTES,
} from '../media';

describe('mediaPrefix', () => {
  it('scopes keys per site', () => {
    expect(mediaPrefix('site-1')).toBe('sites/site-1/');
  });
});

describe('fileExtension / isImageFile', () => {
  it('extracts lowercase extensions', () => {
    expect(fileExtension('Hero.PNG')).toBe('png');
    expect(fileExtension('noext')).toBe('');
  });
  it('flags image types for thumbnails', () => {
    expect(isImageFile('a.webp')).toBe(true);
    expect(isImageFile('logo.svg')).toBe(true);
    expect(isImageFile('doc.pdf')).toBe(false);
  });
});

describe('sanitizeMediaFilename', () => {
  it('lowercases and normalizes spaces', () => {
    expect(sanitizeMediaFilename('Hero Image Final.PNG')).toBe('hero-image-final.png');
  });
  it('strips path traversal — basename only', () => {
    expect(sanitizeMediaFilename('../../etc/passwd.png')).toBe('passwd.png');
    expect(sanitizeMediaFilename('a/b/c.webp')).toBe('c.webp');
  });
  it('rejects disallowed or missing extensions', () => {
    expect(sanitizeMediaFilename('script.exe')).toBeNull();
    expect(sanitizeMediaFilename('noext')).toBeNull();
    expect(sanitizeMediaFilename('.png')).toBeNull(); // no stem
  });
  it('collapses repeated separators and trims edges', () => {
    expect(sanitizeMediaFilename('--weird__name--.jpg')).toBe('weird-name.jpg');
  });
});

describe('validateUpload', () => {
  it('accepts a normal image', () => {
    const r = validateUpload('photo.jpg', 2048);
    expect(r).toEqual({ ok: true, filename: 'photo.jpg' });
  });
  it('rejects the wrong type with the allowlist in the message', () => {
    const r = validateUpload('malware.exe', 10);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('not an accepted file type');
  });
  it('rejects empty and oversized files', () => {
    expect(validateUpload('a.png', 0).ok).toBe(false);
    const big = validateUpload('a.png', MEDIA_MAX_BYTES + 1);
    expect(big.ok).toBe(false);
    if (!big.ok) expect(big.error).toContain('10 MB');
  });
});

describe('mediaContentType', () => {
  it('maps extensions to served types', () => {
    expect(mediaContentType('a.svg')).toBe('image/svg+xml');
    expect(mediaContentType('a.jpeg')).toBe('image/jpeg');
  });
});

describe('formatBytes', () => {
  it('formats B / KB / MB', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(184 * 1024)).toBe('184 KB');
    expect(formatBytes(10 * 1024 * 1024)).toBe('10 MB');
    expect(formatBytes(1.5 * 1024 * 1024)).toBe('1.5 MB');
  });
});
