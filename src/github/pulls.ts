/**
 * Pull-request plumbing: branch from a base, open a PR, read it, merge it.
 */

import type { GitHubClient } from './client.ts';
import type {
  GitHubConfig,
  PullRequestInput,
  PullRequestResult,
} from './types.ts';

/**
 * Create `branch` off `fromBranch` (default: config.defaultBranch) if it does
 * not already exist. Idempotent — an existing branch is left untouched.
 */
export async function ensureBranch(
  client: GitHubClient,
  config: GitHubConfig,
  branch: string,
  fromBranch?: string,
): Promise<void> {
  const owner = config.owner;
  const repo = config.repo;

  try {
    await client.git.getRef({ owner, repo, ref: `heads/${branch}` });
    return; // already exists
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }

  const base = fromBranch ?? config.defaultBranch;
  const { data: baseRef } = await client.git.getRef({ owner, repo, ref: `heads/${base}` });
  await client.git.createRef({
    owner,
    repo,
    ref: `refs/heads/${branch}`,
    sha: baseRef.object.sha,
  });
}

function isNotFound(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { status?: number }).status === 404;
}

/** Open a pull request from `head` into `base` (default: config.defaultBranch). */
export async function openPullRequest(
  client: GitHubClient,
  config: GitHubConfig,
  input: PullRequestInput,
): Promise<PullRequestResult> {
  const base = input.base ?? config.defaultBranch;
  const { data } = await client.pulls.create({
    owner: config.owner,
    repo: config.repo,
    title: input.title,
    head: input.head,
    base,
    body: input.body,
    draft: input.draft,
  });

  return {
    number: data.number,
    state: 'open',
    merged: false,
    head: input.head,
    base,
    htmlUrl: data.html_url,
  };
}

/** Read the current state of a pull request. */
export async function getPullRequest(
  client: GitHubClient,
  config: GitHubConfig,
  number: number,
): Promise<PullRequestResult> {
  const { data } = await client.pulls.get({
    owner: config.owner,
    repo: config.repo,
    pull_number: number,
  });

  return {
    number: data.number,
    state: data.state === 'closed' ? 'closed' : 'open',
    merged: data.merged,
    head: data.head.ref,
    base: data.base.ref,
    htmlUrl: data.html_url,
  };
}

/** Merge a pull request. Returns true when the merge succeeded. */
export async function mergePullRequest(
  client: GitHubClient,
  config: GitHubConfig,
  number: number,
  method: 'merge' | 'squash' | 'rebase' = 'squash',
): Promise<boolean> {
  const { data } = await client.pulls.merge({
    owner: config.owner,
    repo: config.repo,
    pull_number: number,
    merge_method: method,
  });
  return data.merged;
}
