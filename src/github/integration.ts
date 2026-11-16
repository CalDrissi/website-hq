/**
 * The GitHub integration facade — the single import surface for app-infra.
 *
 * Usage (once app-infra provides a token via its secrets plumbing):
 *
 *   const gh = await createGitHubIntegration();            // from env
 *   await gh.commitFileEdit({ path, content, message });   // commit-per-edit
 *   const pr = await gh.openPullRequest({ head, title });  // PR plumbing
 *   const status = await gh.getDeployStatus('main');       // deploy-status read
 *
 * Until then, calling it with no token yields a stub-backed instance that runs
 * fully offline (gh.config.mode === 'stub').
 */

import { resolveGitHubConfig, type GitHubConfigOverrides } from './config.ts';
import { createClient, type GitHubClient } from './client.ts';
import { commitFileEdit, commitFiles } from './commits.ts';
import {
  ensureBranch,
  getPullRequest,
  mergePullRequest,
  openPullRequest,
} from './pulls.ts';
import { getDeployStatus } from './deploy.ts';
import type {
  CommitFileInput,
  CommitFilesInput,
  CommitResult,
  DeployStatus,
  GitHubConfig,
  PullRequestInput,
  PullRequestResult,
} from './types.ts';

/** The bound integration — every method already knows its repo + client. */
export interface GitHubIntegration {
  readonly config: GitHubConfig;

  /** Commit a single file edit (create or update). */
  commitFileEdit(input: CommitFileInput): Promise<CommitResult>;
  /** Commit several files atomically in one commit. */
  commitFiles(input: CommitFilesInput): Promise<CommitResult>;

  /** Create a branch off a base if it doesn't already exist. */
  ensureBranch(branch: string, fromBranch?: string): Promise<void>;
  /** Open a pull request. */
  openPullRequest(input: PullRequestInput): Promise<PullRequestResult>;
  /** Read a pull request's current state. */
  getPullRequest(number: number): Promise<PullRequestResult>;
  /** Merge a pull request. */
  mergePullRequest(
    number: number,
    method?: 'merge' | 'squash' | 'rebase',
  ): Promise<boolean>;

  /** Read the latest deploy signal for a ref (default: the default branch). */
  getDeployStatus(ref?: string): Promise<DeployStatus>;
}

/**
 * Build a config-driven GitHub integration.
 *
 * @param overrides - partial config; app-infra injects token/owner/repo here,
 *                    otherwise values come from env, then defaults.
 */
export async function createGitHubIntegration(
  overrides: GitHubConfigOverrides = {},
): Promise<GitHubIntegration> {
  const config = resolveGitHubConfig(overrides);
  const client: GitHubClient = await createClient(config);

  return {
    config,
    commitFileEdit: (input) => commitFileEdit(client, config, input),
    commitFiles: (input) => commitFiles(client, config, input),
    ensureBranch: (branch, fromBranch) => ensureBranch(client, config, branch, fromBranch),
    openPullRequest: (input) => openPullRequest(client, config, input),
    getPullRequest: (number) => getPullRequest(client, config, number),
    mergePullRequest: (number, method) => mergePullRequest(client, config, number, method),
    getDeployStatus: (ref) => getDeployStatus(client, config, ref),
  };
}
