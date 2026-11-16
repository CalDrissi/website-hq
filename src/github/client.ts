/**
 * GitHub client factory + the narrow interface the integration depends on.
 *
 * `GitHubClient` is the exact subset of octokit's REST surface this module
 * uses. Both the real octokit (`new Octokit().rest`) and the in-memory stub
 * satisfy it, so the commit/pulls/deploy functions are written once and run in
 * either mode.
 */

import { Octokit } from 'octokit';
import type { GitHubConfig } from './types.ts';

/** Octokit's `{ data }` envelope, narrowed to the fields we read. */
interface Resp<T> {
  data: T;
}

/** The subset of octokit.rest.* the integration calls. */
export interface GitHubClient {
  repos: {
    getContent(params: {
      owner: string;
      repo: string;
      path: string;
      ref?: string;
    }): Promise<Resp<{ sha?: string } | Array<unknown>>>;
    createOrUpdateFileContents(params: {
      owner: string;
      repo: string;
      path: string;
      message: string;
      content: string;
      branch?: string;
      sha?: string;
    }): Promise<Resp<{ commit: { sha?: string; html_url?: string } }>>;
    getBranch(params: {
      owner: string;
      repo: string;
      branch: string;
    }): Promise<Resp<{ commit: { sha: string } }>>;
    listDeployments(params: {
      owner: string;
      repo: string;
      ref?: string;
      per_page?: number;
    }): Promise<Resp<Array<{ id: number; environment?: string; sha: string }>>>;
    listDeploymentStatuses(params: {
      owner: string;
      repo: string;
      deployment_id: number;
      per_page?: number;
    }): Promise<
      Resp<
        Array<{
          state: string;
          description?: string | null;
          environment_url?: string | null;
          updated_at?: string;
        }>
      >
    >;
    getCombinedStatusForRef(params: {
      owner: string;
      repo: string;
      ref: string;
    }): Promise<Resp<{ state: string }>>;
  };
  git: {
    getRef(params: {
      owner: string;
      repo: string;
      ref: string;
    }): Promise<Resp<{ object: { sha: string } }>>;
    createRef(params: {
      owner: string;
      repo: string;
      ref: string;
      sha: string;
    }): Promise<Resp<{ ref: string }>>;
    getCommit(params: {
      owner: string;
      repo: string;
      commit_sha: string;
    }): Promise<Resp<{ tree: { sha: string } }>>;
    createBlob(params: {
      owner: string;
      repo: string;
      content: string;
      encoding: string;
    }): Promise<Resp<{ sha: string }>>;
    createTree(params: {
      owner: string;
      repo: string;
      base_tree: string;
      tree: Array<{ path: string; mode: string; type: string; sha: string }>;
    }): Promise<Resp<{ sha: string }>>;
    createCommit(params: {
      owner: string;
      repo: string;
      message: string;
      tree: string;
      parents: string[];
    }): Promise<Resp<{ sha: string; html_url?: string }>>;
    updateRef(params: {
      owner: string;
      repo: string;
      ref: string;
      sha: string;
      force?: boolean;
    }): Promise<Resp<{ ref: string }>>;
  };
  pulls: {
    create(params: {
      owner: string;
      repo: string;
      title: string;
      head: string;
      base: string;
      body?: string;
      draft?: boolean;
    }): Promise<Resp<{ number: number; html_url?: string }>>;
    get(params: {
      owner: string;
      repo: string;
      pull_number: number;
    }): Promise<
      Resp<{
        number: number;
        state: string;
        merged: boolean;
        head: { ref: string };
        base: { ref: string };
        html_url?: string;
      }>
    >;
    merge(params: {
      owner: string;
      repo: string;
      pull_number: number;
      merge_method?: 'merge' | 'squash' | 'rebase';
    }): Promise<Resp<{ merged: boolean; sha?: string }>>;
  };
}

/**
 * Build a {@link GitHubClient} for the given config.
 *
 * In `live` mode returns octokit's REST surface. In `stub` mode returns the
 * in-memory stub (loaded lazily so production bundles don't pull it in).
 */
export async function createClient(config: GitHubConfig): Promise<GitHubClient> {
  if (config.mode === 'stub') {
    const { createStubClient } = await import('./stub-client.ts');
    return createStubClient(config);
  }
  const octokit = new Octokit({ auth: config.token, userAgent: config.userAgent });
  return octokit.rest as unknown as GitHubClient;
}
