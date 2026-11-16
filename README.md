# Website HQ

Self-hosted dashboard for managing a fleet of Astro websites on your own Cloudflare account —
content, pages, deploys, and (later) business metrics from one place.

- **HQ app:** Astro on Cloudflare Pages/Workers · **data:** D1 · **login:** Cloudflare Access · **media:** R2
- **Per-site:** one GitHub repo each; content via Keystatic (pluggable CMS) through Astro's Content Layer
- **Design:** Astryx Neutral, light mode

Built with a standing fleet of specialized agents (one Docker container + git worktree each),
a shared graphify codebase map, and OpenViking memory. See the agentic dev method guide.

## GitHub integration (`src/github/`)

Config-driven plumbing between the HQ dashboard and each site's GitHub repo, via
[octokit](https://github.com/octokit/octokit.js). The facade is the only import surface:

```ts
import { createGitHubIntegration } from './src/github/index.ts';

const gh = await createGitHubIntegration();            // config from env (or injected overrides)

await gh.commitFileEdit({ path, content, message });   // commit-per-edit (Contents API)
await gh.commitFiles({ files, message });              // several files in one atomic commit
await gh.ensureBranch('feature/x');                    // branch off the default branch
const pr = await gh.openPullRequest({ head, title });  // PR plumbing
await gh.mergePullRequest(pr.number);
const status = await gh.getDeployStatus('main');       // Cloudflare Pages deploy state
```

- **Config-driven:** repo + auth come from env (`GITHUB_TOKEN`, `GITHUB_OWNER`,
  `GITHUB_REPO`, `GITHUB_DEFAULT_BRANCH`) or from overrides the app passes in — see
  `.env.example` for the fine-grained token scopes.
- **Offline stub:** with no `GITHUB_TOKEN`, it runs in `stub` mode (in-memory, no network),
  so it works before the app scaffold / secrets land. `pnpm smoke` exercises every flow.
- **Deploy-status read:** reads GitHub Deployments + statuses (how Cloudflare Pages reports
  builds), falling back to the combined commit status for refs with no deployment.

```
pnpm smoke       # run all flows against the in-memory stub (no token needed)
pnpm typecheck   # tsc --noEmit
```
