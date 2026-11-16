# @website-hq/sitemap-engine

Crawl an Astro site's file-based routes (`src/pages`) and content collections
(`src/content`) and emit a **normalized sitemap tree JSON** — nodes are pages
with `path` / `title` / `children` — for the Website HQ **sitemap diagram** and
**page-info panel** to render.

- Zero runtime dependencies (Node built-ins only) — safe to import from the HQ
  Astro app, the `sitemap-diagram` package, or run as a CLI.
- Deterministic output for a given source tree (stable ids, sorted children).
- Read-only: it never writes to or executes the crawled project.

> Status: built against a local Astro fixture while `app-infra` / `design-tokens`
> are not yet merged. The public API (`buildSitemap`) and the output schema are
> the contract the `sitemap-diagram` agent consumes. See
> [`examples/sitemap.sample.json`](./examples/sitemap.sample.json) for a full
> rendered output.

## Usage

### Library

```ts
import { buildSitemap } from "@website-hq/sitemap-engine";

const tree = await buildSitemap({
  siteRoot: "/path/to/astro-site",
  siteName: "5K IPTV",
  includeDrafts: true, // default
  // now: new Date().toISOString(), // omit for deterministic `generatedAt: null`
});

console.log(tree.node);   // root SitemapNode
console.log(tree.stats);  // { pages, collections, entries, dynamicRoutes, maxDepth }
```

### CLI

```bash
# prints JSON to stdout; warnings go to stderr
node bin/sitemap.ts <siteRoot> --name "5K IPTV" --pretty > sitemap.json
node bin/sitemap.ts <siteRoot> --no-drafts   # exclude draft entries/pages
node bin/sitemap.ts <siteRoot> --stamp       # set generatedAt to now
```

## Output schema

```jsonc
{
  "generatedAt": null,                 // ISO string if --stamp/now passed, else null
  "site": { "root": "/abs/path", "name": "5K IPTV", "baseUrl": "https://…" },
  "node": {                            // root node, path "/"
    "id": "root",
    "path": "/",
    "title": "Home",
    "kind": "root",
    "source": { "type": "page-file", "file": "src/pages/index.astro" },
    "meta": { "status": "published", "editor": "Sara", "updatedAt": "2026-11-12" },
    "children": [ /* SitemapNode[] */ ]
  },
  "stats": { "pages": 17, "collections": 1, "entries": 4, "dynamicRoutes": 1, "maxDepth": 3 },
  "warnings": []
}
```

### `SitemapNode`

| field      | notes                                                                       |
| ---------- | --------------------------------------------------------------------------- |
| `id`       | stable, derived from path (`/` → `root`, `/blog/a` → `blog__a`)              |
| `path`     | normalized route path                                                        |
| `title`    | from frontmatter `title`, else first `# H1`, else humanized segment          |
| `kind`     | `root` · `group` · `page` · `collection` · `collection-entry` · `dynamic`    |
| `source`   | provenance: `page-file` / `collection-entry` / `synthetic` (+ file, collection) |
| `meta`     | optional `PageMeta` (see below) — only populated when present in source       |
| `children` | child nodes, pre-sorted (`meta.order`, then path)                            |

**`kind` meanings**

- `page` — a concrete page backed by a file in `src/pages`.
- `collection` — a node whose children come from a content collection (it may
  also have its own landing page, e.g. `src/pages/blog/index.astro`).
- `collection-entry` — a page produced by expanding one collection entry against
  its dynamic route (`/blog/[...slug]` + `getting-started` → `/blog/getting-started`).
- `group` — an intermediate path segment with children but no page of its own.
- `dynamic` — a parameterized route (`/tags/[tag]`) with no backing collection;
  kept as a single placeholder rather than inventing concrete URLs.
- `root` — the site root, path `/`.

### `PageMeta` (all optional, best-effort)

`status` (`published` · `draft` · `unpublished-change`), `draft`, `languages`
(`[{ code, enabled }]`), `editor`, `updatedAt` (ISO string as written),
`description`, `seo` (`{ score, label }`), `order`.

Metadata is read from two sources and **never guessed** — anything absent in
source is left `undefined` (HQ's D1 layer is expected to enrich it later):

1. **YAML frontmatter** on `.md` / `.mdx` entries — a documented subset:
   scalar `key: value` pairs, inline arrays `[a, b]`, and block arrays (`- item`).
   Not a full YAML parser; swap in `gray-matter` if richer parsing is needed.
2. **Simple literal consts** in an `.astro` frontmatter script, e.g.
   `const title = "Pricing";` / `const draft = false;`. Only string/boolean/number
   literals for a fixed whitelist of keys are read — arbitrary JS is never evaluated.

## Routing rules

File-based routing from `src/pages`, matching Astro:

- `index.{astro,md,mdx,markdown,html}` → the parent directory's path.
- `pricing.astro` → `/pricing`; `blog/index.astro` → `/blog`.
- `[param]` / `[...param]` → dynamic segments. A dynamic route `"/<c>/[…]"` is
  matched to content collection `<c>` and expanded from its entries.
- Files/directories prefixed with `_` or `.` are ignored (Astro convention), as
  are non-page extensions (API endpoints `.ts` / `.js`).

## Develop

```bash
pnpm install
pnpm test        # node:test, runs TypeScript natively (Node ≥ 22.6)
pnpm typecheck   # tsc --noEmit
pnpm build       # emit dist/ (JS + .d.ts)
```
