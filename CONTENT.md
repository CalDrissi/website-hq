# Content layer (Keystatic + Astro Content Layer)

Git-based CMS for the **managed Astro sites** (not the HQ dashboard). Keystatic is
the editor; every save is a git commit. Astro reads the committed files through the
Content Layer. One source of truth for enums/markets: [`src/content/_shared.ts`](src/content/_shared.ts).

## Files this agent owns

| File | Role |
| --- | --- |
| `keystatic.config.ts` | CMS schema — collections, singleton, storage mode |
| `src/content/_shared.ts` | Shared enums (locales, markets, categories, status) |
| `src/content.config.ts` | Astro Content Layer schema (read side) |
| `src/pages/keystatic/[...params].astro` | Admin UI at `/keystatic` |
| `src/pages/api/keystatic/[...params].ts` | Keystatic API + OAuth route |
| `src/content/**` | Seed content demonstrating the model |

## Content model (from the Astryx Neutral site mockups)

- **pages** — `src/content/pages/<slug>.mdx` · title, status, languages, publishedAt, seo{title,description}, body
- **posts** — `src/content/posts/<slug>.mdx` · title, category (sports/setup/guides/devices), language, author→, status (draft/scheduled/published), publishedAt, excerpt, coverImage, body
- **authors** — `src/content/authors/<slug>.yaml` · name, role, avatar, bio
- **settings** (singleton) — `src/content/settings/index.json` · siteName, domain, defaultMarket, logo, brandColor, contact{email,phone}

## Storage — how edits become git commits

Set in `keystatic.config.ts` via env:

- **local** (default): Keystatic writes files to disk; the dev server / HQ app commits them. No GitHub App needed.
- **github** (hosted HQ editor): commits straight to the site's repo via the GitHub API. Per managed site:
  ```
  KEYSTATIC_STORAGE=github
  KEYSTATIC_GITHUB_REPO=<owner>/<repo>
  KEYSTATIC_GITHUB_CLIENT_ID=…
  KEYSTATIC_GITHUB_CLIENT_SECRET=…
  KEYSTATIC_SECRET=…
  ```

## Integration contract (for `app-infra`)

This package was built against a **local stub** because the Astro scaffold
(`app-infra`) and `design-tokens` were not merged when it was written. To wire it in:

1. Peer deps (owned by app-infra): `astro` (5/6/7), `@astrojs/react`, `react`, `react-dom`, an SSR adapter (`@astrojs/cloudflare`).
2. In `astro.config`:
   ```ts
   import keystatic from '@keystatic/astro';
   import react from '@astrojs/react';
   export default defineConfig({
     output: 'server',          // or 'hybrid'; the /keystatic routes are prerender:false
     integrations: [react(), keystatic()],
   });
   ```
3. Drop `src/content.config.ts`, `src/content/**`, and the `src/pages/{keystatic,api/keystatic}` routes into the app (paths already match Astro conventions).
4. `src/content.config.ts` imports `astro:content` / `astro/loaders`, so it type-checks only inside the Astro app.

Verified standalone: `keystatic.config.ts` type-checks against `@keystatic/core@0.6.9`
and loads at runtime in both storage modes (`pnpm` installs `@keystatic/{core,astro}`).
