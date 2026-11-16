/**
 * Shared types for the Website HQ GitHub integration.
 *
 * This module is config-driven: every operation takes its target repo + auth
 * from a {@link GitHubConfig}, so the same code serves the live dashboard and
 * offline stubs. No secrets or repo names are hard-coded.
 */

/** How the integration talks to GitHub. */
export type GitHubMode =
  | 'live' // real octokit against api.github.com with a fine-grained token
  | 'stub'; // in-memory octokit — no token, no network (used until app-infra lands)

/**
 * Resolved configuration for one repository.
 *
 * Produced by {@link loadGitHubConfig} (from env) or injected by the app
 * scaffold (app-infra) once it is merged.
 */
export interface GitHubConfig {
  /** Fine-grained personal access token. Empty string => {@link GitHubMode} 'stub'. */
  token: string;
  /** Repository owner / org, e.g. "CalDrissi". */
  owner: string;
  /** Repository name, e.g. "website-hq". */
  repo: string;
  /** Branch commits + PRs target by default, e.g. "main". */
  defaultBranch: string;
  /** Resolved mode. 'stub' when no token is present. */
  mode: GitHubMode;
  /** Sent as the octokit User-Agent for traceability. */
  userAgent: string;
}

/** A single file to write in a commit. */
export interface FileChange {
  /** Repo-relative path, e.g. "src/content/sites/acme.md". */
  path: string;
  /** New UTF-8 file contents. */
  content: string;
}

/** Input for committing one file edit (the common "every edit = a commit" path). */
export interface CommitFileInput extends FileChange {
  /** Commit message. */
  message: string;
  /** Branch to commit to. Defaults to {@link GitHubConfig.defaultBranch}. */
  branch?: string;
}

/** Input for committing several files atomically in one commit. */
export interface CommitFilesInput {
  files: FileChange[];
  message: string;
  branch?: string;
}

/** The outcome of a commit. */
export interface CommitResult {
  /** The created commit SHA. */
  sha: string;
  /** Branch the commit landed on. */
  branch: string;
  /** Web URL of the commit, when available. */
  htmlUrl?: string;
}

/** Input for opening a pull request. */
export interface PullRequestInput {
  /** Source branch (must already exist / be created). */
  head: string;
  /** Target branch. Defaults to {@link GitHubConfig.defaultBranch}. */
  base?: string;
  title: string;
  /** PR description (Markdown). */
  body?: string;
  /** Open as a draft PR. */
  draft?: boolean;
}

/** A pull request as we surface it to the dashboard. */
export interface PullRequestResult {
  number: number;
  state: 'open' | 'closed';
  merged: boolean;
  head: string;
  base: string;
  htmlUrl?: string;
}

/** Normalized deployment state across GitHub Deployments + commit checks. */
export type DeployState =
  | 'success'
  | 'failure'
  | 'in_progress'
  | 'queued'
  | 'error'
  | 'pending'
  | 'inactive'
  | 'unknown';

/** A read of the latest deploy signal for a ref (branch, tag, or SHA). */
export interface DeployStatus {
  /** The ref that was queried. */
  ref: string;
  /** Best-effort normalized state. */
  state: DeployState;
  /** Deployment environment, e.g. "production" / "preview", when present. */
  environment?: string;
  /** Live URL Cloudflare Pages reported for this deployment, when present. */
  environmentUrl?: string;
  /** Human description from the latest deployment status. */
  description?: string;
  /** Combined commit-status state (success/failure/pending) when no deployment exists. */
  commitStatus?: 'success' | 'failure' | 'pending';
  /** ISO timestamp of the latest status update, when available. */
  updatedAt?: string;
}
