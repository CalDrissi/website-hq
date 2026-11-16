import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSitemap } from "../src/index.ts";
import type { SitemapNode } from "../src/types.ts";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(here, "..", "fixtures", "sample-astro-site");

function find(node: SitemapNode, path: string): SitemapNode | undefined {
  if (node.path === path) return node;
  for (const child of node.children) {
    const hit = find(child, path);
    if (hit) return hit;
  }
  return undefined;
}

function allPaths(node: SitemapNode, acc: string[] = []): string[] {
  acc.push(node.path);
  for (const c of node.children) allPaths(c, acc);
  return acc;
}

test("builds a deterministic tree from the fixture", async () => {
  const tree = await buildSitemap({ siteRoot: FIXTURE, siteName: "5K IPTV" });

  // Root is the home page, filled in from index.astro.
  assert.equal(tree.node.path, "/");
  assert.equal(tree.node.kind, "root");
  assert.equal(tree.node.title, "Home");
  assert.equal(tree.node.source?.type, "page-file");
  assert.equal(tree.generatedAt, null); // no `now` => deterministic

  // Static marketing pages are present with extracted meta.
  const pricing = find(tree.node, "/pricing");
  assert.ok(pricing);
  assert.equal(pricing.kind, "page");
  assert.equal(pricing.title, "Pricing");
  assert.equal(pricing.meta?.status, "unpublished-change");
  assert.equal(pricing.meta?.editor, "Calil");

  // Private underscore directory is ignored.
  assert.equal(find(tree.node, "/_components/Card"), undefined);
  assert.ok(!allPaths(tree.node).some((p) => p.includes("_components")));
});

test("expands the blog collection under its dynamic route", async () => {
  const tree = await buildSitemap({ siteRoot: FIXTURE });

  const blog = find(tree.node, "/blog");
  assert.ok(blog);
  assert.equal(blog.kind, "collection");
  assert.equal(blog.source?.collection, "blog");
  // It also has its own landing page file (blog/index.astro).
  assert.equal(blog.source?.type, "page-file");

  const post = find(tree.node, "/blog/getting-started");
  assert.ok(post);
  assert.equal(post.kind, "collection-entry");
  assert.equal(post.title, "Getting started with 5K IPTV");
  assert.equal(post.source?.collection, "blog");
  assert.deepEqual(post.meta?.languages, [
    { code: "EN", enabled: true },
    { code: "FR", enabled: true },
    { code: "DE", enabled: true },
  ]);

  // Nested slug -> a group node plus the entry beneath it.
  const newsGroup = find(tree.node, "/blog/news");
  assert.ok(newsGroup);
  assert.equal(newsGroup.kind, "group");
  assert.ok(find(tree.node, "/blog/news/launch"));
});

test("keeps unmapped dynamic routes as placeholders", async () => {
  const tree = await buildSitemap({ siteRoot: FIXTURE });

  const tagsGroup = find(tree.node, "/tags");
  assert.ok(tagsGroup);
  assert.equal(tagsGroup.kind, "group");

  const dyn = find(tree.node, "/tags/[tag]");
  assert.ok(dyn);
  assert.equal(dyn.kind, "dynamic");
  assert.equal(tree.stats.dynamicRoutes, 1);
});

test("includeDrafts toggles draft collection entries", async () => {
  const withDrafts = await buildSitemap({ siteRoot: FIXTURE, includeDrafts: true });
  const withoutDrafts = await buildSitemap({ siteRoot: FIXTURE, includeDrafts: false });

  assert.ok(find(withDrafts.node, "/blog/world-cup-streaming"));
  assert.equal(find(withoutDrafts.node, "/blog/world-cup-streaming"), undefined);

  // Discovered-entry count is unaffected by the filter.
  assert.equal(withDrafts.stats.entries, 4);
  assert.equal(withoutDrafts.stats.entries, 4);
  assert.equal(withDrafts.stats.pages, withoutDrafts.stats.pages + 1);
});

test("stats and clean warnings", async () => {
  const tree = await buildSitemap({ siteRoot: FIXTURE });
  assert.equal(tree.stats.collections, 1);
  assert.equal(tree.stats.entries, 4);
  assert.equal(tree.stats.maxDepth, 3); // /blog/news/launch
  assert.equal(tree.stats.pages, 17);
  assert.deepEqual(tree.warnings, []);
});

test("children are deterministically ordered", async () => {
  const a = await buildSitemap({ siteRoot: FIXTURE });
  const b = await buildSitemap({ siteRoot: FIXTURE });
  assert.deepEqual(JSON.stringify(a.node), JSON.stringify(b.node));

  // Explicit meta.order wins: pricing (order 1) before free-trial (order 2),
  // both before the unordered alphabetical remainder.
  const topTitles = a.node.children.map((c) => c.title);
  assert.equal(topTitles.indexOf("Pricing") < topTitles.indexOf("Free trial"), true);
});
