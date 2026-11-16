# D1 data layer

Cloudflare D1 schema + typed query helpers for Website HQ. Owner: **data-d1** agent.

## Layout

- `migrations/0001_init.sql` — schema for `sites`, `pages`, `deploys`, `settings`.
- `wrangler.toml` — the `DB` D1 binding + `migrations_dir` (app-infra layers app config around it).
- `src/lib/db/` — framework-agnostic helpers; pass a `D1Database` into each function.

## Tables

| table      | purpose                                        | key relations                              |
| ---------- | ---------------------------------------------- | ------------------------------------------ |
| `sites`    | one managed Astro site in the fleet            | —                                          |
| `pages`    | routes within a site (sitemap tree)            | `site_id → sites`, `parent_id → pages`     |
| `deploys`  | Cloudflare Pages deploy records                | `site_id → sites`                          |
| `settings` | key/value config, global (`site_id IS NULL`) or per-site | `site_id → sites`                |

All child rows cascade on site delete. `pages.parent_id` is `ON DELETE SET NULL`.

## Usage (Astro + @astrojs/cloudflare)

```ts
import { listSites, createDeploy } from '../lib/db';

// In a route/endpoint, the D1 binding is on the runtime env:
const db = locals.runtime.env.DB;
const sites = await listSites(db);
await createDeploy(db, { site_id: sites[0].id, status: 'queued', branch: 'main' });
```

## Local dev

```sh
wrangler d1 create website-hq          # once; paste database_id into wrangler.toml
wrangler d1 migrations apply website-hq --local
wrangler d1 migrations apply website-hq --remote   # when ready to deploy
```

Settings values are stored as TEXT — serialize structured values with `JSON.stringify`.
