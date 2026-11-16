# E2E journeys

Core end-to-end **journey** specs for Website HQ, driven by Playwright:

> **fleet overview → open a site dashboard → interact with the sitemap diagram
> (click a node → see the info panel)**

This package owns the *journeys*. The Playwright *harness* (shared base config, CI wiring)
comes from the `e2e-engine` agent; until that lands, this package carries a thin
`playwright.config.ts` of its own so the suite runs standalone.

## Running

```bash
pnpm test            # runs all journeys (boots the local stub automatically)
pnpm test:headed     # watch them run in a browser
pnpm test:ui         # Playwright UI mode
pnpm stub            # just serve the stub app at http://localhost:4317
```

## Stub vs. real app

The real UI (`fleet-ui`, `site-dashboard-ui`, `sitemap-diagram`) and the app scaffold
(`app-infra`) were **not yet merged** when these journeys were authored, so the specs run
against a local **stub** (`stub/server.mjs`) that implements the agreed selector contract.

- **Stub mode (default):** `E2E_BASE_URL` unset → `playwright.config.ts` boots the stub.
- **Real-app mode:** set `E2E_BASE_URL=https://…` (or a local dev URL) → the stub is skipped
  and the *same specs* run against the real app. **No spec changes required.**

```bash
E2E_BASE_URL=http://localhost:4321 pnpm test   # once app-infra + UI agents are up
```

## The selector contract

The specs target **only** `data-testid` hooks (never CSS classes or copy), documented in
[`SELECTOR-CONTRACT.md`](SELECTOR-CONTRACT.md). UI agents that render those hooks get a
passing E2E suite for free. This is the hand-off surface between this agent and the UI agents.

## Layout

```
playwright.config.ts          # harness: baseURL + stub webServer
docs/SELECTOR-CONTRACT.md     # data-testid contract (shared with UI agents)
stub/server.mjs               # zero-dep stub implementing the contract
tests/
  fixtures/fleet.json         # single source of truth: sites + sitemap trees
  fixtures/fleet.ts           # typed accessors over fleet.json
  pages/*.page.ts             # page objects (one per screen/island)
  fleet-to-dashboard.spec.ts  # journey 1: fleet → dashboard
  sitemap-diagram.spec.ts     # journey 2: sitemap node click → info panel
```

The stub and the specs both read `tests/fixtures/fleet.json`, so the rendered UI and the
assertions can never silently drift.
