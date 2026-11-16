import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fileToRoutePath,
  humanize,
  isDynamicRoute,
  pathToId,
  routeParams,
  segmentsOf,
} from "../src/util/path.ts";

test("fileToRoutePath drops index and strips extension", () => {
  assert.equal(fileToRoutePath("index.astro"), "/");
  assert.equal(fileToRoutePath("pricing.astro"), "/pricing");
  assert.equal(fileToRoutePath("blog/index.astro"), "/blog");
  assert.equal(fileToRoutePath("blog/[...slug].astro"), "/blog/[...slug]");
  assert.equal(fileToRoutePath("setup-guide.md"), "/setup-guide");
});

test("dynamic route detection and params", () => {
  assert.equal(isDynamicRoute("/blog/[...slug]"), true);
  assert.equal(isDynamicRoute("/tags/[tag]"), true);
  assert.equal(isDynamicRoute("/pricing"), false);
  assert.deepEqual(routeParams("/blog/[...slug]"), ["slug"]);
  assert.deepEqual(routeParams("/shop/[cat]/[id]"), ["cat", "id"]);
});

test("humanize produces sentence case", () => {
  assert.equal(humanize("free-trial"), "Free trial");
  assert.equal(humanize("setup-guide"), "Setup guide");
  assert.equal(humanize("faq"), "Faq");
});

test("segmentsOf and pathToId", () => {
  assert.deepEqual(segmentsOf("/blog/news/launch"), ["blog", "news", "launch"]);
  assert.equal(pathToId("/"), "root");
  assert.equal(pathToId("/blog/news/launch"), "blog__news__launch");
  assert.equal(pathToId("/blog/[...slug]"), "blog__slug");
});
