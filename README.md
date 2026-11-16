# Website HQ

Self-hosted dashboard for managing a fleet of Astro websites on your own Cloudflare account —
content, pages, deploys, and (later) business metrics from one place.

- **HQ app:** Astro on Cloudflare Pages/Workers · **data:** D1 · **login:** Cloudflare Access · **media:** R2
- **Per-site:** one GitHub repo each; content via Keystatic (pluggable CMS) through Astro's Content Layer
- **Design:** Astryx Neutral, light mode

Built with a standing fleet of specialized agents (one Docker container + git worktree each),
a shared graphify codebase map, and OpenViking memory. See the agentic dev method guide.

## E2E journeys

Playwright journey specs covering fleet → site dashboard → sitemap-diagram interaction live in
`tests/`. Run `pnpm test` (boots a local stub automatically). See
[`docs/E2E-JOURNEYS.md`](docs/E2E-JOURNEYS.md) and the selector contract in
[`docs/SELECTOR-CONTRACT.md`](docs/SELECTOR-CONTRACT.md).
