# @hq/sitemap-diagram

Interactive **sitemap diagram island** for the Website HQ site dashboard. Renders a
site's pages as a tidy tree with pan/zoom, and opens a **page info side panel** when a
node is clicked. Built on [React Flow](https://reactflow.dev) (v11).

Part of the Website HQ fleet (Astryx Neutral design language, light mode).

## Usage (as an island)

app-infra mounts this as a client island. In Astro:

```astro
---
import { SitemapDiagram } from '@hq/sitemap-diagram';
---
<SitemapDiagram client:load src="/api/sitemap.json" />
```

Or with a pre-loaded sitemap object:

```tsx
import { SitemapDiagram } from '@hq/sitemap-diagram';
<SitemapDiagram sitemap={sitemap} direction="TB" onSelectPage={(p) => ...} />
```

Props (`SitemapDiagramProps`):

| prop           | type                        | notes                                    |
| -------------- | --------------------------- | ---------------------------------------- |
| `sitemap`      | `Sitemap`                   | Pre-loaded data. Provide this **or** `src`. |
| `src`          | `string`                    | URL to fetch sitemap JSON from.          |
| `direction`    | `'TB' \| 'LR'`              | Tree growth direction. Default `'TB'`.   |
| `onSelectPage` | `(page \| null) => void`    | Fires on node select / deselect.         |

The component sizes to its container (`width/height: 100%`); give the parent a height.

## Data contract

The sitemap JSON shape consumed here is defined in [`src/sitemap/types.ts`](src/sitemap/types.ts)
— this is the **contract the `sitemap-engine` agent must emit**. A flat `pages[]` list with
`parentId` linkage; the tree is derived. See `stubSitemap` in
[`src/sitemap/stub-data.ts`](src/sitemap/stub-data.ts) for a worked example.

## Local demo

A self-contained Vite harness runs the island without the rest of the app:

```bash
pnpm install
pnpm dev        # http://localhost:5178
pnpm build      # production bundle (dist-demo/)
pnpm typecheck
```

## Blockers / stubs (as of 2026-11-16)

Built against local stubs rather than thrashing on unmerged dependencies
(recorded in agent memory):

- **sitemap-engine** has not published its JSON contract — the contract in `types.ts`
  is the agreed stub; coordinate any change through the orchestrator.
- **design-tokens** has not published shared tokens — the Astryx Neutral tokens in
  [`src/sitemap/tokens.css`](src/sitemap/tokens.css) are lifted from the mockups.
  When design-tokens merges, drop that file and import the shared token source
  (the `--ax-*` names already match).
- **app-infra** scaffold lives on its own branch — hence the standalone Vite harness
  here. The island is exported from `src/sitemap/index.ts` for app-infra to mount.
