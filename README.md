# Website HQ

Self-hosted dashboard for managing a fleet of Astro websites on your own Cloudflare account —
content, pages, deploys, and (later) business metrics from one place.

- **HQ app:** Astro (server output) on a Cloudflare Worker · **data:** Workers KV (binding `DATA`; D1 blocked by token perms) · **login:** app-level password auth (Worker secrets `AUTH_USERNAME`/`AUTH_PASSWORD`, sessions in KV `SESSION`)
- **Per-site:** one Git repo each — GitLab (incl. self-hosted via `GITLAB_URL`) or GitHub — plus a Cloudflare Pages project or Worker; the sitemap is generated live from the connected repo's tree. Content editing per managed site will come via the git-commit flow (see NOTE.md § CMS)
- **Design:** Astryx Neutral, light mode

Built with a standing fleet of specialized agents (one Docker container + git worktree each),
a shared graphify codebase map, and OpenViking memory. See the agentic dev method guide.

## Team quickstart

```bash
git clone git@github.com:CalDrissi/website-hq.git && cd website-hq
pnpm install          # Node >= 22 required (Astro)
pnpm dev              # local dev (KV/R2 bindings emulated via platformProxy)
pnpm test             # vitest (src/**) — 392 tests
```

**Live app:** https://websites.virtusoperandi.com (ask the owner for a login — team users are
managed in Settings → Team; roles: `admin` | `editor`).

**Deploy:** every push to `main` auto-deploys via GitHub Actions (`.github/workflows/deploy.yml`,
gated by `qa-gate.yml`). Manual deploy needs `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`
in a local `cloudflare.local.env` (gitignored — ask the owner), then `pnpm deploy`.

**Secrets (Worker, already set in production — never commit values):**
`AUTH_USERNAME` `AUTH_PASSWORD` `SESSION_SECRET` `CF_API_TOKEN` `CF_ACCOUNT_ID`
`GITLAB_URL` `GITLAB_TOKEN`. Provider tokens can also be supplied at runtime via
Settings → Connections (stored AES-GCM-encrypted in KV; connection-first, env fallback).
⚠️ Add dashboard vars as **Secret** type — plain-text vars are wiped on every deploy.

**Map of the app:** screens in `src/pages/` (fleet `/`, `/business`, `/settings`,
`/notifications`, per-site `sites/[site]/…` incl. `builder`, `edit`, `media`, `seo`,
`analytics`, `leads`, `orders`); domain logic in `src/lib/`; provider clients in
`src/{gitlab,github,cloudflare}/`; sitemap/route mapping in `src/sitemap/`.
Public (unauthenticated) surface: only `/api/public/<slug>/{lead,order}` (secret-gated)
and `/m/<slug>/…` media.

## App foundation

Astro (server output) + React islands, targeting Cloudflare Workers via `@astrojs/cloudflare`.
Styled on the Astryx Neutral (light) token base. This is the shell every other layer builds on.

```bash
pnpm install
pnpm dev        # local dev server (Cloudflare bindings via platformProxy)
pnpm build      # -> dist/  (adapter emits the deploy worker + dist/server/wrangler.json)
pnpm preview    # build, then run the worker locally with wrangler
pnpm deploy     # build, then wrangler deploy
pnpm cf-typegen # regenerate worker-configuration.d.ts after changing wrangler.jsonc
```

Layout:

```
astro.config.mjs        Cloudflare adapter + React integration (output: server)
wrangler.jsonc          source Worker config (identity/compat/bindings) — no main/assets
src/layouts/Base.astro  document shell: <head>/SEO/font + global styles + <slot/>
src/styles/global.css   minimal Astryx Neutral token base (design-tokens agent extends)
src/pages/index.astro    foundation smoke page (fleet-ui replaces)
src/components/          React islands (ui-primitives owns shared components)
```

Ownership: this repo's `app-infra` lane owns the Astro skeleton, Cloudflare target, and
`Base.astro`. The full design-token system, shared components, dashboard UI, and data layer
are owned by other fleet agents and compose on top of this foundation.

## Homepage screenshot previews

Fleet cards and the site-sidebar thumb show a REAL screenshot of each site's homepage,
stored in R2 (bucket `website-hq-media`, binding `MEDIA`) under `previews/<slug>.png`
plus `previews/<slug>.json` metadata (`capturedAt`, `url`, `width`, `height`). Screenshots
are served through the auth-gated `/api/previews/<slug>.png` route (`Cache-Control:
private, max-age=3600`). Tiles show a "captured <age>" badge that turns amber past 7 days;
with no capture yet, the letter tile says "no preview captured yet". Model:
`src/lib/previews.ts`.

Capture tiers:

1. **Cloudflare Browser Rendering REST API** — tried first (`POST
   /accounts/:id/browser-rendering/screenshot`). As of 2026-11-21 the account token
   returns `401 {"code":10000,"message":"Authentication error"}` (missing the Browser
   Rendering permission — same block class as D1). Re-test once the token gains it:
   `node scripts/capture-previews.mjs --tier=cf`.
2. **Local Playwright script (ACTIVE)** — `scripts/capture-previews.mjs`: logs into the
   HQ API with admin creds from env (never hardcoded), reads the real roster, screenshots
   each site (chromium, 1280×800, 2s settle), and uploads via `wrangler r2 object put`.

```bash
set -a; . ./cloudflare.local.env; set +a            # wrangler R2 creds
HQ_USERNAME=... HQ_PASSWORD=... node scripts/capture-previews.mjs   # all roster sites
node scripts/capture-previews.mjs <slug>                            # one site only
```

Cron it for periodic refresh (e.g. every 12h):

```
0 */12 * * *  cd /path/to/website-hq-dev && set -a && . ./cloudflare.local.env && set +a && HQ_USERNAME=... HQ_PASSWORD=... node scripts/capture-previews.mjs
```
