// Unit tests — src/lib/pricing-data.ts (pricing file detection + parsing).
// The markdown fixture mirrors the REAL shape of the vbc content repo's
// pages/05-tarifs.md (GFM tables with Formule/Prix HT/Inclus columns).
import { describe, expect, it } from 'vitest';
import {
  findPricingFiles,
  parsePricingMarkdown,
  parsePricingJson,
  parsePricingFile,
} from '../pricing-data';

describe('findPricingFiles', () => {
  it('finds pricing-shaped names and ranks content files first', () => {
    const files = findPricingFiles([
      'src/lib/pricing.ts',
      'pages/05-tarifs.md',
      'data/plans.json',
      'README.md',
      'node_modules/pkg/pricing.md',
      'src/pages/index.astro',
    ]);
    expect(files).toEqual(['pages/05-tarifs.md', 'data/plans.json', 'src/lib/pricing.ts']);
  });

  it('matches files inside a pricing/ dir and returns [] when none', () => {
    expect(findPricingFiles(['pricing/summer.md'])).toEqual(['pricing/summer.md']);
    expect(findPricingFiles(['pages/01-accueil.md', 'src/app.ts'])).toEqual([]);
  });
});

describe('parsePricingMarkdown', () => {
  const md = `# Page — Tarifs

## \`#domiciliation\` → \`?sujet=domiciliation\`

| Formule | Prix HT | Inclus |
| --- | --- | --- |
| Siège | 390 DH / mois | Adresse, contrat |
| **Siège+** · Le plus choisi | 790 DH / mois | Scan 24 h, salle |

## Not a pricing table

| Colonne A | Colonne B |
| --- | --- |
| x | y |

\`\`\`mermaid
| fake | table in code fence |
| --- | --- |
| Prix | 1 |
\`\`\`

## \`#creation\`

| Formule | Prix HT | Inclus |
| --- | --- | --- |
| Création | 6 900 DH | Étapes 1 à 7 |
`;

  it('extracts sections, plans, prices, details and the featured badge', () => {
    const parsed = parsePricingMarkdown(md);
    expect(parsed.sections).toHaveLength(2);
    expect(parsed.sections[0].heading).toBe('#domiciliation');
    expect(parsed.sections[0].plans).toEqual([
      { name: 'Siège', price: '390 DH / mois', detail: 'Adresse, contrat' },
      { name: 'Siège+', price: '790 DH / mois', detail: 'Scan 24 h, salle', highlighted: true },
    ]);
    expect(parsed.sections[1].plans[0]).toEqual({
      name: 'Création',
      price: '6 900 DH',
      detail: 'Étapes 1 à 7',
    });
  });

  it('skips non-pricing tables and code fences; counts currency hints', () => {
    const parsed = parsePricingMarkdown(md);
    expect(parsed.sections.some((s) => s.heading === 'Not a pricing table')).toBe(false);
    expect(parsed.currencyHints[0]).toBe('DH');
  });

  it('returns empty for prose without pricing tables', () => {
    expect(parsePricingMarkdown('# Hello\n\nJust text.')).toEqual({
      sections: [],
      currencyHints: [],
    });
  });
});

describe('parsePricingJson', () => {
  it('parses a plans array with currency and popular flag', () => {
    const parsed = parsePricingJson(
      JSON.stringify({
        plans: [
          { name: 'Basic', price: 10, currency: 'EUR' },
          { name: 'Pro', price: '25', currency: 'EUR', popular: true },
        ],
      }),
    );
    expect(parsed.sections[0].plans).toEqual([
      { name: 'Basic', price: '10 EUR' },
      { name: 'Pro', price: '25 EUR', highlighted: true },
    ]);
    expect(parsed.currencyHints).toEqual(['EUR']);
  });

  it('is honest on unparseable input', () => {
    expect(parsePricingJson('not json').sections).toEqual([]);
    expect(parsePricingJson('{"foo": 1}').sections).toEqual([]);
    expect(parsePricingJson('[{"noName": true}]').sections).toEqual([]);
  });
});

describe('parsePricingFile dispatch', () => {
  it('routes by extension; unknown formats yield the empty honest state', () => {
    expect(parsePricingFile('a/pricing.md', '| Plan | Price |\n| --- | --- |\n| A | 1 € |').sections).toHaveLength(1);
    expect(parsePricingFile('a/plans.json', '[{"name":"A","price":1}]').sections).toHaveLength(1);
    expect(parsePricingFile('a/pricing.ts', 'export const plans = []').sections).toEqual([]);
  });
});
