/**
 * Repo connect + validate for the "Add website" onboarding.
 *
 * This is the GitHub half of the connect step: given a token (Worker secret
 * GITHUB_TOKEN) and an `owner/repo` (or a repo URL), it checks the repo is
 * reachable/accessible and returns the real metadata the fleet stores
 * (default branch, private/public, last commit, html url).
 *
 * It is built on the same {@link GitHubConfig}/{@link createClient} plumbing the
 * rest of src/github uses: {@link resolveGitHubConfig} resolves the mode + token
 * exactly as the commit/PR paths do, and we reuse the live Octokit instance via
 * {@link createClient} so there is a single GitHub client factory. The REST
 * endpoints used here (GET /repos/{owner}/{repo}, GET /commits) are not part of
 * the narrow {@link GitHubClient} interface, so we reach them through Octokit's
 * generic `.request`, which the live client exposes.
 */

import { Octokit } from 'octokit';
import { resolveGitHubConfig } from './config.ts';

/** Normalized repo metadata returned to the onboarding UI + persisted. */
export interface RepoMeta {
  provider: 'github';
  /** `owner/repo`. */
  fullName: string;
  /** Default branch reported by GitHub. */
  branch: string;
  /** Web URL of the repo. */
  url: string;
  /** True when the repo is private. */
  private: boolean;
  /** Short SHA of the latest commit on the default branch, when known. */
  lastCommit?: string;
}

export type RepoConnectResult =
  | { ok: true; repo: RepoMeta }
  | { ok: false; needsToken: true; error: string }
  | { ok: false; needsToken: false; error: string };

/**
 * Parse `owner/repo`, a full GitHub URL, or an `owner/repo.git` into
 * `{ owner, repo }`. Returns null when it can't be understood.
 */
export function parseGitHubRepo(input: string): { owner: string; repo: string } | null {
  const raw = (input ?? '').trim();
  if (!raw) return null;

  // Full URL form.
  if (/^https?:\/\//i.test(raw) || raw.startsWith('git@')) {
    try {
      let path: string;
      if (raw.startsWith('git@')) {
        // git@github.com:owner/repo.git
        path = raw.split(':')[1] ?? '';
      } else {
        const u = new URL(raw);
        if (!/github\.com$/i.test(u.hostname)) return null;
        path = u.pathname;
      }
      const parts = path.replace(/^\/+/, '').replace(/\.git$/i, '').split('/');
      if (parts.length < 2) return null;
      return { owner: parts[0], repo: parts[1] };
    } catch {
      return null;
    }
  }

  // owner/repo form.
  const parts = raw.replace(/\.git$/i, '').split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return { owner: parts[0], repo: parts[1] };
}

/**
 * Validate a GitHub repo connection and return its metadata.
 *
 * `token` must be supplied by the caller (the Worker secret GITHUB_TOKEN). With
 * no token we DO NOT fake success — we return `needsToken: true` so the UI shows
 * the "connect a token first" state.
 */
export async function connectGitHubRepo(
  input: string,
  token: string | undefined,
): Promise<RepoConnectResult> {
  const config = resolveGitHubConfig({ token: token ?? '' });
  if (config.mode === 'stub') {
    return {
      ok: false,
      needsToken: true,
      error:
        'No GitHub token configured. Set the GITHUB_TOKEN Worker secret to connect a GitHub repo.',
    };
  }

  const parsed = parseGitHubRepo(input);
  if (!parsed) {
    return {
      ok: false,
      needsToken: false,
      error: 'Enter a repo as "owner/repo" or a GitHub repo URL.',
    };
  }

  const octokit = new Octokit({ auth: config.token, userAgent: config.userAgent });

  let repoData: {
    full_name: string;
    default_branch: string;
    html_url: string;
    private: boolean;
  };
  try {
    const res = await octokit.request('GET /repos/{owner}/{repo}', {
      owner: parsed.owner,
      repo: parsed.repo,
    });
    repoData = res.data as typeof repoData;
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 404) {
      return {
        ok: false,
        needsToken: false,
        error: `Repo ${parsed.owner}/${parsed.repo} not found or not accessible with this token.`,
      };
    }
    if (status === 401 || status === 403) {
      return {
        ok: false,
        needsToken: false,
        error: `GitHub rejected the token (${status}). Check it has access to ${parsed.owner}/${parsed.repo}.`,
      };
    }
    return {
      ok: false,
      needsToken: false,
      error: `GitHub API error: ${(err as Error).message}`,
    };
  }

  // Best-effort latest commit on the default branch (non-fatal).
  let lastCommit: string | undefined;
  try {
    const commits = await octokit.request('GET /repos/{owner}/{repo}/commits', {
      owner: parsed.owner,
      repo: parsed.repo,
      sha: repoData.default_branch,
      per_page: 1,
    });
    const sha = (commits.data as Array<{ sha?: string }>)[0]?.sha;
    if (sha) lastCommit = sha.slice(0, 7);
  } catch {
    /* latest commit is optional */
  }

  return {
    ok: true,
    repo: {
      provider: 'github',
      fullName: repoData.full_name,
      branch: repoData.default_branch,
      url: repoData.html_url,
      private: repoData.private,
      lastCommit,
    },
  };
}
