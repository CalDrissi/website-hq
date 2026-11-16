/**
 * Config loader for the GitHub integration.
 *
 * Config-driven by design: resolves a {@link GitHubConfig} from the environment,
 * with explicit overrides winning. The app scaffold (app-infra) can either set
 * these env vars or call {@link resolveGitHubConfig} with an injected object.
 *
 * Fine-grained token — required repository permissions:
 *   - Contents:        Read and write   (commit-per-edit, branch refs)
 *   - Pull requests:   Read and write   (open / merge PRs)
 *   - Deployments:     Read-only        (deploy-status read)
 *   - Commit statuses: Read-only        (combined status fallback)
 *   - Checks:          Read-only        (CI signal, optional)
 */

import type { GitHubConfig } from './types.ts';

const DEFAULTS = {
  owner: 'CalDrissi',
  repo: 'website-hq',
  defaultBranch: 'main',
  userAgent: 'website-hq-github-integration',
} as const;

/** Partial overrides accepted by {@link resolveGitHubConfig}. */
export type GitHubConfigOverrides = Partial<
  Pick<GitHubConfig, 'token' | 'owner' | 'repo' | 'defaultBranch' | 'userAgent'>
>;

function envString(key: string): string | undefined {
  const value = process.env[key];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * Resolve config from overrides first, then env, then defaults.
 *
 * No token (neither override nor env) => `mode: 'stub'`, so the integration runs
 * fully offline against an in-memory GitHub. This is the path used until
 * app-infra provides a real token via its secrets plumbing.
 */
export function resolveGitHubConfig(overrides: GitHubConfigOverrides = {}): GitHubConfig {
  const token = overrides.token ?? envString('GITHUB_TOKEN') ?? '';
  const owner = overrides.owner ?? envString('GITHUB_OWNER') ?? DEFAULTS.owner;
  const repo = overrides.repo ?? envString('GITHUB_REPO') ?? DEFAULTS.repo;
  const defaultBranch =
    overrides.defaultBranch ?? envString('GITHUB_DEFAULT_BRANCH') ?? DEFAULTS.defaultBranch;
  const userAgent = overrides.userAgent ?? envString('GITHUB_USER_AGENT') ?? DEFAULTS.userAgent;

  return {
    token,
    owner,
    repo,
    defaultBranch,
    userAgent,
    mode: token ? 'live' : 'stub',
  };
}

/** Convenience alias — loads config purely from the environment. */
export function loadGitHubConfig(): GitHubConfig {
  return resolveGitHubConfig();
}
