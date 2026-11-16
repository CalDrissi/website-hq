# E2E Selector Contract

These `data-testid` hooks are the **contract between the E2E journeys and the UI**.
The journey specs in `tests/` target *only* these hooks, never CSS classes or copy, so
the real UI (from `fleet-ui`, `site-dashboard-ui`, `sitemap-diagram`) can swap in without
touching the tests.

> **For UI agents:** render these attributes on the elements described below and the
> existing E2E suite passes against your UI unchanged. Values in `data-*` payload
> attributes (status, node id, path) must be machine-readable, not display copy.

## Fleet overview (`fleet-ui`) — route `/`

| testid | element | notes |
|---|---|---|
| `fleet` | container wrapping the site grid | one per page |
| `site-card` | each site card | repeatable; **must** carry `data-site-id="<slug>"`; clicking navigates to `/sites/<slug>` |
| `site-card-name` | site display name inside a card | |
| `site-card-url` | the site's public URL inside a card | |
| `site-card-status` | status indicator inside a card | **must** carry `data-status="green\|amber\|red"` |

## Site dashboard (`site-dashboard-ui`) — route `/sites/:id`

| testid | element | notes |
|---|---|---|
| `site-dashboard` | dashboard shell root | one per page |
| `site-title` | the site name heading | should equal the fleet card name |
| `sitemap-diagram` | the sitemap island root (slot the `sitemap-diagram` component fills) | one per page |

## Sitemap diagram (`sitemap-diagram`) — island inside the dashboard

| testid | element | notes |
|---|---|---|
| `sitemap-node` | each node in the tree | repeatable; **must** carry `data-node-id="<id>"` and `data-node-path="/<path>"`; keyboard-activatable (focusable + Enter/Space) |
| `sitemap-info-panel` | the info panel | **absent or `hidden` until a node is clicked** |
| `info-panel-title` | node label in the panel | must match the clicked node's label |
| `info-panel-path` | node path in the panel | must equal the clicked node's `data-node-path` |
| `info-panel-close` | control that dismisses the panel | after activating, the panel is hidden again |

## Base URL

Tests read `E2E_BASE_URL`. When it is **unset**, `playwright.config.ts` boots the local
stub (`stub/server.mjs`) that implements this exact contract, so the suite is green today.
Point `E2E_BASE_URL` at the real app once `app-infra` + the UI agents are merged — the
specs do not change.
