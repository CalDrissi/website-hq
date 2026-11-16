# Website HQ

Self-hosted dashboard for managing a fleet of Astro websites on your own Cloudflare account —
content, pages, deploys, and (later) business metrics from one place.

- **HQ app:** Astro on Cloudflare Pages/Workers · **data:** D1 · **login:** Cloudflare Access · **media:** R2
- **Per-site:** one GitHub repo each; content via Keystatic (pluggable CMS) through Astro's Content Layer
- **Design:** Astryx Neutral, light mode

Built with a standing fleet of specialized agents (one Docker container + git worktree each),
a shared graphify codebase map, and OpenViking memory. See the agentic dev method guide.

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
