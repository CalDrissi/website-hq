// Unit tests — src/lib/markets.ts pure helpers (repo locale detection,
// hreflang parsing). The live-probe function does network IO and is exercised
// by the live verification, not unit tests.
import { describe, expect, it } from 'vitest';
import { detectRepoLocales, hasI18nConfig, parseHreflang, parseHtmlLang } from '../markets';

describe('detectRepoLocales', () => {
  it('detects Astro per-locale route dirs with page counts', () => {
    const locales = detectRepoLocales([
      'src/pages/index.astro',
      'src/pages/fr/index.astro',
      'src/pages/fr/tarifs.astro',
      'src/pages/en/index.astro',
      'src/pages/components/Nav.astro', // "components" is not a locale
    ]);
    expect(locales.map((l) => l.code)).toEqual(['en', 'fr']);
    expect(locales.find((l) => l.code === 'fr')?.pageCount).toBe(2);
    expect(locales.find((l) => l.code === 'en')?.pageCount).toBe(1);
  });

  it('detects market overlays, translation bundles and locale collections', () => {
    const locales = detectRepoLocales([
      'content/markets/de.ts',
      'src/locales/nl.json',
      'locales/pt/common.yml',
      'src/content/blog/fr/post-1.md',
    ]);
    expect(locales.map((l) => l.code).sort()).toEqual(['de', 'fr', 'nl', 'pt']);
    expect(locales.find((l) => l.code === 'de')?.evidence).toBe('content/markets/de.ts');
  });

  it('normalizes code-REGION and underscores', () => {
    const locales = detectRepoLocales(['locales/fr_FR.json', 'src/pages/en-GB/index.astro']);
    expect(locales.map((l) => l.code).sort()).toEqual(['en-gb', 'fr-fr']);
  });

  it('empty/flat repos (like a docs-only pages/ tree) yield no locales', () => {
    expect(detectRepoLocales([])).toEqual([]);
    expect(
      detectRepoLocales(['pages/01-accueil.md', 'pages/05-tarifs.md', 'README.md']),
    ).toEqual([]);
  });

  it('ignores two-letter dirs that are not languages', () => {
    expect(detectRepoLocales(['src/pages/ui/button.astro', 'locales/db.json'])).toEqual([]);
  });
});

describe('hasI18nConfig', () => {
  it('finds i18n dirs/config files', () => {
    expect(hasI18nConfig(['src/i18n/index.ts'])).toBe('src/i18n/index.ts');
    expect(hasI18nConfig(['i18n.json'])).toBe('i18n.json');
    expect(hasI18nConfig(['src/pages/index.astro'])).toBeNull();
  });
});

describe('parseHreflang / parseHtmlLang', () => {
  const html = `<!doctype html><html lang="fr"><head>
    <link rel="alternate" hreflang="fr" href="https://site1.example/fr">
    <link rel="alternate" hreflang="en" href="https://site1.example/en">
    <link rel="alternate" hreflang="x-default" href="https://site1.example/fr">
    <link rel="stylesheet" href="/x.css">
  </head><body></body></html>`;

  it('extracts alternate hreflang links only', () => {
    const links = parseHreflang(html);
    expect(links).toEqual([
      { lang: 'fr', href: 'https://site1.example/fr' },
      { lang: 'en', href: 'https://site1.example/en' },
      { lang: 'x-default', href: 'https://site1.example/fr' },
    ]);
  });

  it('handles attribute order variations and single quotes', () => {
    const links = parseHreflang(`<link href='/de' hreflang='DE' rel='alternate'>`);
    expect(links).toEqual([{ lang: 'de', href: '/de' }]);
  });

  it('returns [] when there are no alternates', () => {
    expect(parseHreflang('<html><head></head></html>')).toEqual([]);
  });

  it('reads the html lang attribute', () => {
    expect(parseHtmlLang(html)).toBe('fr');
    expect(parseHtmlLang('<html><body/></html>')).toBeNull();
  });
});
