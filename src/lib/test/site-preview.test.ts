// Live-preview frameability — pure verdict logic. The iframe only renders when
// the production site VERIFIABLY allows embedding; everything else falls back
// to the letter tile with an honest reason.
import { describe, it, expect } from 'vitest';
import { verdictFromHeaders, frameVerdictKey, FRAME_VERDICT_TTL_SECONDS } from '../site-preview';

const HQ = 'https://websites.virtusoperandi.com';

describe('verdictFromHeaders', () => {
  it('allows framing when no framing headers are present (2xx)', () => {
    expect(verdictFromHeaders(200, {}, HQ)).toEqual({ ok: true });
    expect(verdictFromHeaders(200, { xfo: null, csp: null }, HQ)).toEqual({ ok: true });
  });

  it('blocks on X-Frame-Options DENY / SAMEORIGIN (any casing)', () => {
    expect(verdictFromHeaders(200, { xfo: 'DENY' }, HQ).ok).toBe(false);
    expect(verdictFromHeaders(200, { xfo: 'sameorigin' }, HQ).ok).toBe(false);
    expect(verdictFromHeaders(200, { xfo: 'SameOrigin' }, HQ).reason).toContain('X-Frame-Options');
  });

  it('ignores a non-restrictive X-Frame-Options value', () => {
    expect(verdictFromHeaders(200, { xfo: 'ALLOWALL' }, HQ).ok).toBe(true);
  });

  it("blocks on CSP frame-ancestors 'none'", () => {
    const v = verdictFromHeaders(200, { csp: "default-src 'self'; frame-ancestors 'none'" }, HQ);
    expect(v.ok).toBe(false);
    expect(v.reason).toContain('frame-ancestors');
  });

  it("blocks on frame-ancestors 'self' (that is the SITE's origin, not ours)", () => {
    expect(verdictFromHeaders(200, { csp: "frame-ancestors 'self'" }, HQ).ok).toBe(false);
  });

  it('allows frame-ancestors * and https:', () => {
    expect(verdictFromHeaders(200, { csp: 'frame-ancestors *' }, HQ).ok).toBe(true);
    expect(verdictFromHeaders(200, { csp: 'frame-ancestors https:' }, HQ).ok).toBe(true);
  });

  it('allows when the HQ origin (or a wildcard covering it) is listed', () => {
    expect(
      verdictFromHeaders(200, { csp: `frame-ancestors 'self' ${HQ}` }, HQ).ok,
    ).toBe(true);
    expect(
      verdictFromHeaders(200, { csp: 'frame-ancestors *.virtusoperandi.com' }, HQ).ok,
    ).toBe(true);
    expect(
      verdictFromHeaders(200, { csp: 'frame-ancestors websites.virtusoperandi.com' }, HQ).ok,
    ).toBe(true);
  });

  it('blocks when frame-ancestors lists only OTHER origins', () => {
    expect(
      verdictFromHeaders(200, { csp: 'frame-ancestors https://example.com' }, HQ).ok,
    ).toBe(false);
  });

  it('a CSP without frame-ancestors does not block', () => {
    expect(verdictFromHeaders(200, { csp: "default-src 'self'; img-src *" }, HQ).ok).toBe(true);
  });

  it('blocks on HTTP error statuses with the status in the reason', () => {
    const v = verdictFromHeaders(503, {}, HQ);
    expect(v.ok).toBe(false);
    expect(v.reason).toBe('site responded HTTP 503');
  });

  it('cache key + TTL are stable contracts', () => {
    expect(frameVerdictKey('virtus-business-center')).toBe('preview:frame:virtus-business-center');
    expect(FRAME_VERDICT_TTL_SECONDS).toBe(3600);
  });
});
