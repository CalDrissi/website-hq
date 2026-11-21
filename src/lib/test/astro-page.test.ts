// Astro component-page builder — the ROUND-TRIP + section-ops + content-edit
// suite. The sacred invariant mirrors md-blocks: serializeAstroPage(parse(x))
// === x byte-identical, proven on the REAL virtus-ai-agency index.astro (style
// block, self-closing component tags, layout wrapper and all).
import { describe, it, expect } from 'vitest';
import {
  parseAstroPage,
  serializeAstroPage,
  sectionIndices,
  toggleCommentBlock,
  importedComponents,
  frontmatterScriptLength,
  type AstroBlock,
} from '../astro-page';
import {
  parseComponentContent,
  applyContentEdits,
  unescapeJsString,
  escapeJsString,
  componentImportPath,
  resolveComponentRepoPath,
} from '../astro-component';

// The REAL astro-site/src/pages/index.astro (verbatim — incl. the leading
// frontmatter imports, the <PageLayout><main> wrapper, 11 self-closing section
// components, and the global <style> block). Round-trip MUST be byte-identical.
const INDEX_ASTRO = `---
import PageLayout from "../layouts/PageLayout.astro";
import Hero from "../components/Hero.astro";
import Integration from "../components/Integration.astro";
import Features from "../components/Features.astro";
import WhoWeAre from "../components/WhoWeAre.astro";
import Vision from "../components/Vision.astro";
import WhatWeDo from "../components/WhatWeDo.astro";
import OurApproach from "../components/OurApproach.astro";
import Testimonial from "../components/Testimonial.astro";
import Pricing from "../components/Pricing.astro";
import FAQ from "../components/FAQ.astro";
import CTA from "../components/CTA.astro";
---

<PageLayout>
  <main class="home-main bg-background-6">
    <Hero />
    <Integration />
    <WhatWeDo />
    <Vision />
    <Testimonial />
    <Features />
    <WhoWeAre />
    <OurApproach />
    <Pricing />
    <FAQ />
    <CTA />
  </main>
</PageLayout>

<style is:global>
  /* Normalize the vertical rhythm between stacked homepage sections. */
  .home-main > section:not(:first-child) {
    padding-top: 48px !important;
    padding-bottom: 48px !important;
  }
</style>
`;

describe('parseAstroPage round-trip', () => {
  it('is byte-identical on the real index.astro', () => {
    expect(serializeAstroPage(parseAstroPage(INDEX_ASTRO))).toBe(INDEX_ASTRO);
  });

  it('splits the layout into one block per section component', () => {
    const page = parseAstroPage(INDEX_ASTRO);
    const comps = page.blocks.filter((b) => b.kind === 'component');
    expect(comps.map((b) => b.name)).toEqual([
      'Hero', 'Integration', 'WhatWeDo', 'Vision', 'Testimonial',
      'Features', 'WhoWeAre', 'OurApproach', 'Pricing', 'FAQ', 'CTA',
    ]);
    // None are commented-out.
    expect(comps.every((b) => !b.disabled)).toBe(true);
  });

  it('keeps the frontmatter + <style> block as locked raw blocks', () => {
    const page = parseAstroPage(INDEX_ASTRO);
    expect(page.blocks[0].kind).toBe('frontmatter');
    expect(page.blocks[0].locked).toBe(true);
    const raws = page.blocks.filter((b) => b.kind === 'raw');
    expect(raws.some((b) => b.text.includes('<style is:global>'))).toBe(true);
    expect(raws.every((b) => b.locked)).toBe(true);
  });

  it('frontmatter length covers exactly the --- … --- script', () => {
    const len = frontmatterScriptLength(INDEX_ASTRO);
    expect(INDEX_ASTRO.slice(0, len).startsWith('---\n')).toBe(true);
    expect(INDEX_ASTRO.slice(0, len).trimEnd().endsWith('---')).toBe(true);
    expect(INDEX_ASTRO.slice(len).trimStart().startsWith('<PageLayout>')).toBe(true);
  });

  it('round-trips a page with NO frontmatter', () => {
    const noFm = `<Layout>\n  <A />\n  <B />\n</Layout>\n`;
    expect(serializeAstroPage(parseAstroPage(noFm))).toBe(noFm);
    const comps = parseAstroPage(noFm).blocks.filter((b) => b.kind === 'component');
    expect(comps.map((b) => b.name)).toEqual(['A', 'B']);
  });

  it('round-trips CRLF and a missing trailing newline', () => {
    const crlf = INDEX_ASTRO.replace(/\n/g, '\r\n').replace(/\r\n$/, '');
    expect(serializeAstroPage(parseAstroPage(crlf))).toBe(crlf);
  });
});

describe('section operations', () => {
  it('reorder: move Integration above Hero stays byte-safe on no-op reverse', () => {
    const page = parseAstroPage(INDEX_ASTRO);
    const idx = sectionIndices(page);
    const [a, b] = [idx[0], idx[1]];
    // swap blocks a,b then swap back → identical
    const tmp = page.blocks[a];
    page.blocks[a] = page.blocks[b];
    page.blocks[b] = tmp;
    const tmp2 = page.blocks[a];
    page.blocks[a] = page.blocks[b];
    page.blocks[b] = tmp2;
    expect(serializeAstroPage(page)).toBe(INDEX_ASTRO);
  });

  it('reorder actually changes the emitted order', () => {
    const page = parseAstroPage(INDEX_ASTRO);
    const idx = sectionIndices(page);
    const tmp = page.blocks[idx[0]];
    page.blocks[idx[0]] = page.blocks[idx[1]];
    page.blocks[idx[1]] = tmp;
    const out = serializeAstroPage(page);
    expect(out.indexOf('<Integration />')).toBeLessThan(out.indexOf('<Hero />'));
  });

  it('remove: deleting a section drops exactly that tag', () => {
    const page = parseAstroPage(INDEX_ASTRO);
    const idx = sectionIndices(page);
    // remove Pricing (index 8 among components)
    const pricingBlockIdx = idx[8];
    expect(page.blocks[pricingBlockIdx].name).toBe('Pricing');
    page.blocks.splice(pricingBlockIdx, 1);
    const out = serializeAstroPage(page);
    expect(out).not.toContain('<Pricing />');
    expect(out).toContain('<OurApproach />');
    expect(out).toContain('<FAQ />');
  });

  it('toggle-comment: disable then re-enable restores the exact tag', () => {
    const page = parseAstroPage(INDEX_ASTRO);
    const idx = sectionIndices(page);
    const block = page.blocks[idx[0]];
    expect(block.name).toBe('Hero');
    toggleCommentBlock(block);
    expect(block.disabled).toBe(true);
    expect(block.text).toBe('<!-- <Hero /> -->');
    toggleCommentBlock(block);
    expect(block.disabled).toBe(false);
    expect(block.text).toBe('<Hero />');
    expect(serializeAstroPage(page)).toBe(INDEX_ASTRO);
  });

  it('parses an already-commented component back as a disabled block', () => {
    const src = `<Layout>\n  <A />\n  <!-- <B /> -->\n  <C />\n</Layout>\n`;
    const page = parseAstroPage(src);
    const comps = page.blocks.filter((b) => b.kind === 'component');
    expect(comps.map((b) => [b.name, b.disabled])).toEqual([
      ['A', false], ['B', true], ['C', false],
    ]);
    expect(serializeAstroPage(page)).toBe(src);
  });

  it('importedComponents lists the page imports', () => {
    expect(importedComponents(INDEX_ASTRO)).toEqual([
      'PageLayout', 'Hero', 'Integration', 'Features', 'WhoWeAre', 'Vision',
      'WhatWeDo', 'OurApproach', 'Testimonial', 'Pricing', 'FAQ', 'CTA',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Per-section content editing
// ---------------------------------------------------------------------------

// A faithful slice of the REAL WhoWeAre.astro inline-i18n model.
const WHOWEARE = `---
import { toLocale, localizedPath } from "../i18n/config";
const locale = toLocale(Astro.currentLocale);
const L = (p) => localizedPath(locale, p);
const T = {
  en: {
    heading: "Who we are",
    sub: "A senior software team that builds the products businesses depend on, and keeps them running.",
    card1Title: "Senior by default",
    card1Body: "No juniors learning on your budget.",
  },
  fr: {
    heading: "Qui nous sommes",
    sub: "Une equipe logicielle senior.",
    card1Title: "Des seniors par defaut",
    card1Body: "Pas de juniors.",
  },
};
const t = T[locale];
---

<section>
  <h2>{t.heading}</h2>
  <p>{t.sub}</p>
</section>
`;

// A faithful slice of the REAL Hero.astro section-fragment model.
const HERO = `---
import fs from "node:fs";
function section(id, replacements = {}) {
  let html = fs.readFileSync(\`public/lib-frags/\${id}.html\`, "utf8");
  return html;
}
let hero = section("consulting-index-1", {
  "Accelerate your business with expert AI consulting.": "Custom software development.",
  "Trusted by 20k+": "Trusted by growing teams",
  "class=\\"size-full\\"": "style=\\"height:22px\\"",
  "/images/lib/consulting/icons/notion.svg": "/images/logos/stack/react.svg",
});
---

<Fragment set:html={hero} />
`;

describe('inline-i18n content model (WhoWeAre)', () => {
  it('detects the model and exposes the default-locale (en) fields', () => {
    const c = parseComponentContent(WHOWEARE);
    expect(c.model).toBe('inline-i18n');
    expect(c.locale).toBe('en');
    expect(c.fields.map((f) => f.label)).toEqual([
      'heading', 'sub', 'card1Title', 'card1Body',
    ]);
    expect(c.fields[0].value).toBe('Who we are');
    expect(c.fields[1].value).toContain('senior software team');
  });

  it('round-trips with no edits (byte-identical)', () => {
    const c = parseComponentContent(WHOWEARE);
    expect(applyContentEdits(WHOWEARE, c.fields, {})).toBe(WHOWEARE);
  });

  it('editing a field rewrites ONLY that string literal, preserving structure', () => {
    const c = parseComponentContent(WHOWEARE);
    const headingId = c.fields[0].id;
    const out = applyContentEdits(WHOWEARE, c.fields, { [headingId]: 'Our team' });
    expect(out).toContain('heading: "Our team"');
    // The FR object and all other bytes are untouched.
    expect(out).toContain('heading: "Qui nous sommes"');
    expect(out).toContain('<h2>{t.heading}</h2>');
    // Only one byte-region differs.
    expect(out.replace('Our team', 'Who we are')).toBe(WHOWEARE);
  });

  it('escapes quotes and newlines when writing back', () => {
    const c = parseComponentContent(WHOWEARE);
    const id = c.fields[0].id;
    const out = applyContentEdits(WHOWEARE, c.fields, { [id]: 'He said "hi"' });
    expect(out).toContain('heading: "He said \\"hi\\""');
    // And re-parsing yields the unescaped value.
    const c2 = parseComponentContent(out);
    expect(c2.fields[0].value).toBe('He said "hi"');
  });

  it('can target a non-default locale when asked', () => {
    const c = parseComponentContent(WHOWEARE, 'fr');
    expect(c.locale).toBe('fr');
    expect(c.fields[0].value).toBe('Qui nous sommes');
  });
});

describe('section-fragment content model (Hero)', () => {
  it('detects the fragment id and exposes only plain-text replacements', () => {
    const c = parseComponentContent(HERO);
    expect(c.model).toBe('section-fragment');
    expect(c.fragmentId).toBe('consulting-index-1');
    // The class swap and the asset-path swap are skipped; prose swaps stay.
    const labels = c.fields.map((f) => f.label);
    expect(labels.some((l) => l.startsWith('Accelerate your business'))).toBe(true);
    expect(labels).toContain('Trusted by 20k+');
    expect(labels.some((l) => l.includes('size-full'))).toBe(false);
    expect(labels.some((l) => l.includes('icons'))).toBe(false);
  });

  it('round-trips with no edits (byte-identical)', () => {
    const c = parseComponentContent(HERO);
    expect(applyContentEdits(HERO, c.fields, {})).toBe(HERO);
  });

  it('editing a replacement value rewrites only that literal', () => {
    const c = parseComponentContent(HERO);
    const trusted = c.fields.find((f) => f.label === 'Trusted by 20k+')!;
    const out = applyContentEdits(HERO, c.fields, { [trusted.id]: 'Trusted by teams' });
    expect(out).toContain('"Trusted by 20k+": "Trusted by teams"');
    expect(out.replace('Trusted by teams', 'Trusted by growing teams')).toBe(HERO);
  });
});

describe('unknown content model', () => {
  it('returns model=none with an honest note', () => {
    const c = parseComponentContent('---\nconst x = 1;\n---\n<section>static</section>\n');
    expect(c.model).toBe('none');
    expect(c.fields).toEqual([]);
    expect(c.note).toMatch(/not detected/i);
  });
});

describe('component path resolution', () => {
  it('reads the import specifier from the page source', () => {
    expect(componentImportPath(INDEX_ASTRO, 'Hero')).toBe('../components/Hero.astro');
    expect(componentImportPath(INDEX_ASTRO, 'Nope')).toBeNull();
  });

  it('resolves a relative specifier to a repo-relative path', () => {
    expect(
      resolveComponentRepoPath('astro-site/src/pages/index.astro', '../components/Hero.astro'),
    ).toBe('astro-site/src/components/Hero.astro');
    expect(
      resolveComponentRepoPath('astro-site/src/pages/fr/index.astro', '../../components/CTA.astro'),
    ).toBe('astro-site/src/components/CTA.astro');
  });

  it('returns null for bare/aliased specifiers', () => {
    expect(resolveComponentRepoPath('a/b/index.astro', '@comp/Hero.astro')).toBeNull();
  });
});

describe('string literal escaping helpers', () => {
  it('round-trips unescape/escape for each quote', () => {
    for (const q of ['"', "'", '`'] as const) {
      const raw = 'a\nb\t"c" \'d\' `e` \\f';
      expect(unescapeJsString(escapeJsString(raw, q), q)).toBe(raw);
    }
  });
});
