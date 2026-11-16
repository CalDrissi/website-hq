import { test } from "node:test";
import assert from "node:assert/strict";
import {
  extractSource,
  parseAstroConsts,
  parseYamlSubset,
  toPageMeta,
} from "../src/crawl/frontmatter.ts";

test("parseYamlSubset handles scalars, inline and block arrays", () => {
  const fm = parseYamlSubset(
    [
      'title: "Hello world"',
      "draft: true",
      "order: 3",
      "tags: [a, b, c]",
      "languages:",
      "  - EN",
      "  - FR",
    ].join("\n"),
  );
  assert.equal(fm.title, "Hello world");
  assert.equal(fm.draft, true);
  assert.equal(fm.order, 3);
  assert.deepEqual(fm.tags, ["a", "b", "c"]);
  assert.deepEqual(fm.languages, ["EN", "FR"]);
});

test("parseAstroConsts reads only whitelisted literal consts", () => {
  const fm = parseAstroConsts(
    [
      'const title = "Pricing";',
      'const status = "unpublished-change";',
      "const draft = false;",
      "const order = 2;",
      "const secret = eval(something);", // not a literal -> ignored
    ].join("\n"),
  );
  assert.equal(fm.title, "Pricing");
  assert.equal(fm.status, "unpublished-change");
  assert.equal(fm.draft, false);
  assert.equal(fm.order, 2);
  assert.equal(fm.secret, undefined);
});

test("extractSource reads astro fence vs markdown fence", () => {
  const astro = extractSource('---\nconst title = "A";\n---\n<h1>hi</h1>', ".astro");
  assert.equal(astro.frontmatter.title, "A");

  const md = extractSource('---\ntitle: B\n---\n# Heading\n', ".md");
  assert.equal(md.frontmatter.title, "B");
  assert.match(md.body, /# Heading/);
});

test("toPageMeta maps known keys and infers draft status", () => {
  const meta = toPageMeta({
    status: "published",
    editor: "Sara",
    languages: ["EN", "FR"],
    pubDate: "2026-11-10",
    description: "d",
  });
  assert.ok(meta);
  assert.equal(meta.status, "published");
  assert.equal(meta.editor, "Sara");
  assert.equal(meta.updatedAt, "2026-11-10");
  assert.deepEqual(meta.languages, [
    { code: "EN", enabled: true },
    { code: "FR", enabled: true },
  ]);

  const draftMeta = toPageMeta({ draft: true });
  assert.equal(draftMeta?.status, "draft");

  assert.equal(toPageMeta({ unknownKey: 1 }), undefined);
});
