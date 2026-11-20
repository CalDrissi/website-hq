// Website HQ — CI / deploy-pipeline detection for the Deploys screen.
//
// Pure functions over a repo's LIVE file tree (from listRepoTree): what build
// tooling exists (package.json, a wrangler config, .gitlab-ci.yml), what site
// layout the repo is, and whether a wrangler-deploy pipeline could run here at
// all. Nothing is hardcoded to a specific site — detection is computed from
// the real tree every render.

import { detectRepoLayout, REPO_LAYOUT_LABELS, type RepoLayout } from '../sitemap/route-mapping';

export interface CiDetection {
  /** Detected site layout (null = unmappable repo). */
  layout: RepoLayout | null;
  /** Human label for the layout. */
  layoutLabel: string;
  /** Repo has a top-level package.json (any JS build tooling at all). */
  hasPackageJson: boolean;
  /** Repo has a wrangler config (wrangler.toml / .json / .jsonc). */
  hasWranglerConfig: boolean;
  /** Repo already has a .gitlab-ci.yml. */
  hasGitlabCi: boolean;
  /**
   * True when the repo plausibly CONTAINS deployable worker source
   * (package.json or a wrangler config present). False = content-only repo;
   * the worker's source must live in another repo.
   */
  workerSourcePresent: boolean;
  /** Blob count, for the "detected from N files" line. */
  fileCount: number;
}

const WRANGLER_CONFIGS = ['wrangler.toml', 'wrangler.json', 'wrangler.jsonc'];

/** Analyze a repo's file list (blob paths relative to the repo root). */
export function detectCiSetup(files: string[]): CiDetection {
  const top = new Set(files.map((f) => f.replace(/\\/g, '/').replace(/^\/+/, '')));
  const layout = detectRepoLayout(files);
  const hasPackageJson = top.has('package.json');
  const hasWranglerConfig = WRANGLER_CONFIGS.some((c) => top.has(c));
  return {
    layout,
    layoutLabel: layout ? REPO_LAYOUT_LABELS[layout] : 'unrecognized layout',
    hasPackageJson,
    hasWranglerConfig,
    hasGitlabCi: top.has('.gitlab-ci.yml'),
    workerSourcePresent: hasPackageJson || hasWranglerConfig,
    fileCount: files.length,
  };
}

/**
 * Generated .gitlab-ci.yml TEMPLATE for a wrangler-deploy pipeline. The two
 * required CI/CD variables are documented inline. This is a template the user
 * commits knowingly — it assumes the repo (eventually) holds worker source
 * with a wrangler config; the Deploys card states that honestly.
 */
export function gitlabCiTemplate(workerName: string): string {
  const name = (workerName || 'your-worker').trim();
  return `# Deploy "${name}" to Cloudflare Workers via Wrangler.
#
# Required CI/CD variables (GitLab: Settings → CI/CD → Variables, masked):
#   CLOUDFLARE_API_TOKEN   — Cloudflare API token with Workers Scripts:Edit
#                            on the account (wrangler reads it automatically).
#   CLOUDFLARE_ACCOUNT_ID  — the Cloudflare account id to deploy into.
#
# Prerequisite: this repo must contain the worker source + a wrangler config
# (wrangler.toml / wrangler.jsonc) with name = "${name}".

stages:
  - deploy

deploy:
  stage: deploy
  image: node:22
  rules:
    - if: '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH'
  script:
    - if [ -f package-lock.json ]; then npm ci; elif [ -f package.json ]; then npm install; fi
    - if [ -f package.json ] && node -e "process.exit(require('./package.json').scripts?.build ? 0 : 1)"; then npm run build; fi
    - npx --yes wrangler deploy
  environment:
    name: production
`;
}
