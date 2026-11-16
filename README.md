# cloudflare-integration

Website HQ's Cloudflare integration: trigger and read **Cloudflare Pages** builds
and surface a normalized **deploy status per site** for the HQ dashboard.

It is a self-contained TypeScript library + CLI. It works **with no Cloudflare
credentials** by falling back to an in-memory stub, so the dashboard and other
agents can build against it before `app-infra` and live secrets are merged.

## What it does

- Reads the latest deployment per site and normalizes it to a small, stable
  `SiteDeployStatus` contract (badge-ready `state`, `isLive`, `inProgress`, URL,
  branch/commit, timestamps).
- Triggers builds via a **deploy hook** (preferred — no token scope) or the
  authenticated **create-deployment API**.
- Retries and rolls back deployments.
- Lists recent deployment history per site.

All Cloudflare endpoints and the deployment status model used here are the
official Pages REST API:
`GET/POST /accounts/{account_id}/pages/projects/{project}/deployments[/{id}[/retry|/rollback]]`,
deploy hooks at `POST https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/{hook_id}`,
and stage `name` (`queued → initialize → clone_repo → build → deploy`) × `status`
(`idle | active | success | failure | canceled | skipped`).

## Usage (library)

```ts
import { createDeployStatusService } from "cloudflare-integration";

const { service, usingStub } = createDeployStatusService();

const statuses = await service.getAllSiteStatuses(); // SiteDeployStatus[]
await service.triggerDeploy("acme");                 // deploy hook or API
await service.retryDeploy("acme", deploymentId);
await service.rollbackDeploy("acme", deploymentId);
```

`createDeployStatusService()` returns the real Cloudflare client when
`CF_ACCOUNT_ID` + `CF_API_TOKEN` are set, otherwise the stub (seeded with demo
sites). Set `CF_FORCE_STUB=1` to force the stub for local UI work.

## The `SiteDeployStatus` contract (what the dashboard renders)

| field | meaning |
| --- | --- |
| `site` | Website HQ site slug |
| `projectName` | backing Cloudflare Pages project |
| `state` | `queued \| building \| deploying \| live \| failed \| canceled \| skipped \| none \| unknown` |
| `isLive` / `inProgress` | convenience booleans for badges |
| `stageName` / `stageStatus` | raw Cloudflare stage, for detail views |
| `environment` | `production \| preview \| null` |
| `deploymentId` / `shortId` / `url` | identity + live URL |
| `branch` / `commitHash` | what triggered the build |
| `createdOn` / `modifiedOn` | ISO timestamps |
| `source` | `cloudflare-api \| stub` (UI can flag stubbed data) |
| `error` | set when the status could not be fetched |

## CLI

```
pnpm cli status            # all sites, normalized
pnpm cli status acme       # one site
pnpm cli deploys acme      # recent history
pnpm cli trigger acme      # kick a build
pnpm cli retry acme <id>
pnpm cli rollback acme <id>
# add --json to any command
```

Installed as `cf-hq` after `pnpm build`.

## Configuration

Environment variables (central D1-backed config will replace these once
`app-infra` lands — `resolveSites()` in `src/config.ts` is the single seam):

- `CF_ACCOUNT_ID`, `CF_API_TOKEN` — Cloudflare account + API token (Pages:Edit).
- `CF_SITES` — inline JSON array of sites, **or**
- `CF_SITES_FILE` — path to a JSON file (defaults to `./sites.json`).
- `CF_API_BASE_URL` — override the API base (testing).
- `CF_FORCE_STUB=1` — use the stub even with credentials.

Each site entry:

```json
[
  {
    "site": "acme",
    "projectName": "acme-marketing",
    "deployHookUrl": "https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/<hook_id>",
    "productionBranch": "main"
  }
]
```

## Develop

```
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

## Status

`app-infra` (Astro app skeleton) and `design-tokens` are **not merged yet**, so
this ships as a standalone library validated against the stub. When `app-infra`
lands, wire `createDeployStatusService()` into the HQ app and swap `resolveSites`
for the D1-backed site registry. No UI is included here — this is the data layer
the dashboard UI agents consume.
