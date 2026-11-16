# Website HQ — E2E harness (Playwright)

Owned by the **e2e-engine** agent. Self-contained Playwright harness that boots the
app and asserts the fleet screen renders. Lives in its own `e2e/` package so it does
not collide with the app's root `package.json` once `app-infra` merges.

## Layout

```
e2e/
  playwright.config.ts   # config + webServer (boots app-under-test)
  fixtures/fleet.ts      # FleetScreen page object + `fleet` test fixture
  tests/fleet.spec.ts    # base test: boot app -> assert fleet screen renders
  stub/                  # local stand-in for the real app (see "Blocker")
    server.mjs           #   zero-dep static server
    index.html           #   fleet screen stub (mirrors mockup contract + tokens)
```

## Run

```bash
pnpm install              # or: npm install
pnpm install:browsers     # one-time: playwright install chromium
pnpm test                 # boots the stub and runs the base test
```

## Blocker — building against a stub

`app-infra` (Astro + Cloudflare scaffold) and `fleet-ui` (the fleet overview grid)
are **not merged into `main` yet**. Rather than thrash, this harness runs against a
local **stub** fleet screen that mirrors the structural contract of the real screen,
taken from `mockups/hq-dashboard.mockup.html`:

- document title `Website HQ`
- `<h1>All sites</h1>`
- `.sidebar` containing `nav.side`
- `.grid` of `.card` site cards

The base test asserts only against that contract, so it stays green when the real
`fleet-ui` replaces the stub.

## Switching to the real app (no test changes)

The app-under-test is resolved from env (see `playwright.config.ts`):

| Env | Effect |
| --- | --- |
| `E2E_BASE_URL`   | Point at an already-running server; skips the webServer boot. |
| `E2E_WEB_SERVER` | Command Playwright runs to boot the app (default: the local stub). |
| `E2E_PORT`       | Port for the default stub (default `4330`). |

Once `app-infra` + `fleet-ui` are merged, wire the real dev command, e.g.:

```bash
E2E_WEB_SERVER="pnpm --filter app dev" E2E_PORT=4321 pnpm test
# or against a running preview:
E2E_BASE_URL="http://127.0.0.1:4321" pnpm test
```

Then the `stub/` directory can be deleted. If `fleet-ui` diverges from the mockup
contract, update selectors in `fixtures/fleet.ts` only — specs and the
`e2e-journeys` agent inherit the fix.
